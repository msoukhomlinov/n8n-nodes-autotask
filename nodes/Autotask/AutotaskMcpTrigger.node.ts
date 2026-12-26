/**
 * AutotaskMcpTrigger — n8n MCP Trigger fork that optionally injects per-user
 * Autotask credentials extracted from incoming X-Autotask-* HTTP headers into
 * connected AutotaskAiTools tool calls.
 *
 * Source reference (architectural model):
 *   packages/@n8n/nodes-langchain/nodes/mcp/McpTrigger/McpTrigger.node.ts
 *
 * Webhook layout:
 *   v1 / v1.1 (SSE — deprecated)
 *     GET  /{path}/sse        → open SSE connection (webhook name 'setup')
 *     POST /{path}/messages   → client → server message (webhook name 'default')
 *   v2 (Streamable HTTP — preferred)
 *     POST   /{path}          → all client → server messages
 *     DELETE /{path}          → session cleanup
 *     GET    /{path}          → reserved (SSE setup path collapses into base path)
 *
 * Credential injection (per-request):
 *   The webhook handler normalises incoming HTTP headers and — when injection
 *   is enabled — runs the SDK's transport.handleRequest(...) inside an
 *   AsyncLocalStorage context populated from those headers. The connected
 *   AutotaskAiTools node reads the override credentials from the same ALS
 *   inside its tool's func() and routes Autotask API calls through them.
 *
 *   Important: ALS does NOT cross process boundaries. This trigger returns no
 *   workflowData, so MCP requests and tool calls are handled in the webhook
 *   process rather than being executed by a queue-mode worker.
 */

import type {
    ICredentialDataDecryptedObject,
    INodeType,
    INodeTypeDescription,
    IWebhookFunctions,
    IWebhookResponseData,
} from 'n8n-workflow';
import { NodeConnectionTypes } from 'n8n-workflow';
import {
    autotaskCredentialStore,
    discoveredToolCallers,
    requestHeaderStore,
    probeCredentials,
} from './helpers/credential-store';
import { normaliseIncomingHeaders, parseAndValidateHeaders } from './helpers/credential-proxy';
import { AutotaskMcpServer, type N8nLikeTool } from './mcp-trigger/McpServer';

const MCP_SSE_SETUP_PATH = 'sse';
const MCP_SSE_MESSAGES_PATH = 'messages';

// ---------------------------------------------------------------------------
// Module-scope SSE session map.
//
// SSE is a long-lived connection. When the client posts a message we need to
// route it back to the open transport for the same session. The transport's
// own session ID is used as the map key.
//
// Streamable HTTP (v2+) does NOT need this — each request is stateless from
// the n8n webhook perspective (the MCP SDK transport handles its own
// streaming response on the same request).
// ---------------------------------------------------------------------------
const MAX_SSE_SESSIONS = 256;
const sseSessions = new Map<string, { transport: any; server: any }>();

async function evictOldestSseSession(): Promise<void> {
    const entry = sseSessions.entries().next().value as [string, { transport: any; server: any }] | undefined;
    if (!entry) return;
    const [oldestId, oldest] = entry;
    sseSessions.delete(oldestId);
    try { await oldest.transport?.close?.(); } catch { /* ignore */ }
    try { await oldest.server?.close?.(); } catch { /* ignore */ }
}

export async function validateMcpAuthentication(
    context: Pick<IWebhookFunctions, 'getCredentials'>,
    authentication: string,
    headers: Record<string, string>,
): Promise<{ status: number; message: string } | undefined> {
    if (authentication === 'none' || authentication === 'autotaskCredentials') return undefined;

    const credentialName = authentication === 'bearerAuth'
        ? 'httpBearerAuth'
        : authentication === 'headerAuth'
          ? 'httpHeaderAuth'
          : undefined;
    if (!credentialName) return { status: 500, message: 'Unsupported authentication method!' };

    let credentials: ICredentialDataDecryptedObject | undefined;
    try {
        credentials = await context.getCredentials<ICredentialDataDecryptedObject>(credentialName);
    } catch {
        // Missing or unreadable credentials must fail closed.
    }

    if (authentication === 'bearerAuth') {
        const token = credentials?.token;
        if (typeof token !== 'string' || token.length === 0) {
            return { status: 500, message: 'No authentication data defined on node!' };
        }
        if (headers.authorization !== `Bearer ${token}`) {
            return { status: 403, message: 'Authentication data is wrong!' };
        }
        return undefined;
    }

    const name = credentials?.name;
    const value = credentials?.value;
    if (typeof name !== 'string' || name.length === 0 || typeof value !== 'string' || value.length === 0) {
        return { status: 500, message: 'No authentication data defined on node!' };
    }
    if (headers[name.toLowerCase()] !== value) {
        return { status: 403, message: 'Authentication data is wrong!' };
    }
    return undefined;
}

export class AutotaskMcpTrigger implements INodeType {
    description: INodeTypeDescription = {
        displayName: 'Autotask MCP Trigger',
        name: 'autotaskMcpTrigger',
        icon: 'file:autotask.svg',
        group: ['trigger'] as const,
        version: [1, 1.1, 2],
        description: 'Autotask MCP Trigger with optional per-user credential injection from X-Autotask-* headers',
        subtitle: '={{$parameter["path"] ? "/" + $parameter["path"] : "MCP"}}',
        activationMessage:
            'You can now connect your MCP Clients to the URL, using SSE or Streamable HTTP transports.',
        defaults: {
            name: 'Autotask MCP Trigger',
        },
        // Hybrid trigger+tools node: the AiTool input is how this MCP trigger exposes its
        // tools, mirroring n8n core's own MCP trigger/client design; inputs: [] would
        // break tool wiring. The new convention rule has no exception for AiTool inputs.
        // eslint-disable-next-line @n8n/community-nodes/trigger-node-conventions
        inputs: [
            {
                type: NodeConnectionTypes.AiTool,
                displayName: 'Tools',
            },
        ],
        outputs: [],
        credentials: [
            {
                // n8n supplies these host credentials; the community-node lint rules require local declarations.
                // eslint-disable-next-line n8n-nodes-base/node-class-description-credentials-name-unsuffixed, @n8n/community-nodes/no-credential-reuse, @n8n/community-nodes/valid-credential-references
                name: 'httpBearerAuth',
                required: true,
                displayOptions: {
                    show: {
                        authentication: ['bearerAuth'],
                    },
                },
            },
            {
                // n8n supplies these host credentials; the community-node lint rules require local declarations.
                // eslint-disable-next-line @n8n/community-nodes/no-credential-reuse, @n8n/community-nodes/valid-credential-references
                name: 'httpHeaderAuth',
                required: true,
                displayOptions: {
                    show: {
                        authentication: ['headerAuth'],
                    },
                },
            },
        ],
        properties: [
            {
                displayName: 'Authentication',
                name: 'authentication',
                type: 'options',
                options: [
                    { name: 'Autotask Credentials (Per-User)', value: 'autotaskCredentials' },
                    { name: 'Bearer Auth', value: 'bearerAuth' },
                    { name: 'Header Auth', value: 'headerAuth' },
                    { name: 'None', value: 'none' },
                ],
                default: 'none',
                description: 'The way to authenticate inbound MCP requests',
            },
            {
                displayName: 'Path',
                name: 'path',
                type: 'string',
                default: '',
                placeholder: 'autotask-mcp',
                required: true,
                description: 'The base path for this Autotask MCP server',
            },
            {
                displayName: 'Inject Autotask Credentials',
                name: 'injectAutotaskCredentials',
                type: 'boolean',
                default: false,
                description: 'Whether to use incoming X-Autotask-* headers on tools with "Accept Injected Credentials" enabled. Per-user authentication always enables injection. Use Streamable HTTP in queue mode.',
                noDataExpression: true,
            },
            {
                displayName: 'Require Injected Credentials',
                name: 'requireInjectedCredentials',
                type: 'boolean',
                default: false,
                displayOptions: {
                    show: { '@version': [2], injectAutotaskCredentials: [true] },
                    hide: { authentication: ['autotaskCredentials'] },
                },
                description: 'Whether to require verified X-Autotask-* headers on every request. All connected tools must be Autotask AI Tools with "Accept Injected Credentials" enabled.',
                noDataExpression: true,
            },
        ],
        webhooks: [
            {
                name: 'setup',
                httpMethod: 'GET',
                responseMode: 'onReceived',
                isFullPath: true,
                path: `={{$parameter["path"]}}{{parseFloat($nodeVersion)<2 ? '/${MCP_SSE_SETUP_PATH}' : ''}}`,
            },
            {
                name: 'default',
                httpMethod: 'POST',
                responseMode: 'onReceived',
                isFullPath: true,
                path: `={{$parameter["path"]}}{{parseFloat($nodeVersion)<2 ? '/${MCP_SSE_MESSAGES_PATH}' : ''}}`,
            },
            {
                name: 'default',
                httpMethod: 'DELETE',
                responseMode: 'onReceived',
                isFullPath: true,
                path: '={{$parameter["path"]}}',
            },
        ],
    };

    async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
        const req = this.getRequestObject();
        const res = this.getResponseObject();
        const webhookName = this.getWebhookName();
        const nodeVersion = this.getNode().typeVersion ?? 1;
        const isSseTransport = nodeVersion < 2;

        const injectAutotaskCredentials = this.getNodeParameter(
            'injectAutotaskCredentials',
            false,
        ) as boolean;

        const authentication = this.getNodeParameter('authentication', 'none') as string;

        // When per-user auth is active, injection must also be active — otherwise the
        // credentials used to pass the auth gate (X-Autotask-* headers) are validated
        // but then ignored, and tool calls run under the workflow-owner credential.
        // That is a privilege-escalation path: an external caller with any valid Autotask
        // credential gains access to a potentially higher-privileged account.
        const requireInjectedCredentials = this.getNodeParameter('requireInjectedCredentials', false) === true;
        const strict = requireInjectedCredentials || (!isSseTransport && authentication === 'autotaskCredentials');
        const effectiveInjectCredentials = strict || injectAutotaskCredentials || authentication === 'autotaskCredentials';

        // Node ID is stable per workflow node — used to scope SSE sessions so two
        // trigger instances with different paths cannot share session entries.
        const nodeId = this.getNode().id;

        // Normalise headers once — needed for auth gate which must run before tool loading.
        const normalisedHeaders = normaliseIncomingHeaders(req.headers);

        // Bearer and Header Auth protect the inbound MCP endpoint independently of the
        // Autotask credentials used by the connected tool node. Run before every transport
        // branch, including SSE setup, POST and DELETE.
        const authenticationError = await validateMcpAuthentication(this, authentication, normalisedHeaders);
        if (authenticationError) {
            res.status(authenticationError.status).json({ error: authenticationError.message });
            return { noWebhookResponse: true };
        }

        // An imported or downgraded workflow can retain the v2-only requirement.
        if (isSseTransport && requireInjectedCredentials) {
            res.status(503).json({ error: 'Require Injected Credentials needs Streamable HTTP (v2).' });
            return { noWebhookResponse: true };
        }
        if (isSseTransport && process.env.EXECUTIONS_MODE === 'queue' && authentication === 'autotaskCredentials') {
            res.status(503).json({
                error: 'Per-user Autotask authentication over SSE is not supported in queue mode. Use Streamable HTTP (v2).',
            });
            return { noWebhookResponse: true };
        }

        // Forward the probe's redirect and full-response options so it can verify the status.
        const httpRequestFn: Parameters<typeof probeCredentials>[1] = (opts) => this.helpers.httpRequest(opts);

        // SSE POST short-circuit — route directly to existing transport without
        // loading tools or building an McpServer. The McpServer for this session was
        // already constructed on the SSE setup GET; tool loading here would needlessly
        // trigger supplyData() API calls on every tool invocation.
        if (isSseTransport && webhookName === 'default' && req.method === 'POST') {
            const sessionId = (req.query?.sessionId as string | undefined) ?? '';
            const sessionKey = sessionId ? `${nodeId}:${sessionId}` : '';
            const session = sessionKey ? sseSessions.get(sessionKey) : undefined;
            if (!session) {
                res.status(404).json({ error: 'No active SSE session for sessionId' });
                return { noWebhookResponse: true };
            }
            // Enforce header-level auth on SSE POST when configured, so unauthenticated
            // clients cannot reach tools/list or initialize on an open session.
            // Full credential probe happens inside McpServer.setupHandlers per tools/call.
            if (authentication === 'autotaskCredentials') {
                const parsed = parseAndValidateHeaders(normalisedHeaders);
                if (parsed.type === 'none') {
                    res.status(401).json({ error: 'Authentication required: X-Autotask-Username, X-Autotask-Secret, X-Autotask-IntegrationCode, and X-Autotask-Zone headers are required.' });
                    return { noWebhookResponse: true };
                }
                if (parsed.type === 'error') {
                    res.status(401).json({ error: `Authentication failed: ${parsed.message}` });
                    return { noWebhookResponse: true };
                }
            }
            if (
                effectiveInjectCredentials &&
                typeof normalisedHeaders['x-autotask-username'] === 'string'
            ) {
                try {
                    const parents = this.getParentNodes(this.getNode().name, {
                        includeNodeParameters: true,
                        connectionType: NodeConnectionTypes.AiTool,
                    }) as Array<{ name?: string; type?: string; parameters?: Record<string, unknown> }>;
                    const autotaskAiTools = parents.filter((c) => c.type === 'n8n-nodes-autotask.autotaskAiTools');
                    const rejecting = autotaskAiTools.filter(
                        (c) => !(c.parameters && c.parameters['acceptInjectedCredentials'] === true),
                    );
                    if (rejecting.length > 0) {
                        const names = rejecting.map((n) => n.name ?? '(unnamed)').join(', ');
                        if (authentication === 'autotaskCredentials') {
                            res.status(403).json({
                                error: 'Workflow misconfiguration: the following connected AutotaskAiTools node(s) do not have ' +
                                    '"Accept Injected Credentials" enabled. When per-user authentication is active, all connected ' +
                                    'tool nodes must opt in — otherwise callers run tools under the workflow-owner credential. ' +
                                    `Enable "Accept Injected Credentials" on: ${names}`,
                            });
                            return { noWebhookResponse: true };
                        }
                        console.warn(
                            `[AutotaskMcpTrigger] X-Autotask-* headers received but the following connected AutotaskAiTools node(s) ` +
                            `do not have "Accept Injected Credentials" enabled — those tools will use the workflow-owner credentials, ` +
                            `not the caller's injected credentials. Enable "Accept Injected Credentials" on those nodes if injection ` +
                            `should be enforced end-to-end: ${names}`,
                        );
                    }
                } catch {
                    if (authentication === 'autotaskCredentials') {
                        res.status(503).json({
                            error: 'Unable to verify connected tool configuration. ' +
                                'getParentNodes() failed — cannot confirm AutotaskAiTools nodes have ' +
                                '"Accept Injected Credentials" enabled. ' +
                                'Check n8n version compatibility or disable per-user authentication on this trigger.',
                        });
                        return { noWebhookResponse: true };
                    }
                    // In injection-only mode the check is advisory — proceed without it.
                }
            }
            await requestHeaderStore.run(normalisedHeaders, async () => {
                await session.transport.handlePostMessage(req, res, (req as { body?: unknown }).body);
            });
            return { noWebhookResponse: true };
        }

        // SSE DELETE short-circuit — close + delete session without loading tools.
        if (isSseTransport && req.method === 'DELETE') {
            const sessionId = (req.query?.sessionId as string | undefined) ?? '';
            const sessionKey = sessionId ? `${nodeId}:${sessionId}` : '';
            if (sessionKey && sseSessions.has(sessionKey)) {
                const { transport, server } = sseSessions.get(sessionKey)!;
                try { await transport.close?.(); } catch { /* ignore */ }
                try { await server.close?.(); } catch { /* ignore */ }
                sseSessions.delete(sessionKey);
            }
            res.status(204).end();
            return { noWebhookResponse: true };
        }

        if (isSseTransport && effectiveInjectCredentials && process.env.EXECUTIONS_MODE === 'queue') {
            console.warn('[AutotaskMcpTrigger] SSE credential injection is process-local in queue mode.');
        }

        // SSE clients may send credentials only on POST /messages, after setup.
        const parsed = !isSseTransport && effectiveInjectCredentials
            ? parseAndValidateHeaders(normalisedHeaders)
            : undefined;
        if (parsed?.type === 'error') {
            res.status(401).json({ error: `Authentication failed: ${parsed.message}` });
            return { noWebhookResponse: true };
        }
        if (strict && parsed?.type !== 'ok') {
            res.status(401).json({ error: 'Authentication required: X-Autotask-Username, X-Autotask-Secret, X-Autotask-IntegrationCode, and X-Autotask-Zone headers are required.' });
            return { noWebhookResponse: true };
        }
        if (parsed?.type === 'ok') {
            const verified = await probeCredentials(parsed.creds, httpRequestFn).catch(() => false);
            if (verified !== true) {
                res.status(401).json({ error: 'Authentication failed: unable to verify Autotask credentials.' });
                return { noWebhookResponse: true };
            }
        }

        // If injection is enabled and the client actually sent a username header,
        // verify each connected AutotaskAiTools node has acceptInjectedCredentials
        // enabled. AutotaskAiTools nodes connect to the trigger's AiTool INPUT, making
        // them parent nodes — getParentNodes() is the correct direction, not getChildNodes().
        if (strict || (effectiveInjectCredentials && typeof normalisedHeaders['x-autotask-username'] === 'string')) {
            try {
                const parents = this.getParentNodes(this.getNode().name, {
                    includeNodeParameters: true,
                    connectionType: NodeConnectionTypes.AiTool,
                }) as Array<{ name?: string; type?: string; parameters?: Record<string, unknown> }>;
                const autotaskAiTools = parents.filter((c) => c.type === 'n8n-nodes-autotask.autotaskAiTools');
                const rejecting = autotaskAiTools.filter(
                    (c) => !(c.parameters && c.parameters['acceptInjectedCredentials'] === true),
                );
                const invalidParents = !parents.length || parents.length !== autotaskAiTools.length;
                if ((strict && invalidParents) || ((strict || authentication === 'autotaskCredentials') && rejecting.length > 0)) {
                    res.status(403).json({
                        error: 'All connected tools must be Autotask AI Tools with "Accept Injected Credentials" enabled.',
                    });
                    return { noWebhookResponse: true };
                }
                if (rejecting.length > 0) {
                    const names = rejecting.map((n) => n.name ?? '(unnamed)').join(', ');
                    // Injection-only mode (no auth gate): warn. Caller is already using the workflow-owner
                    // credential context; the fall-through is a usability issue, not a security regression.
                    console.warn(
                        `[AutotaskMcpTrigger] X-Autotask-* headers received but the following connected AutotaskAiTools node(s) ` +
                        `do not have "Accept Injected Credentials" enabled — those tools will use the workflow-owner credentials, ` +
                        `not the caller's injected credentials. Enable "Accept Injected Credentials" on those nodes if injection ` +
                        `should be enforced end-to-end: ${names}`,
                    );
                }
            } catch {
                if (strict || authentication === 'autotaskCredentials') {
                    res.status(503).json({
                        error: 'Unable to verify connected tool configuration. ' +
                            'getParentNodes() failed — cannot confirm AutotaskAiTools nodes have ' +
                            '"Accept Injected Credentials" enabled. ' +
                            'Check n8n version compatibility or disable per-user authentication on this trigger.',
                    });
                    return { noWebhookResponse: true };
                }
                // In injection-only mode the check is advisory — proceed without it.
            }
        }

        // supplyData() performs metadata requests during discovery.
        const discover = () => this.getInputConnectionData(NodeConnectionTypes.AiTool, 0);
        let tools: N8nLikeTool[] = [];
        try {
            const supplied = parsed?.type === 'ok'
                ? await autotaskCredentialStore.run(parsed.creds, discover)
                : await discover();
            if (Array.isArray(supplied)) {
                tools = supplied as N8nLikeTool[];
            } else if (supplied && typeof supplied === 'object') {
                tools = [supplied as N8nLikeTool];
            }
        } catch {
            res.status(503).json({ error: 'Unable to load connected tools.' });
            return { noWebhookResponse: true };
        }
        if (strict && (parsed?.type !== 'ok' || !tools.length ||
            tools.some(tool => discoveredToolCallers.get(tool) !== parsed.creds))) {
            res.status(503).json({ error: 'Unable to verify caller-scoped tool discovery.' });
            return { noWebhookResponse: true };
        }

        let mcpServer: AutotaskMcpServer;
        try {
            mcpServer = new AutotaskMcpServer({
                serverInfo: { name: 'autotask-mcp-trigger', version: '1.0.0' },
                tools,
                injectAutotaskCredentials: effectiveInjectCredentials,
                requireInjectedCredentials: strict,
                httpRequest: httpRequestFn,
            });
        } catch (err) {
            console.error(
                '[AutotaskMcpTrigger] Failed to initialise MCP server: ' +
                (err instanceof Error ? err.message : String(err)),
            );
            res.status(500).json({
                error: 'AutotaskMcpTrigger: MCP SDK unavailable. n8n must be running with @modelcontextprotocol/sdk available.',
            });
            return { noWebhookResponse: true };
        }

        // ---------------------------------------------------------------------
        // Dispatch by webhook + version.
        // ---------------------------------------------------------------------

        try {
            if (isSseTransport) {
                if (webhookName === 'setup' && req.method === 'GET') {
                    // SSE setup — open a long-lived connection.
                    // Derive messageEndpoint from the actual incoming request path so that
                    // any n8n webhook prefix or reverse-proxy prefix is preserved in the
                    // `event: endpoint` value sent to clients. Building it from the raw
                    // node parameter loses those prefixes and clients would POST to the wrong URL.
                    const incomingPath = (req.url ?? '').split('?')[0];
                    const messageEndpoint = incomingPath.endsWith(`/${MCP_SSE_SETUP_PATH}`)
                        ? incomingPath.slice(0, -MCP_SSE_SETUP_PATH.length) + MCP_SSE_MESSAGES_PATH
                        : `/${(this.getNodeParameter('path', '') as string).replace(/^\/+/, '').replace(/\/+$/, '')}/${MCP_SSE_MESSAGES_PATH}`;
                    await requestHeaderStore.run(normalisedHeaders, async () => {
                        const { transport, server } = await mcpServer.openSseConnection(messageEndpoint, res);
                        const sessionId = transport.sessionId as string | undefined;
                        if (sessionId) {
                            const sessionKey = `${nodeId}:${sessionId}`;
                            if (sseSessions.size >= MAX_SSE_SESSIONS) {
                                await evictOldestSseSession();
                            }
                            sseSessions.set(sessionKey, { transport, server });
                            const cleanup = async () => {
                                sseSessions.delete(sessionKey);
                                try { await server.close?.(); } catch { /* ignore */ }
                            };
                            transport.onclose = cleanup;
                            res.on('close', cleanup);
                        }
                    });
                    return { noWebhookResponse: true };
                }

                res.status(405).json({ error: `Method ${req.method} not allowed for SSE transport` });
                return { noWebhookResponse: true };
            }

            // ---- Streamable HTTP (v2+) ----
            await requestHeaderStore.run(normalisedHeaders, async () => {
                await mcpServer.handleStreamableHttpRequest(req, res, (req as { body?: unknown }).body);
            });
            return { noWebhookResponse: true };
        } catch (err) {
            console.error(
                '[AutotaskMcpTrigger] webhook handler error: ' +
                (err instanceof Error ? err.stack ?? err.message : String(err)),
            );
            if (!res.headersSent) {
                res.status(500).json({
                    error: 'AutotaskMcpTrigger: internal error',
                    message: err instanceof Error ? err.message : String(err),
                });
            }
            return { noWebhookResponse: true };
        }
    }
}
