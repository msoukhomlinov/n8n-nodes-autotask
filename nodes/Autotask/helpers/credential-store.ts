// nodes/Autotask/helpers/credential-store.ts
import { AsyncLocalStorage } from 'async_hooks';
import { hashCachePayload } from './cache/service';

export interface OverrideAutotaskCredentials {
    readonly Username: string;
    readonly Secret: string;
    readonly APIIntegrationcode: string;
    readonly zone: string; // always normalised: trailing slash stripped
}

// --- ALS: credentials ---
// globalThis symbol guarantees singleton across require.cache invalidation and npm-link symlinks.
const STORE_KEY = Symbol.for('n8n-nodes-autotask.credentialStore.v1');
export const autotaskCredentialStore: AsyncLocalStorage<Readonly<OverrideAutotaskCredentials>> =
    (globalThis as Record<symbol, unknown>)[STORE_KEY] as AsyncLocalStorage<Readonly<OverrideAutotaskCredentials>> ??
    (() => {
        const store = new AsyncLocalStorage<Readonly<OverrideAutotaskCredentials>>();
        (globalThis as Record<symbol, unknown>)[STORE_KEY] = store;
        return store;
    })();

// Verify discovery used this exact request without putting credentials on serialisable tools.
export const discoveredToolCallers = new WeakMap<object, Readonly<OverrideAutotaskCredentials>>();

// --- ALS: request headers ---
// Separate ALS for the current HTTP request's headers. Necessary because
// concurrent MCP requests share the same McpServer instance — a shared instance
// property would race. Each `tools/call` runs inside its own ALS context.
const HEADERS_STORE_KEY = Symbol.for('n8n-nodes-autotask.requestHeaderStore.v1');
export const requestHeaderStore: AsyncLocalStorage<Record<string, string>> =
    (globalThis as Record<symbol, unknown>)[HEADERS_STORE_KEY] as AsyncLocalStorage<Record<string, string>> ??
    (() => {
        const store = new AsyncLocalStorage<Record<string, string>>();
        (globalThis as Record<symbol, unknown>)[HEADERS_STORE_KEY] = store;
        return store;
    })();

export function normaliseZone(url: string): string {
    return url.replace(/\/+$/, '');
}

export function isAllowedZone(zone: string): boolean {
    return /^https:\/\/webservices\d+\.autotask\.net\/atservicesrest\/*$/i.test(zone);
}

// Includes Secret so two users sharing a username but with different passwords get distinct keys.
export function probeCredentialIdentity(creds: Readonly<OverrideAutotaskCredentials>): string {
    return hashCachePayload({
        username: creds.Username,
        integrationCode: creds.APIIntegrationcode,
        secret: creds.Secret,
        zone: normaliseZone(creds.zone),
    });
}

// --- Probe cache ---

const PROBE_POSITIVE_TTL_MS = 60_000;
const PROBE_NEGATIVE_TTL_MS = 5_000;
const PROBE_MAX_ENTRIES = 256;

interface ProbeCacheEntry { ok: boolean; expiresAt: number }
const probeCache = new Map<string, ProbeCacheEntry>();
const probeInFlight = new Map<string, Promise<boolean>>();

export function getProbeCache(identity: string): boolean | undefined {
    const entry = probeCache.get(identity);
    if (!entry) return undefined;
    if (Date.now() > entry.expiresAt) { probeCache.delete(identity); return undefined; }
    return entry.ok;
}

export function setProbeCache(identity: string, ok: boolean): void {
    if (probeCache.size >= PROBE_MAX_ENTRIES) {
        // FIFO eviction: remove oldest-inserted entry when cap is reached.
        const oldest = probeCache.keys().next().value;
        if (oldest !== undefined) probeCache.delete(oldest);
    }
    probeCache.set(identity, { ok, expiresAt: Date.now() + (ok ? PROBE_POSITIVE_TTL_MS : PROBE_NEGATIVE_TTL_MS) });
}

/**
 * Invalidate a positive probe cache entry and immediately insert a negative entry.
 * Use ONLY for execution-time 401/403 events — when a previously-positive
 * credential is rejected by Autotask during a real tool call.
 * Do NOT call for fresh probe failures — probeCredentials() handles those.
 */
export function invalidateProbeCache(identity: string): void {
    const existed = probeCache.has(identity);
    probeCache.delete(identity);
    // Only re-insert negative entry if it was present; if it already expired, nothing to invalidate.
    if (existed) {
        probeCache.set(identity, { ok: false, expiresAt: Date.now() + PROBE_NEGATIVE_TTL_MS });
    }
}

/**
 * Probes Autotask credentials. In-flight coalesces concurrent calls for the same identity.
 * - true  = valid (2xx), cached positively for 60s
 * - false = rejected (401/403), cached negatively for 5s
 * - false = all other errors or unverifiable responses, retry on the next call
 */
export async function probeCredentials(
    creds: Readonly<OverrideAutotaskCredentials>,
    httpRequest: (opts: {
        method: 'GET'; url: string; headers: Record<string, string>;
        returnFullResponse: true; disableFollowRedirect: true;
    }) => Promise<unknown>,
): Promise<boolean> {
    let identity: string;
    try {
        if (!isAllowedZone(creds.zone) || !creds.Username.trim() || !creds.Secret.trim() || !creds.APIIntegrationcode.trim()) return false;
        identity = probeCredentialIdentity(creds);
    } catch {
        return false;
    }
    const cached = getProbeCache(identity);
    if (cached !== undefined) return cached;

    const inFlight = probeInFlight.get(identity);
    if (inFlight) return inFlight;

    const promise = (async () => {
        try {
            const response = await httpRequest({
                method: 'GET',
                returnFullResponse: true,
                disableFollowRedirect: true,
                url: `${normaliseZone(creds.zone)}/V1.0/Companies/entityInformation`,
                headers: {
                    ApiIntegrationcode: creds.APIIntegrationcode,
                    UserName: creds.Username,
                    Secret: creds.Secret,
                },
            }) as { statusCode?: number } | undefined;
            const status = response?.statusCode;
            if (status === 401 || status === 403) setProbeCache(identity, false);
            if (typeof status !== 'number' || !Number.isInteger(status) || status < 200 || status >= 300) return false;
            setProbeCache(identity, true);
            return true;
        } catch (err: unknown) {
            const status = (err as { response?: { status?: number }; statusCode?: number })?.response?.status
                ?? (err as { statusCode?: number })?.statusCode
                ?? 0;
            if (status === 401 || status === 403) {
                setProbeCache(identity, false);
            }
            return false;
        }
    })();

    probeInFlight.set(identity, promise);
    try {
        return await promise;
    } finally {
        // Register before cleanup even when the HTTP adapter throws synchronously.
        probeInFlight.delete(identity);
    }
}
