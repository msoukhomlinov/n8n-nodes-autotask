# Changelog

All notable changes to the n8n-nodes-autotask project will be documented in this file.

## [Unreleased]

## [2.32.0] - 2026-12-26

### Changed

- **Autotask MCP Trigger v2 supports per-user authentication in queue mode (#166).** Streamable HTTP requests use the caller's credentials for discovery and execution. Removed the unused trigger credential picker and made tool discovery failures explicit. Legacy SSE keeps its queue-mode restriction.
- **Require Injected Credentials** lets operators reject requests without Autotask headers when using Bearer or Header Auth. Existing optional injection still uses the saved account when all headers are absent.

### Security

- Reject unverified credentials and prevent caller-scoped tools from falling back to saved credentials if the caller context is lost or changes.
- Restrict injected zones to `https://webservicesN.autotask.net/atservicesrest` and disable redirects during verification. Injected requests bypass username-only disk caching and node-wide field processor reuse.

## [2.31.0] - 2026-12-26

### Changed

- **Autotask MCP Trigger supports Bearer and Header Auth for queue-mode MCP access — issue #162.** Added n8n built-in `httpBearerAuth` and `httpHeaderAuth` credential options alongside the existing per-user Autotask credentials and None. The inbound webhook validates these credentials before SSE, Streamable HTTP, and session DELETE handling, while connected Autotask AI tools continue to use their configured Autotask credentials. This gives queue-mode users a workaround for the stock MCP Server Trigger's Zod v4 schema conversion issue without changing per-user credential injection. The stock-trigger issue remains tracked upstream in n8n-io/n8n#48277.

## [2.30.2] - 2026-12-23

### Fixed

- **Autotask MCP Trigger published empty tool schemas on n8n 2.50.13+ (Zod v4 hosts) — issue #162.** The trigger converted tool schemas with `zod-to-json-schema`, which only understands Zod v3; n8n 2.50.13+ hosts Zod 4 (n8n's own MCP Server Trigger carries the same defect upstream — n8n-io/n8n#48277). Two v4 hazards are fixed in `nodes/Autotask/mcp-trigger/McpServer.ts`: schemas now convert through the Zod v4 instance's native `toJSONSchema({ target: 'draft-7', io: 'input', unrepresentable: 'any' })` when present (v3 schemas keep the library path, unchanged), and that check runs *before* the plain-JSON-Schema guard — Zod v4 objects expose `.type === 'object'`, which the guard previously returned raw, serialising to an empty `{}` inputSchema. MCP clients on affected n8n versions saw tools with no `properties`, sent every argument as a string, and validation then rejected numbers, booleans and arrays (`expected number, received string`). README troubleshooting now lists this failure mode and the workaround. Verified against zod@4.6.7 and the repo's zod 3.25.76 dev stack; unit tests cover both routing paths, the throw-fallback, and the JSON-Schema passthrough.
- **Contact / configurationItemRelatedItem delete notes lost their field descriptions on Zod v4 hosts — issue #162.** `schema-generator.ts` read existing field descriptions from `_def.description`; Zod v4 moved descriptions to the public `.description` getter (its compatibility `_def` stub only carries `type`), so the contact `companyID` and CIRI `configurationItemID` delete requirements silently *replaced* the fields' original descriptions instead of appending. Both blocks now read through a shared `readFieldDescription()` helper that tries `.description` first and falls back to `_def.description` (v3), preserving behaviour on both host zod versions.

### Security

- **Dev-only advisories cleared by a targeted lockfile refresh** — `cross-spawn` raised to 7.1.2 (argument-injection advisories, Dependabot #181/#184) and top-level `minimatch` to 11.0.22 (#182) via `npm update cross-spawn minimatch --package-lock-only --legacy-peer-deps`; `package.json` is untouched — both are transitive dev dependencies (cross-spawn arrives via the dev-only `@modelcontextprotocol/sdk`, minimatch via the lint toolchain) and neither ships with the node. The remaining `minimatch@10.2.6` copies are pinned by parent ranges (`@typescript-eslint/*`, `@oclif/core`, `@n8n/node-cli`, `rimraf`) and dismissed as tolerable risk; they clear when the dev toolchain moves to a zod-4-compatible stack (tracked separately — the full lockfile refresh currently fails with ERESOLVE because devDep `zod@^3.23.0` conflicts with `n8n-workflow` 2.50.x's `zod@^4.6.7` peer). The refresh also prunes peer-only lockfile entries that `--legacy-peer-deps` no longer records; the pnpm install path is unaffected.

## [2.30.1] - 2026-11-17

### Fixed

- **Get Many (Advanced) with `MaxRecords` in the advanced-filter JSON** — the JSON can set `MaxRecords` directly, bypassing the 1–500 limit of the Max Records parameter, and Autotask answers values above 500 with a bare HTTP 500 that gives no hint of the cause. With **Get All** on, a `MaxRecords` in the filter JSON must now be an integer from 1 to 500; anything else (above 500, below 1, decimals, booleans, strings, null, arrays, objects) fails before the query is sent, with an error naming the field and the limit. With **Get All** off the Max Records parameter still overrides the JSON value, unchanged. README troubleshooting now lists the common causes of a bare HTTP 500 on queries (unknown field names in `IncludeFields` or filters, `MaxRecords` above 500). See #159.

### Security

- **`moment` raised to `^2.31.0`** (GHSA-4p3w-j4w9-5jqw, path traversal in `moment.locale()` via a crafted non-string locale name). `moment` reaches the node through `moment-timezone`, whose `^2.29.4` range still allowed the vulnerable 2.30.x; it is now a direct dependency with a patched floor so upgrading installs pick up 2.31.0. The node never calls `moment.locale()`, so it was not exploitable through the node — this is a defence-in-depth floor. All other open Dependabot alerts are in development-only tooling or in packages resolved from the n8n host at runtime, and do not ship with the node.
- **Development lockfile refreshed** — `package-lock.json` (the lockfile Dependabot scans) had drifted from the pnpm overrides in `pnpm-workspace.yaml`, keeping already-fixed advisories open. It is regenerated with transitive dependencies updated to patched versions within range. Development tooling only; nothing changes for installs of the node.

## [2.30.0] - 2026-11-11

### Changed

- **UDF-management entities added** — two new Autotask entities (issue #160): `UserDefinedFieldDefinition` (create, update, get, getMany, count) and `UserDefinedFieldListItem` (values of a picklist UDF: create/update are parent-scoped under `/V1.0/UserDefinedFields/{udfFieldId}/ListItems`; read/getMany/count use the read-only standalone `/V1.0/UserDefinedFieldListItems` endpoint, so a `udfFieldId` filter selects one definition's values). Neither entity exposes `delete`: the Autotask API has no DELETE endpoint for UDF definitions or their list items — removal is soft, via `isActive=false`. Vendor constraints are documented on the entity descriptions: `udfType 1` = Company/Account, picklist = `dataType List`; `dataType`/`udfType` are immutable after creation; a company is limited to 200 active UDFs; `valueForDisplay`/`valueForExport` are required and unique per definition, and a default value's `valueForDisplay` cannot be renamed. Both entities are registered in `constants/entities.ts`, `resources/definitions.ts` and `Autotask.node.ts`'s resource/execute dispatch (standard node), plus `resources/tool/execute.ts`'s `RESOURCE_EXECUTORS` map (AI-tool/MCP dispatch), and surface automatically on the AI-tool node and the static tool surface. The vendor shapes were
live-verified 2026-11-11 in a read-only sweep on the published SDK 0.61.0 / iit-mcp-autotask 0.59.0:
the endpoint URLs answer as specced (including the parent-scoped
`/V1.0/UserDefinedFields/{udfFieldId}/ListItems` reads), a `udfFieldId` filter narrows the
standalone list endpoint to one definition's values, no delete operation exists on the surface, and
headroom against the 200-active-UDF cap was confirmed; the node wiring is unchanged, and the
live write round-trip (create, label update, deactivate via the parent-scoped ListItems path) was
exercised the same day under operator governance, with the test records left deactivated.

## [2.29.5] - 2026-10-08

### Fixed

- Stricter validation of identifiers used when building request paths.
- Stricter handling of pagination links.

## [2.29.4] - 2026-09-04

### Fixed

- **AI tool calls behind n8n's MCP Server Trigger failed on every operation with `"No bridge acquired for this context. Call acquire() first."` when the host n8n instance uses the `vm` expression engine (n8n's default since 2.35.0)** — `supplyData()` handed the live n8n context into the `DynamicStructuredTool`'s `func()` closure, and that closure called `context.getCredentials('autotaskApi')` fresh on every deferred tool invocation (the hot path — every real Autotask API request resolves credentials this way). Because the MCP Server Trigger invokes the tool's closure directly (LangChain's tool executor), outside n8n's normal per-node execution machinery, that call runs after the `vm` engine's isolate window for the originating execution has already closed, and n8n throws before our node's `execute()` or the Autotask API is ever reached. Credentials are now resolved once, synchronously, inside `supplyData()` itself (which always runs inside a valid isolate window) and closed over via a new `buildCachedCredentialProxy()` (`helpers/credential-proxy.ts`) — the `func()` closure and everything it calls (the rate-tracker key derivation, the `acceptInjectedCredentials` override-merge path, every downstream `autotaskApiRequest`) now reads the pre-resolved value instead of touching the live context at invocation time. A second, narrower live call on the same deferred path — `tool-executor.ts`'s `allowWriteOperations` case, which called `getNodeParameter` on the live context to re-check the write-operation safety gate — is now threaded through as a closure-known value from `supplyData()`/`execute()` instead (`ToolExecutionMetadata.allowWriteOperations`), so the gate itself can no longer throw under `vm` either. Root-cause fix: behaves identically whether the host n8n instance is on the `legacy` or `vm` expression engine, so it is safe on installs both before and after n8n 2.35.0. See #138.

## [2.29.3] - 2026-09-03

### Fixed

- **Inactive-contact temporary-activation workaround threw when Autotask's flat `GET Contacts/{id}/` returned `companyID: 0`** — `resolvePatchEndpoint()` (`helpers/inactive-entity-activation.ts`, used by `withInactiveRefRetry`/`withTemporaryActivation`) relied solely on that flat GET to resolve a contact's parent company before temporarily activating it, but Autotask's by-ID route occasionally returns `companyID: 0` for a contact that does belong to a real, active company — aborting the whole node run with an opaque "unable to determine its companyID" error, even for write flows unrelated to the contact itself (e.g. creating a `CompanyNote`). A bare `companyID: 0` from the flat GET now triggers a query-style confirmation lookup (`POST` to the `Contact` query endpoint with an `id` filter, `MaxRecords: 1` — the same pattern already used by the not-found probe in `tool-executor.ts`) instead of being trusted or treated as failure outright. Resolution uses `undefined` (not falsy-`0`) as the "unresolved" sentinel, matching `isLikelyId`'s existing rule that Company/Account is the one entity where `id = 0` is legitimate (the root company) — a root-company contact confirmed via the query fallback now resolves correctly instead of throwing. The error thrown when both lookups fail now names the calling reference field for easier diagnosis. Resolves #154.

## [2.29.2] - 2026-08-30

### Fixed

- **`countCompanyTotal` had no timeout, stalling every `company.searchByDomain`/`searchByIdentity` response on slow tenants** — the unfiltered tenant-wide count ran in parallel with the bounded scans but was awaited with no bound; on a slow/large tenant this blocked the whole response until the underlying HTTP client's own (long) timeout. The count is now raced against a 10s timer (`COMPANY_TOTAL_COUNT_TIMEOUT_MS`) per caller and degrades to `undefined` on timeout via the same failure-tolerant path already used for outright errors (`totalAvailable` omitted from the coverage block; `windowComplete` is unaffected — it only reflects the bounded scans' own cap semantics). Resolves #144.
- **Timed-out count requests kept running and could exhaust the Company endpoint's thread-limit slots** — the timeout only stopped our code from *waiting*; the underlying request kept holding one of the 3 concurrent Company-endpoint slots for its real duration (up to the HTTP client's 5-minute timeout), so repeated/retried searches could pile up requests until the bounded company scans themselves had no free slot and stalled too. The count is now single-flight on two layers, with **two Redis keys of deliberately different scopes**. **In-process**, the join key is the per-credential *usage identity* (normalised base URL + API integration code + username), so callers of the same credential join one request and no caller ever receives another credential's number. **Across queue workers**, coordination runs through the same Redis the thread semaphore already uses on the shared *thread-budget* identity (base URL + integration code, **no username** — the exact scope of Autotask's `Itgenatr005` 3-concurrent limit): an atomic `SET NX` claims `n8n-autotask:cnt-pend:{threadHash}` with an owner-token value, so two API users on one integration code are **serialised** instead of each oversubscribing the one budget they share. The claimant runs the one real count and publishes its outcome to its **own** `n8n-autotask:cnt-res:{usageHash}` key (results cached 30 s, failures 10 s); every other caller waits for the claim to be released and then claims and runs **its own** count — serialisation is shared, the data is not, because a zone URL hosts many tenant databases and a thread-scoped result key would disclose one tenant's totals to another. The claim is **renewed every 60 s for the full request lifecycle** (a static TTL cannot cover a request that queues for ~5 min and then runs for ~5 min), so the 360 s TTL is now purely the crash-recovery bound; release is a compare-and-set on the owner token, and a waiter may reap a marker whose embedded renewal epoch is past a 700 s hard cap only by CAS on the exact stale value it observed — so a live or merely slow owner's claim can never be stolen or deleted by an orphaned one. Published values are parsed strictly (`/^\d+$/` after the control tokens), so a junk or empty value can never surface as a fabricated `totalAvailable`. The per-caller 10 s bound is strictly tighter than before: the timer starts at function ENTRY and is raced against the whole workflow — credential scoping, every Redis command, the claim/wait loop and the real request — so a half-open or overloaded Redis (which has no command timeout of its own) can no longer hold the response open past it. When Redis is disabled or unhealthy the behaviour falls back to the usage-keyed in-process map alone. The claim renewal loop schedules its next tick *before* awaiting the current renewal, not from `renewCountClaim`'s `.finally()` — the EVAL has no command timeout of its own, so a stalled renewal could otherwise block every later tick and let a live claimant's marker expire — and the mid-flight Redis-failure fallback to the in-process path checks the caller's entry deadline first, so a claim attempt that stalls past the 10 s bound and then rejects no longer starts a fresh, uncoordinated count outside the distributed claim it was meant to replace. Tick-level decoupling alone was not enough, though: every renewal tick still shares ONE node-redis socket per credential, so a half-open connection (no error, no close, the peer just stops replying) parks the first EVAL forever and every later tick's EVAL queues FIFO behind it, meaning no renewal ever actually reaches Redis regardless of how independently the JS timers fire. Each renewal attempt is now bounded by its own 10 s timeout (`COUNT_RENEW_TIMEOUT_MS`, a plain timer that cannot be held open by the socket it polices); on expiry the shared client is force-evicted from the connection registry (new `invalidateRedisClient()` in `http/redis/client.ts`) so the next `getRedisClient()` for that credential reconnects instead of reusing the wedged socket — and deliberately without stamping the registry's failure-backoff timestamp, so that reconnect happens immediately rather than waiting out the 30 s cooldown meant for a genuinely unreachable endpoint (the endpoint is fine here; only one socket was wedged). The claimant's own loop stays dead for the rest of that request (its marker may still lapse and be reaped by another worker — the same accepted "duplicate count" worst case this mechanism already tolerates for a crashed claimant), but every OTHER caller sharing that credential stops being handed the same stuck connection. The initial Redis connection attempt itself can outlive the 10 s deadline before finally resolving to "no client" (a stalled handshake that only later fails) — this pre-claim fallback into the in-process path is now deadline-gated too, matching the mid-flight guard above, so a caller whose connection stalls that long no longer starts a real, uncoordinated count after the outer race has already given it up. Resolves #144.
- **Enrichment cache not scoped by credential identity** — the module-level raw-response cache and in-flight coalescing map in `helpers/enrichment.ts` (ticket/task/etc. display-field enrichment) were keyed without the credential identity, unlike every other per-tenant cache in the node. In a multi-tenant process (`acceptInjectedCredentials` / per-user MCP credentials), tenant A's enrichment API responses could be served to tenant B's calls for the same record IDs. Both caches are now keyed by `resolveCredentialIdentity(context)` (same derivation used by `metadataCache`/`artifactCache`/the picklist ID-set cache); a null identity (credentials unreadable) bypasses caching entirely rather than falling back to a shared key. Resolves #142.
- **Next-hop enrichment (e.g. `taskProjectNumber`/`taskProjectName`) silently dropped when the cache is bypassed** — `fetchEntityFields()` only handed the caller computed `outputFields`, so the nextHop lookup re-read the first-hop raw record via `getCachedRaw()`; with a null credential identity (cache bypassed by design above) that lookup always missed, even though the raw record had just been fetched. `fetchEntityFields()` now also returns a per-call raw-record map so nextHop chaining no longer depends on the shared cache having stored anything.
- **`package-lock.json` version lag (again)** — the lockfile's root `version` field lagged `package.json` (2.29.1 vs 2.29.2); both root version fields now track the package version.
- **`company.searchByDomain` no longer silently no-ops on an explicit `domain: null`** — the schema's `.nullish()` let an explicit `null` through untouched, and the executor's generic null-normalisation loop then collapsed it to "not provided" before dispatch, producing a misleading "search completed, no matches" (or, in some cases, an opaque internal-error) response for a search that never actually ran. `domain` now joins `EXPLICITNESS_SENSITIVE_KEYS` so an explicit `null` survives to a new pre-flight guard, which rejects `null` or any sentinel-absent string (blank, or the literal `'null'`/`'undefined'` — the same sentinel set used elsewhere for id/ticketNumber) with `INVALID_FILTER_CONSTRAINT` before any dispatch. Omitting `domain` entirely (the key genuinely absent) reaches `helpers/company-domain-search.ts`'s graceful "none" envelope, which now correctly normalises an absent value instead of throwing (e2e review: the omitted path previously reached `normaliseDomainInput(undefined)` uncoerced and threw a `TypeError`, surfacing as an opaque `INTERNAL_ERROR` — the exact symptom this fix exists to eliminate). Resolves #143.

## [2.29.1] - 2026-08-30

### Changed

- **`moveToCompany` reports `sourceDeactivated`** — parity with `moveConfigurationItem`: the success envelope now carries the positive-confirmation flag showing whether the source-contact deactivation PATCH was actually issued and acknowledged (the mover reports the outcome; a failed deactivation still leaves the move itself successful and is listed in `warnings`).

### Fixed

- **`package-lock.json` version lag** — the lockfile's root `version` field lagged `package.json` (2.27.4 committed / 2.28.9 in the working tree vs 2.29.0 published); it now tracks the package version.
- **Metadata re-fetch storm on degraded `getFields` reads** — the isActive-capability check in the entity value helper returned its safe-direction verdict uncached on every degraded (empty or throwing) metadata read, re-probing the metadata endpoint on every value lookup for the duration of the degraded window. Degraded verdicts are now memoised for a short TTL (60 s): the storm stops, the memo expires, and the next lookup re-probes — so a transient failure still cannot permanently suppress the active-filtering direction, and a recovered endpoint is picked up promptly.

## [2.29.0] - 2026-08-28

### Changed

- **Contact resource now supports `delete`** — the Autotask REST API supports `DELETE` on the Contacts entity only via the Company-scoped path (`DELETE Companies/{companyID}/Contacts/{id}`, resolved automatically); the standard node (`Autotask` → Contact → Delete, with a Dry Run toggle) and the AI tool (`autotask_contact` operation `delete`) both expose it. Resolves #146.
- **New error type `DUPLICATE_RECORD`** — duplicate-create rejections (both the pre-dispatch dedup check and the API's own "Duplicate X found" body) are now classified with a concrete recovery (`createIfNotExists` with `errorOnDuplicate=false`, or update the existing record ID) instead of a generic `API_ERROR` retry loop.
- **`companyNote.create` parity defaults** — an explicit create now defaults `actionType` to 3 ("Note: General"), `startDateTime`/`endDateTime` to now, and `assignedResourceID` to the impersonation resource or the company's active owner resource (same active-only rule as the contact mover's audit notes); every default is reported in `warnings`, and when no usable resource can be derived the model is told to supply `assignedResourceID` explicitly (never a silent skip on an explicit create).
- **`impersonationResourceId` is no longer advertised for non-impersonation resources** — the schema/opdoc gate is now resource-capability-aware (matching the description side), so e.g. `configurationItemTypes` no longer exposes a parameter the executor rejects.
- **`count` responses report `resolvedLabels`** — a label filter that resolved to an ID on a count call is now visible to the model (previously the resolution happened silently).
- **BREAKING: `configurationItemRelatedItem.delete` requires `configurationItemID`** — mid-development this operation was briefly removed after an initial 405 from the flat `ConfigurationItemRelatedItems/{id}` route, then restored once the parent-scoped route (`DELETE /V1.0/ConfigurationItems/{parentId}/RelatedItems/{id}`) was confirmed supported; the AI tool operation enum, opdoc, and standard node all expose `delete` again. Flat by-ID delete was never API-supported: saved workflows calling `delete` must pass `configurationItemID` (parent configuration item numeric ID or name) alongside `id`. Generic 405 (method-not-supported) rejections on other resources still classify as `INVALID_OPERATION` with a "do not retry" directive — this resource/operation pair is the one documented exception, since the parent-scoped route succeeds.
- **BREAKING: `proceedWithoutImpersonationIfDenied` now defaults to `true` on the standard node** — a create/update running under an impersonation resource that Autotask denies now silently retries as the credential-user identity by default (previously it failed with an error). Existing saved workflows that set an Impersonation Resource ID and never explicitly configured this toggle will see this behavior change on their next run. Set the toggle to `false` explicitly to restore the previous fail-closed behavior. The substitution is only logged via `console.warn` on this path — it is not currently surfaced in the node's execution output.

### Fixed

- **`DeleteOperation` no longer drops the parent-scoped path for a companyID of `0`** — the parent-ID check used JS truthiness, so a contact belonging to the root company (a legitimate `companyID` of `0`) fell through to a flat `/Contacts/{id}` endpoint that Autotask doesn't expose for delete. Affects every parent-scoped entity with a delete operation, not just Contact.
- **`DeleteOperation` dry-run preview now shows the actual normalized request URL** — previously it showed the raw, unpluralized endpoint (e.g. `/Company/123/Contact/456`) rather than the URL `autotaskApiRequest` actually sends (`Companies/123/Contacts/456/`). Endpoint construction now goes through the same `buildEntityUrl`/`buildChildEntityUrl` helpers used elsewhere, with an explicit fix so a numeric entity ID of `0` isn't dropped by their truthiness-gated ID segment.
- **`Autotask → Tool` resource's generic delete dry-run now previews the correct parent-scoped URL** — it had its own hand-rolled dry-run-delete shortcut that always built a flat, unscoped URL (e.g. `Contacts/{id}/`) regardless of whether the target entity is parent-scoped (e.g. Contact under Company), misrepresenting the request for any such entity. Removed the shortcut entirely — delete dry-run now flows through the same executor dispatch as every other operation. The five attachment resources (Ticket/TicketNote/TimeEntry/ExpenseItem/OpportunityAttachments) that hand-roll delete without going through `DeleteOperation` gained their own explicit dry-run guard, since they relied entirely on the removed shortcut for preview safety.
- **Phantom filter fields fail fast instead of looping** — a field advertised by `describeFields` but rejected by the Autotask query engine (e.g. ConfigurationItem `Manufacturer`) now returns `INVALID_FILTER_CONSTRAINT` with a nextAction that tells the model to drop the field, instead of "call describeFields and retry" (which re-advertises the phantom field forever). Suggests `referenceTitle` with `contains` as the viable brand/manufacturer search on configuration items.
- **Missing records on update/delete are reported as `ENTITY_NOT_FOUND`** — Autotask reports a missing record on update/delete as a permission-flavoured 403; the executor now confirms with a read (one extra GET, only on that rare path) and reports the truthful error. API "no matching records" bodies are also classified as not-found.
- **`moveConfigurationItem` summary tells the truth** — Autotask "move" is a clone + source deactivation; the success summary now says so explicitly (new record ID + the deactivated original) instead of "Moved … (ID: <clone>)", which made the model believe the same record moved.
- **Sparse `fields` selection is enforced client-side** — the API's paged next-URL does not reliably preserve `IncludeFields`, so later pages could come back with every field despite a sparse request. Every returned record is now projected to the requested columns (keeping `id`, `*_label` variants and `userDefinedFields`), so the sparse-fields contract holds on all pages.
- **Reference-label resolution fails fast on nameless entities** — a label filter on a reference entity that has no usable name field (e.g. ConfigurationItem, whose display name is `referenceTitle` and which has no `name` field) no longer triggers a full-entity scan that can hang past the protocol timeout; the value is passed through with a "use a numeric ID" warning. The ConfigurationItem display-field mapping is now registered (fixing the "Unable to find name in the ConfigurationItem Entity" warning on every response carrying a CI reference).
- **Permission/405 rejections stop advising retries** — `PERMISSION_DENIED` and method-unsupported errors now say the account/permission configuration is the blocker and to use a different operation or credential, instead of suggesting a retry that can never succeed.
- **Error hints use the unified tool names** — the legacy `aiHelper.*` function references in validation error text now read as `autotask_<resource>` with operation `describeFields`/`listPicklistValues`.

## [2.28.10] - 2026-08-27

### Fixed

- **`query` param no longer silently ignored on record searches** — `query` only filters picklist values (operation `listPicklistValues`). Passing it on `getMany`/`count`/other operations now returns a clean `INVALID_OPERATION` envelope explaining its real scope instead of returning the unfiltered population as if a full-text search had run. The schema description now states the picklist-only scope.
- **`filtersJson` now accepts the documented nested AND/OR form** — a single top-level `{"op":"and"|"or","items":[...]}` group is accepted (previously rejected with "must be a JSON array" even though the description advertised the nested form). This makes 3+-condition OR/AND searches possible beyond the two named filter slots.
- **`moveToCompany` `destinationCompanyId` now accepts a company name** — the field is typed `string` (matching the node's reference-field convention) and name labels are resolved to the numeric company ID before the move (reported in `resolvedLabels`). The root account record (ID 0) is never selected as a destination; unresolvable names fail closed with `WRITE_RESOLUTION_INCOMPLETE`. Previously a name label failed with a raw schema rejection and no label path existed.
- **`moveToCompany` audit notes are actually created and visible** — the mover posted non-API fields (`title`/`description`/`publish` instead of `name`/`note`), so the Autotask API rejected every audit-note write and the failure was swallowed on the success path. The mover now uses the real CompanyNote fields (`name`/`note`, `actionType` = "Note: General", required dates). `assignedResourceID` (required by the API) is set from the impersonation resource when the move runs impersonated, and otherwise falls back to the company's own `ownerResourceID` — only when that owner resource is ACTIVE (an inactive owner is never used: `assignedResourceID` is a reference field the write-retry machinery would temporarily re-activate, and reactivating a departed owner's account from an audit-note write is unacceptable; the note is skipped with a warning instead). The success envelope surfaces `auditNotes` (created note IDs, only when at least one note was actually created) and any mover `warnings` at the root.
- **`moveToCompany` opdoc matches the schema** — `describeOperation` documented `destinationCompanyId` as `number`; it now says `string` (numeric ID or company name, auto-resolved), matching the unified schema.
- **Tool descriptions keep their full operational surface under the 1300-char budget** — two review rounds fixed this properly: the helper-ops pointer moved into the static contract block (guaranteed first), the impersonation pointer and the canonical `Operations:` list sit in the guaranteed-visible prefix ahead of the long entity description, the contract lines are compact, the verbose UTC reference is last, and the truncation suffix points at all three helper ops. Verified on both MCP surfaces: on every on-surface tool the contract block, the full operations list, the write-safety header, and the impersonation line all survive the cut — truncation can now only amputate the per-call UTC reference and the tail of the entity description.
- **`query` guard is type-agnostic** — the `execute()` path (Agent V3) passes raw `item.json` past the Zod gate, so non-string `query` values (e.g. numeric) on non-picklist operations are now rejected with the same clean `INVALID_OPERATION` envelope instead of being silently ignored.
- **`moveToCompany` with a whitespace-only `destinationCompanyId` fails closed** — a blank/whitespace destination now returns a clean `MISSING_REQUIRED_FIELDS` envelope naming the field, instead of flowing into the resource executor and failing in the positive-integer gate with a confusing message.
- **`moveToCompany` with no audit note requested no longer emits `auditNotes: {0, 0}`** — the key is omitted when no note was created (matching the non-empty-context convention); a requested note that failed to create still surfaces via `warnings`.
- **`NO_RESULTS_FOUND` / `PERMISSION_DENIED` recovery text now references the unified tool** — both `nextAction` strings now name `autotask_<resource>` with the operation, matching the house convention the other error classes already follow.
- **`autotask_configurationItemWebhook` no longer advertises `count`** — the upstream API rejects count for Configuration Item Webhooks ("Operation count is not supported"), so the operation is excluded from the tool surface (same pattern as the inert company `delete`).
- **Contract block guidance for schema rejections** — tool descriptions now state that schema rejection text names the offending parameter and that the model should correct that parameter rather than retry the same payload.
- **`moveToCompany` company-name destinations fail closed on ambiguity** — if several active companies share the given name, the move is now rejected with `WRITE_RESOLUTION_INCOMPLETE` (listing every candidate ID in `ambiguousCandidates`) instead of silently picking the first match; the `nextAction` directs the model to retry with a numeric `destinationCompanyId`. A destructive contact move must never choose a destination at random. The rule is now declared on both contract surfaces the model reads (schema field description and `describeOperation`), so the model learns it before failing a destructive call.
- **Company-name destination resolution verifies each candidate's active state** — the resolver now checks every candidate's `isActive` value explicitly and, if the company field-metadata lookup degrades so the active-only filter cannot be established, disables name-based destinations for the request instead of risking an inactive company as the move destination (explicit numeric destinations are passed through to the API unchanged).
- **Audit-note attribution is safe for impersonated moves, and notes skip cleanly when no usable assigned resource exists** — note writes run inside the mover's `withActiveImpersonationResource` temporary-activation window, so even a persistently INACTIVE impersonation resource is active for the duration of the note write (the write-retry machinery therefore has nothing to reactivate) and is restored to inactive afterwards (wire-verified: the impersonation resource reads inactive before and after the move); if the window's pre-activation check itself fails, the move proceeds without activation and the window's warning says so — the note still carries the impersonation ID (tracked follow-up); no active-state gate is applied on that branch because one evaluated inside the window could never fire. The OWNER fallback keeps its active-only gate, and when no usable `assignedResourceID` can be resolved the note is now skipped with the resolver's warning alone — previously the mover POSTed the payload without the API-required field, so the API rejected it and a second, less informative `Failed to create … audit note` warning followed. The resolver's outer failure path also surfaces a warning instead of returning silently.

### Changed

- `destinationCompanyId` schema type on `autotask_contact` changed from integer to coerced string (accepts both numeric IDs and company names) — part of the `moveToCompany` label-resolution fix above.

## [2.28.9] - 2026-08-26

### Fixed
- **Convenience operations reject op-irrelevant parameters instead of silently ignoring them (F-2).** The unified tool schema publishes params shared across operations (strict `additionalProperties:false` rejects only UNKNOWN keys), so keys valid for other ops — `page`, `offset`, `filtersJson`, the `filter_field`/`filter_op`/`filter_value` pairs, `includeNotes`, `excludeTerminalStatuses`, `resourceID`, `mode`, helper-op params (`fieldId`, `query`, `page`, `targetOperation`) — passed validation and were silently dropped by the convenience handlers (`getByCompanyAndStatus`, `getUnassigned`, `countByPeriod`, `getByAge`, `getBySLAStatus`, `getFullDetail`). The model resent them, got byte-identical results every time, and stalled — the strongest stagnation driver observed in the agent-loop replay round. Each convenience handler now checks its param allowlist (derived per op as "published params the op does not consume" in `consumedParamsForOp`, ticket-convenience.ts) after the existing required-param guards and returns a precise `INVALID_FILTER_CONSTRAINT` envelope: `Parameter(s) 'page' are not supported by operation 'getByCompanyAndStatus' — supported: company, limit, …` with the supported list spelled out in both `summary` and `nextAction` (plus `unsupportedParameters` at the response root). Absent or explicitly-null/blank params stay inert; ops that DO consume the broad set (`getMany`, `get`, `count`) are untouched.
- **`null` / literal-`'null'` filter and status values error instead of silently degrading (F-5).** The v2.28.8 blank guard covered `''`/whitespace but not `null` (coerced to `0` on numeric columns via `Number(null)`, or skipped entirely by the convenience ops' `!== null` guards — `status:null` on `getByCompanyAndStatus` returned the unfiltered set with no signal) nor the literal string `'null'` (reached the API as raw varchar). `isBlankFilterValue` (filter-builder.ts) now treats undefined, null, blank, and the literal `'null'` (case-insensitive) as empty — `buildFilterFromParams` throws `EmptyFilterValueError` for all of them, and the convenience handlers reject `status`/`priority` of `null`/`''`/whitespace/`'null'` with the same precise `INVALID_FILTER_CONSTRAINT` envelope (naming the field, `mustRetryAfter: ['listPicklistValues']`) before any dispatch. `0` and `false` remain valid values.
- **Numeric status/priority values are validated against the picklist ID set (F-4).** S1 validation was label-based: an integer status that is NOT a real picklist ID (e.g. `status: 2` when the tenant's status picklist has no entry 2) passed the `isLikelyId` branch straight to the API and returned silent zero rows with no signal. The convenience ops now run their synthetic status/priority filters through `validateSpecialOpPicklistIds` (filter-builder.ts): ID-like values are checked against the picklist's ID set (inline `allowedValues` first, else the `listPicklistValues` payload — entries carry ids — cached 5 min per credential+resource+field; see the pr-reviewer B2 bullet below for the round-3 credential-identity keying). Unknown integer → `INVALID_PICKLIST_VALUE` with the available `id:label` list, `invalidPicklistValues` at the root, and `mustRetryAfter: ['listPicklistValues']`. Fallback branch: when the picklist payload carries no ids (or the metadata lookup fails), the numeric value passes through and a `numeric <field> value <v> returned 0 records — verify with listPicklistValues` warning is appended when the result set is empty. Valid IDs (e.g. `status: 1` = New), labels, and the general `getMany`/`count` path are unchanged.
- **`getByCompanyAndStatus` excludes terminal statuses by default, aligning with its sibling convenience ops (S2).** A call without `status` built no status filter at all, so terminal (Complete/Cancelled) records were returned — the agent-loop replay showed a consuming model seeing 2 terminal tickets and extrapolating "no open tickets", while `getUnassigned`/`getBySLAStatus` (and `getMany` via `excludeTerminalStatuses`) already excluded them. When no `status` is supplied the handler now appends a `status notIn <terminalStatusIds>` base filter from `RESOURCE_CONVENIENCE_CONFIG` (ticket `[5, 8]`, task/project `[5]`; appended only when the per-resource list is non-empty) — built exactly like `getUnassigned`'s hardcoded base filters: outside picklist validation and label resolution (hardcoded config IDs, never model input) and prepended to the API filter set. An explicit `status` (label or numeric ID) wins: only the `eq` filter applies, no terminal exclusion, so a model asking for `status='Complete'` gets complete tickets. The op description and `describeOperation` parameter doc (purpose + `status` param) now state: "By default terminal statuses (…) are excluded — pass an explicit status to include them." `getUnassigned`/`getBySLAStatus`/`getMany`/`countByPeriod`/`getByAge` filter sets and the published schema surface are byte-unchanged.
- **`createIfNotExists` UDF dedup fields use the supplied UDF value for validation, filtering, and comparison (Codex P1).** `findDuplicate` validated a UDF dedup field only for existence (the phantom check) and read the input value from `createFields[field]` in all three places — yet UDF input values live in `createFields.userDefinedFields[]` (`{name, value}` entries). A valid UDF dedup field was therefore treated as value-less (never threw `INVALID_DEDUP_FIELD`), the server-side `udf:true` filter push carried `undefined` (so no UDF narrowing ever reached the API), and the client-side compare of `apiValue` vs `undefined` matched nothing — `createIfNotExists` silently created a duplicate even when a matching record existed. A new `resolveDedupInputValue` helper resolves the input value per field (standard → `createFields[field]`; UDF → the matching `userDefinedFields[]` entry, name matched case-insensitively, mirroring the API-side `getEntityFieldValue` reader) and is used consistently in: (a) up-front validation — a UDF dedup field with no value supplied now gets the same precise `INVALID_DEDUP_FIELD` (`no-value`) error as standard fields; (b) the server-side filter push — the `udf:true` filter now carries the real value; (c) the client-side comparison `inputValue`. Standard-field behaviour is byte-unchanged (root-first resolution returns `createFields[field]` for standard names — Autotask forbids UDF/standard name collisions), the phantom-field (`not-a-field`) check and the metadata-unavailable graceful-degradation path are unchanged, and type-aware UDF comparison + both-null non-match dedup semantics are preserved.
- **`searchByDomain`/`searchByIdentity` coverage reports filtered-search completeness instead of matches-vs-tenant-population (Codex P2).** `windowComplete` was computed as `scanned >= totalAvailable` — the filtered query's match count (e.g. 1) against the UNFILTERED tenant-wide company count (e.g. 10,000) — so almost every selective search reported PARTIAL coverage ("scanned 1 of 10,000 companies … may not be included") even when the filtered query was below its cap and had returned every match. Completeness now derives from the filtered queries' own cap semantics: `windowComplete=true` only when every bounded filtered query feeding the result set returned BELOW its cap (website scan `< limit`, contact-fallback scan `< contactLimit`, id-in[...] resolution complete — every requested ID resolved within the 500-row cap — and the identity name query `< nameCap`); hitting any cap → `false` + the PARTIAL wording. `scanned` keeps its meaning as the row count those filtered queries returned (it is NOT the tenant population), `totalAvailable` stays published as informational tenant context, and the dispatch normaliser (`normalizeSearchCoverage`) no longer re-derives the flag from `scanned`/`totalAvailable` — it validates the producer's flag. The PARTIAL summary is re-worded to stay truthful ("…hit its cap after N records (tenant total: M companies); additional matching companies may not be included") instead of claiming "scanned N of M companies"; a below-cap result renders "complete filtered set … no further calls needed" with `isTruncated=false`, and no-match envelopes carry the now-truthful `windowComplete` at the root.
- **Parallel count and bounded company scans no longer clobber each other's `getNodeParameter` override on the shared context (Codex NEW-0).** `countCompanyTotal` and `runBoundedQuery` (company-domain-search.ts) installed their parameter overrides (count: neutralise `filtersFromTool`/`fieldsToMap`; queries: `returnAll=false` + `MaxRecords` + select-columns) directly on the SHARED execution context and restored them in `finally` — while the unfiltered total count was started without being awaited and ran in parallel with the bounded scans. With an unlucky interleaving the count's `finally` clobbered the in-flight query's override while the query awaited its API call, and the query's `finally` then restored the captured count override PERMANENTLY on the shared context — so later processing on that context (or the next input item) read neutralised filters and an empty field mapping instead of the caller's real values. Both helpers now install their override on an isolated child context (`Object.create(context)` — the same pattern `executeCountOperation` in tool-executor-helpers.ts already uses): the shared context is never mutated, the count and the scans still run concurrently, and each operation sees exactly its own override. Result semantics are unchanged (count stays tenant-wide, queries stay capped).
- **`searchByDomain` contact-fallback coverage is honest when the contact scan or ID resolution is capped (Codex NEW-1/NEW-2).** Two completeness holes in the round-1 cap semantics: (a) the no-match early return (contacts found, none with a valid `companyID`) computed `windowComplete` from the website scan alone (`companyResults.length < limit`) and ignored the contact scan — a contact scan that hit `contactLimit` means further matching contacts (with valid `companyID`s) may exist beyond the window, yet the no-match envelope claimed `windowComplete=true`; it now also requires `contactResults.length < contactLimit`. (b) the `id in [...]` company-name-resolution stage was treated as partial whenever `resolvedCompanies.length >= min(companyIds.length, 500)` — but the requested ID set is FINITE, so equality with the cap is NOT truncation: when every requested ID comes back the query has seen everything it could match, which made the common all-IDs-resolved case always report PARTIAL. A new `isIdResolutionComplete` marks that stage complete when the requested set fits the 500-row cap AND every requested ID resolved; it is still partial when the requested set exceeds the cap or any requested ID failed to resolve. Both the no-canonical-name and the fallback-result paths use it.
- **`company.searchByIdentity` rejects no-signal calls before any search (Codex NEW-3).** `companyName`, `email`, and `website` are all optional in the published schema, so a call with NONE of them ran zero queries and zero coverage stages yet still published `scanned: 0, windowComplete: true` inside a NO_RESULTS_FOUND envelope — reading as "a complete search found nothing" when nothing was searched. A new `anyOfGroups` contract kind (operation-contracts.ts — "at least one of", distinct from the existing `xorGroups`) is registered for `company.searchByIdentity` (`companyName` / `email` / `website`), so a no-signal call now gets a precise `INVALID_FILTER_CONSTRAINT` from `validateOperationContract` before any dispatch — no API calls, no coverage block — with `nextAction` restating `autotask_company with operation 'searchByIdentity'`. The anyOf rule flows into the operation description and the `describeOperation` usage notes; calls carrying at least one signal are unchanged, and the standard node path is unaffected.
- **F-5's explicit-null contract now holds on BOTH execution paths (pr-reviewer B1, round 3).** The round-2 F-5 fix (`status`/`priority` of `null` → precise `INVALID_FILTER_CONSTRAINT`) was neutralised before the handlers' guards by three stacked null-collapses — and on the Agent V3 `execute()` path the two documented execution paths disagreed on the exact input this fix targets: (1) `stripAndNormaliseItemJson` (execute() path only) collapsed `status:null` → `undefined` BEFORE the Zod parse, so the parse dropped the key and the `params.status !== undefined` guards never saw the explicit null; (2) `executeAiTool` (tool-executor.ts — SHARED by both the MCP supplyData/func path and the execute() path) deleted every null param, so even the MCP path silently returned the unfiltered (S2-applied) success set for `status:null` (confirmed by the run's live W9 probe — the round-2 review's sim had bypassed `executeAiTool` and concluded the MCP path errored precisely; it did not); (3) F-2's `irrelevantParamError` (ticket-convenience.ts) treated the framework-injected `resource` key (execute() builds `params = { ...parseResult.data, resource, operation }`) as op-irrelevant junk — so EVERY convenience-op call on the Agent V3 path was rejected with `INVALID_FILTER_CONSTRAINT "Parameter 'resource' is not supported"` before any F-5 guard could run, including perfectly valid calls. Fix: one shared `EXPLICITNESS_SENSITIVE_KEYS = {status, priority}` (exported from tool-executor.ts) — both the execute() strip and `executeAiTool`'s null normalisation now preserve an explicit `null` for these keys, so the handlers' `isUnusablePicklistParam` rejects `null`/`''`/whitespace/`'null'` with the precise F-5 envelope (zero API calls) on BOTH paths, and `status=null` yields BYTE-IDENTICAL envelopes on execute() and the MCP path (verified by offline replay of the built dist); `status` absent (`undefined`) still means "no filter" (the S2 terminal-status base filter applies) on both paths; `FRAMEWORK_PARAM_KEYS = {operation, resource}` are never flagged by F-2. All other params keep null→absent semantics (no null can leak to an API body: the handlers error on null before dispatch).
- **Picklist ID-set cache is keyed per credential identity (pr-reviewer B2, round 3).** F-4's `picklistIdSetCache` (filter-builder.ts) was keyed `resource.field` and shared across credentials, unlike every other cache in this package (metadataCache/artifactCache key `credentialIdentity|resource|…`). With two tenants' credentials in one n8n process (first-class here: `acceptInjectedCredentials` / per-user MCP Trigger credentials), tenant B's numeric status/priority was validated against tenant A's cached ID set → a spurious `INVALID_PICKLIST_VALUE` for a value valid in B but absent from A's set (listing A's values), or a SILENT ZERO for a value absent in B but present in A's set (the query runs, returns 0 rows, no warning) — exactly the failure class F-4 exists to prevent. The key is now `<credentialIdentity>|<resource>.<field>` using the SAME `resolveCredentialIdentity` derivation (hash over `Username`/`APIIntegrationcode`/`zone`/`customZoneUrl`, 16-char prefix) as the node's metadata/artifact caches — moved to `helpers/cache/service.ts` as the single shared source of truth consumed by both `AutotaskAiTools.node.ts` and `filter-builder.ts`. A null identity (credentials unreadable) bypasses the cache entirely (the `listPicklistValues` fetch fails in that state too, so nothing is ever stored). The 5-minute TTL and the 100-entry LRU cap are unchanged, and within-TTL cache hits for the same credential still avoid re-fetches. Verified by offline replay with two credentials holding disjoint 60-value status picklists: both cross-tenant failure modes (spurious reject, silent zero) reproduce pre-fix and are honest post-fix.
- **`searchByIdentity` rejects no-signal calls on BOTH surfaces — the guard now lives in the shared helper (lead L1, round 4).** The NEW-3 no-signal guard above was registered only on the AI-tool paths (OPERATION_CONTRACTS anyOf → precise `INVALID_FILTER_CONSTRAINT` envelope); the STANDARD node path dispatches `searchCompaniesByIdentity` (helpers/company-domain-search.ts) directly with no contract validation, and all three signals are optional node fields (default `''`) — so a call with all signals blank ran ZERO queries yet still published `coverage: {scanned: 0, windowComplete: true}` in a no-match response: "a complete search found nothing" when nothing was searched (runtime-verified against the built dist of the previous head). The guard now lives in the shared helper itself: `searchCompaniesByIdentity` throws a precise "at least one of companyName / email / website required — no search was run" error before any field fetch, query, or coverage computation. The AI surface is unchanged (the contract guard still rejects the same call first, with the precise `INVALID_FILTER_CONSTRAINT` envelope); the standard surface now renders the same rejection through the node's standard error flow (error item on `continueOnFail`, otherwise `NodeOperationError`). `searchByDomain` and every call carrying at least one signal are untouched.
- **The Agent V3 `execute()` path parses `item.json` with strip semantics again (lead L2, round 4).** F1 (v2.28.4) made the shared unified schema `strictObject` — correct for the MCP/supplyData surface — but `execute()` parses `item.json` against that same strict schema, so an item key outside the tool contract (e.g. a workflow data key next to the tool call) was rejected with `INVALID_INPUT` (`unrecognized_keys`), contradicting the v2.28.4 F1 changelog promise that the `execute()` path is "intentionally left as-is" (its `item.json` can legitimately carry workflow data beyond the tool call) and the v2.28.3 strip behaviour. `execute()` now parses with a strip-flavoured variant derived from the same schema shape (`runtimeZod.object(shape)` — the base strip behaviour of the runtime zod) at that one call site only: extra user keys in `item.json` are stripped again (pre-2.28.4 behaviour restored, behaviour on that path unchanged from v2.28.3), while type/enum/contract violations still surface precisely on both paths. The MCP/supplyData surface keeps the strict schema with `additionalProperties: false` untouched, and the stale "Zod strips any remaining unknown keys (defensive)" comment is corrected.
- **`searchByIdentity` match responses count the actual ranked candidates, not the envelope (lead N1, round 4).** The dispatch match branch published `returnedCount: records.length` — where `records[0]` is the search ENVELOPE, so the count was always 1 — and a summary of "Found 1 ranked … candidates" while the actual candidates (N items) sat in `records[0].results` (`records[0].count: N`): a self-contradictory response that made a multi-candidate result read as a single hit. The branch now unwraps the envelope's results exactly like its `searchByDomain` sibling: `records` carries the actual ranked candidates and `returnedCount` / `summary` count them. No-match rendering and the root coverage fields are unchanged.
- **The Agent V3 `execute()` path applies the v2.28.5 per-resource operation exclusion (lead N4, round 4).** `execute()` computed its allowed-ops set from the node's configured operations WITHOUT the per-resource `getResourceOperations` filter that `supplyData()` applies (v2.28.5 P1), so an operation the API cannot run for that resource — `company.delete` (the Autotask API has no Company deletion endpoint) on a workflow that still configures it — passed `execute()`'s "not configured" guard and deep-threw `NodeOperationError` from the resource executor (aborting the Agent V3 run unless `continueOnFail`) instead of the flat `INVALID_OPERATION` envelope the AI surface returns (and never offers in its published enum). The same filter + `console.warn` now applies to the `execute()` path's allowed set: the op drops out, so a human-crafted workflow item carrying it receives the flat `INVALID_OPERATION` envelope — path parity with the AI surface. Operations valid for the resource are unchanged.

- **The derived candidate slice is folded into the `searchByDomain`/`searchByIdentity` completeness verdict (lead B1, round 5).** The coverage verdict reflected the raw filtered queries' caps only, while the DERIVED candidate set — distinct companies from the contact-email fallback (`searchByDomain`) and the ranked candidates merged from the domain/name stages (`searchByIdentity`) — is sliced client-side at `limit`: with 30 matching companies and the default `limit` 25, both ops published "complete filtered set … no further calls needed" with `hasMore:false` / `isTruncated:false` while lower-ranked matches were withheld (runtime-verified on the built dist of the previous head — 30→25 "complete" on the contact fallback, 40→25 "no further calls needed" on identity). The producer now reports the pre-slice candidate count as a `truncationNote` naming the truncating stage ("…the derived candidate set was limited to N of M (limit L) — raise 'limit' or narrow the search") and folds it into `windowComplete`: ANY truncation source (raw query cap OR derived slice) → `windowComplete=false`, `hasMore=true`, `isTruncated=true`, a PARTIAL summary that names the stage, `truncationNote` at the response root, and `truncationReason:'derived-candidate-cap'` (a raw-only cap keeps the established cap wording and `'bounded-scan'`); `scanned`/`totalAvailable` stay published as context, and the dispatch normaliser still trusts the producer's flag instead of re-deriving it. Scans where every stage is below its cap are unchanged (complete wording, `hasMore=false`), and no other operation's envelope is touched.
- **`describeOperation` parameter blocks for `getByCompanyAndStatus`/`getUnassigned`/`getBySLAStatus`/`getByAge` now list the recency family (lead N1, round 5).** The F3 op-doc blocks mirror the fields the schema generator publishes, but omitted `recency` / `since` / `until` / `recency_field` — which the unified schema DOES publish for these ops (they are `supportsFilters` list-family ops, so the shared read-param block is emitted even for convenience-only operation sets) and which the handlers consume (recency filters appended to the query) — so `describeOperation` under-documented accepted parameters while the same ops' tool description still advertised "Use 'recency', 'since', or 'until' to narrow by date". The four blocks now list the trio plus `recency_field`. Doc-only: the published schema surface and op behaviour are byte-unchanged.

- **Search coverage note names both truncation reasons and the four convenience op-doc blocks share one param order (round 6, doc polish).** The `searchByDomain`/`searchByIdentity` tool-description COVERAGE note asserted `truncationReason=bounded-scan` as the sole `windowComplete=false` cause, which the round-5 derived-candidate-cap verdict rendered stale — it now names both values and points at `truncationNote` for the truncating stage. The round-5 `getByCompanyAndStatus` op-doc block listed the recency family before `limit`/`returnAll` while its three siblings listed it after — order unified (doc-only; no schema or dispatch change).
- **Picklist lookups that fail with an infrastructure error no longer classify the outage as `INVALID_PICKLIST_VALUE` (round 7, C1/N2).** When a write field's picklist value lookup threw an infrastructure error (timeout / 401 / 403), the resolver emitted BOTH the `[INFRASTRUCTURE]` warning AND an unconditional `[PICKLIST_MISMATCH]` warning for the same field — the value had never been validated, yet the write guard partitioned on the mismatch tag and returned `INVALID_PICKLIST_VALUE` + `mustRetryAfter: ['listPicklistValues']`, directing the model to retry the very operation that is down (retry loop into the same outage). Now: the resolver suppresses the `[PICKLIST_MISMATCH]` emission whenever the lookup itself failed (infra or otherwise — the catch already records the failure and the raw value is kept as-is); the write guard adds a defensive second line (a `[PICKLIST_MISMATCH]` for a field carrying an `[INFRASTRUCTURE]` warning is dropped from both partition buckets, so it adds no `listPicklistValues` and no `describeFields` directive); a purely infrastructure failure now classifies as `WRITE_RESOLUTION_INCOMPLETE` with an infrastructure-oriented `nextAction` ("retry the same call once the service recovers" — never a directive into the outage); `ctx.invalidPicklistValues` lists only values that were actually validated (never one whose lookup failed). Genuine mismatches from fields whose lookup SUCCEEDED still classify `INVALID_PICKLIST_VALUE`; in mixed cases (one field down, another genuinely invalid) the picklist classification is kept for the validated field and the infrastructure failure stays surfaced in `ctx.infraErrors`.
- **The untagged "not found" fallback no longer pre-empts the picklist / required-field / concurrency classifiers (round 7, C2/N3/N4).** In `formatApiError` the untagged `'not found'` / `'does not exist'` substring check ran BEFORE the picklist, required-field, concurrency and permission branches — so `Picklist value 'foo' not found` classified as `ENTITY_NOT_FOUND` (recovery: search for a record ID) instead of `INVALID_PICKLIST_VALUE`, the repo's own `Required field 'name' not found in entity 'Resource'…` throw (field-mapping.ts, reachable via the `formatApiError` catch-all) classified as `ENTITY_NOT_FOUND` instead of `MISSING_REQUIRED_FIELDS`, and lock/concurrency messages that also mention a not-found record lost their `CONCURRENCY_CONFLICT` type (N3, latent). The untagged fallback now runs AFTER all four classifiers; the TAGGED `[NotFoundError]` check keeps its first position (E1) — Autotask's canonical not-found bodies, which often hedge with "permission" wording, still classify `ENTITY_NOT_FOUND`. The picklist classifier is extended to the `'not a valid value'` / `'is not a valid'` phrasing family (N4), so `…is not a valid value for field X` now gets `INVALID_PICKLIST_VALUE` + the `listPicklistValues` directive instead of generic `API_ERROR`. One documented judgement: an UNTAXED message containing both 'not found' and permission wording now classifies `PERMISSION_DENIED` (the permission branch runs before the untagged fallback). This is accepted because the API's canonical not-found bodies are the TAGGED ones (handled by the untouched E1 check) and the untagged not-found branch is now only a residual fallback — the permission wording's recovery ("data can exist but still be inaccessible") remains the safer directive for an ambiguous dual-phrase message.
- **`atRiskWindowHours` is mode-aware for `getBySLAStatus` (round 7, C3/N1/N5).** `consumedParamsForOp` allowed `atRiskWindowHours` for `getBySLAStatus` unconditionally, but the handler reads it only in the `slaStatus='at_risk'` branch — a `breached`/`compliant` call carrying it SUCCEEDED with the parameter silently dropped (the exact stagnation pattern `irrelevantParamError` was added to prevent), and the rejection text for genuinely unsupported parameters advertised it as supported for ALL modes (N1). The parameter is now consumed only when `slaStatus === 'at_risk'`; in the other modes it is rejected with the same precise `INVALID_FILTER_CONSTRAINT` envelope as any other op-irrelevant parameter, and the "supported parameters" list in the rejection text derives from the mode-aware set, so it never claims `atRiskWindowHours` for breached/compliant. N5: an EXPLICIT `atRiskWindowHours` of 0 or negative with `slaStatus='at_risk'` now appends a `warnings[]` entry ("…the value was ignored and the 4-hour default window was applied") instead of silently substituting the default — behaviour unchanged, response now truthful. `at_risk` calls with a positive window, or with the parameter absent, are byte-identical.

- **Round-8 polish: three classifier/param nits from the squad's round-7 re-review.** (1) The round-7 N4 picklist classifier's bare `'is not a valid'` clause over-matched non-picklist validation bodies — `The value 'x@y' is not a valid email address` and `The value 5 is not a valid quantity` classified as `INVALID_PICKLIST_VALUE` with a `listPicklistValues` retry directive. The bare clause is dropped; the `'not a valid value'` phrase still routes `…is not a valid value for field X` to `INVALID_PICKLIST_VALUE`, and the other phrasings return to generic `API_ERROR` (their pre-round-7 classification). (2) A FIELD-level not-found body (`The picklist field 'status' was not found on entity Ticket`) now classifies `INVALID_FIELDS` with a `describeFields` recovery instead of `INVALID_PICKLIST_VALUE` + `listPicklistValues` on a nonexistent field — the branch runs before the picklist classifier (the body contains the word 'picklist') but after the required-field classifier, so `Required field … not found in entity …` keeps `MISSING_REQUIRED_FIELDS`. (3) `atRiskWindowHours` string handling: round 8 added handler-side coercion + warnings for explicit unusable values; round 9 (below) found that handler branch unreachable via the schema-gated paths and fixed it at the schema level — `rz.coerce.number()` makes `"24"` parse on BOTH paths while the published JSON schema stays byte-identical.

- **`atRiskWindowHours` parses numeric strings on BOTH execution paths (round 9, C4).** Round 8's handler-side string coercion was unreachable in practice: the `execute()` path safe-parses `item.json` through the L2 strip variant of the unified schema, and the MCP path uses the strict variant — both built from the same field shape where `atRiskWindowHours` was `rz.number()`, so a numeric string (`"24"`) failed with `INVALID_INPUT` (`Expected number, received string`) before any handler code ran. The schema field was changed to accept numeric strings: the published JSON schema property is byte-identical (`{"type":["number","null"]}` — verified with n8n's exact zod-to-json-schema converter), so MCP/Copilot Studio consumers see no change; `"24"` parses to `24` on both paths while non-numeric strings still fail with a clean Zod error. (Round 10 restricted this to numeric strings only — see below.)

- **`atRiskWindowHours` accepts numeric strings ONLY — other types are rejected again (round 10, C5).** Round 9's `rz.coerce.number()` coerced more than the published contract (`{"type":["number","null"]}` + numeric strings) allows: JSON `true` became `1` — silently selecting a 1-hour SLA window — and `[24]` became `24`, both bypassing the intended `INVALID_INPUT` on both execution paths. The field is now `rz.preprocess(<numeric-string-only coercion>, rz.number().nullish())`: numeric strings (`"24"`, `" 24 "`) convert to numbers on both paths; booleans, arrays, objects, `""` and non-numeric strings pass through untouched and are rejected by the number schema with a clean per-type error on both paths; numbers, `null`, and absent values are unchanged. The `.nullish()` sits INSIDE the preprocess wrapper so the converter's nullable fast-path fires on the plain inner `ZodNumber` and the full published schema property (type array + description) stays byte-identical — verified with n8n's exact zod + zod-to-json-schema versions, including a full-string compare across both path variants; the top-level schema remains a plain Zod object for n8n's `normalizeToolSchema`, and the repo already ships `rz.preprocess` in production (cross-version safe on n8n's zod v3 top-level copy and the nested zod v4). The round-8 handler branch remains as defense-in-depth for direct handler invocation. Sibling-param audit: `olderThanDays`/`limit`/`offset`/`page` stay strict numbers with no advertised string tolerance — `atRiskWindowHours` was the only advertised-but-unreachable param.

## [2.28.8] - 2026-08-26

### Fixed
- **Special-op status/priority filters are picklist-validated before dispatch (S1).** The ticket/project convenience operations (`getByCompanyAndStatus`, `getUnassigned`, `countByPeriod`, `getByAge`) built synthetic filters from model-supplied `status`/`priority` values and ran them through label resolution, but never blocked the result: a value that resolved to neither a numeric ID nor pending candidates (e.g. `status='not 5'`, `priority='lt 5'` — model confusion between filter syntax and a value) was handed to the API as a raw varchar and failed with `NodeOperationError: Conversion failed … to data type int` — no flat envelope, no `nextAction`, and in the replay loop that error fed four identical retries (R3-P1). Each handler now rejects `unresolvedPicklistFilters` before dispatch via a shared `buildPicklistFilterBlocker` (filter-builder.ts): partial match → `INVALID_FILTER_CONSTRAINT` with `pendingConfirmations` candidates; no match → `INVALID_PICKLIST_VALUE`; both carry `mustRetryAfter: ['listPicklistValues']` and name the attempted value against the available labels. Numeric IDs and exact picklist labels behave exactly as before (resolve/pass through to the API). The unresolved-picklist detection in `resolveAndClassifyFilters` is now aligned with the resolver's own predicate — integer-typed fields Autotask reports with `isPickList: false` (status/priority on some entities) are flagged too, so the general `getMany`/`count` path blocks the same value class instead of passing it to the API. Blank (empty/whitespace) values are rejected by the S4 guard below before resolution is even attempted.
- **Empty filter values error instead of silently degrading (S4).** `buildFilterFromParams` dropped a filter whose `filter_value` was `''` (the query ran unfiltered while the caller believed it filtered) and let whitespace-only values through (coerced to `0` on numeric fields — a `status=' '` filter on an integer column matches nothing, a silent zero); the convenience operations accepted `status: ''` / `priority: ''` and dispatched a match-nothing `eq` filter (replay trap: `status=""` → silent 0-of-0 "complete set"). `buildFilterFromParams` now throws a typed `EmptyFilterValueError` for an undefined, empty, or whitespace-only `filter_value` on any value-bearing op (`eq`, `lt`, `in`, …) — same for the `filter_field_2` pair — which `tool-executor.ts` renders as `INVALID_FILTER_CONSTRAINT: filter_value is empty for field '<f>' — supply a value, or use op exist/notExist for presence checks`. `exist`/`notExist` valueless filters are unchanged, and `filter_value: 0` / `false` remain valid values (never blank). The four convenience operations reject a blank `status`/`priority` with the same precise error class before any dispatch. Deliberate behaviour change: silent-drop → explicit error.

## [2.28.7] - 2026-08-26

### Fixed
- **`getMany`/`count`-injection resolves resource keys to entity names before querying (F4).** The count-injection helper (`executeCountOperation`) handed the AI-tool **resource key** to `CountOperation`, but `CountOperation`/`BaseOperation` key their metadata lookups by **entity name**. For the three resources whose `resourceKey` override differs from the lowerCamel entity name (`configurationItems`→`ConfigurationItem`, `configurationItemTypes`→`ConfigurationItemType`, `opportunityCategories`→`OpportunityCategory`) the lookup missed, so `getMany` (and the recency/`countByPeriod` paths that reuse the helper) always logged `Invalid entity type … not found in metadata` and dropped the injected total (`totalAvailable=null`, "Count query failed — total matching records unknown") — while a standalone `count` on the same resource still worked because it is routed through the standard executors, which already pass entity names. A new `entityNameForResource()` resolver in `constants/entities.ts` maps a resource key to the canonical entity name (explicit `resourceKey` override first, then lowerCamel entity name, else the input unchanged) and is now used by the count path. The same resolver is applied to the two other AI-path call sites that pass a resource key into the entity-name-keyed `getEntityMetadata` (`getParentRequirement` in `description-builders.ts`, parent-ID enrichment in `error-formatter.ts`) so those stop silently returning `undefined` for override-keyed resources. No standard-node `execute()` path changes (it already passes entity names).
- **`createIfNotExists` dedup no longer returns false duplicates for phantom/dropped fields (D1, write-safety).** Two changes, both in the dedup layer that all seven `createIfNotExists` creators route through. (a) `compareDedupField` now returns `false` when the value is null/undefined on **both** the API record and the input — absence on both sides can never be a duplicate match (the old `return true` made a phantom or dropped dedup field match *every* record in scope, so the first unrelated record was returned as "the duplicate" and the create was skipped with `outcome='found'` pointing at the wrong ID — e.g. dedup on a `configurationItems` field that neither persists nor filters). (b) `findDuplicate` now validates the dedup fields up front when field metadata is available: a field that is neither a standard nor a UDF field of the entity, or a real field whose create value was dropped (null/undefined/empty string), throws a precise `DedupFieldError` surfaced by the AI-tools layer as `INVALID_DEDUP_FIELD` with `mustRetryAfter:['describeFields']` (a new error type added to `ERROR_TYPES` + the actionable-prefix set). When metadata is unavailable the previous graceful degradation is kept (scope filters + client-side matching, no hard failure).
- **Special list ops render honest summaries when the total/nextOffset are unknown (D3).** `buildListResponse` interpolated the `Found N of <total> … more not shown. Use nextOffset: <nextOffset>` template unconditionally, but special read ops (`searchByKeyword`, `getByCompanyAndStatus`, `getByAge`, `getByResource`, `getUnassigned`, …) publish `hasMore` **without** `totalAvailable`/`nextOffset` (bounded per-stage/per-call caps), producing the model-facing artifact `Found N of  records — 0 more not shown. Use nextOffset: undefined`. The `of <totalAvailable>` clause now renders only when the total is actually known, and `nextOffset` is emitted only when it is a real number (otherwise a "narrow filters" hint is given). Ops that DO carry a total + nextOffset keep the exact historical template (byte-identical summaries).
- **`describeOperation` publishes the parameter block for special read ops (F3).** The operation-doc builder filled `parameters.required/optional` only for standard ops; the ticket/project special read ops (`countByPeriod`, `searchByKeyword`, `getByCompanyAndStatus`, `getByAge`, `getBySLAStatus`, `getUnassigned`, `getFullDetail`, `timeline`) shipped empty `parameters` blocks with their requirements only in the purpose prose. `getReadOpParams()` now carries per-op blocks for all of them, mirroring the fields the schema generator actually publishes (resource-gated: `priority` only on `ticket` via `RESOURCES_WITH_PRIORITY`; ticket's identifier-pair ops accept `id` OR `ticketNumber` via `IDENTIFIER_PAIR_OPERATIONS`). Entries that depend on the resource are functions of the resource key, resolved in `buildOperationDoc`; standard-op blocks are unchanged.

## [2.28.6] - 2026-08-26

### Fixed
- **`moveToCompany` skip / dry-run no longer reports a success-shaped envelope (F-C).** When the duplicate-email safeguard skipped the move, the flat envelope's top level said `…successfully` and exposed a top-level `id` — on a skip with a found duplicate that `id` was the PRE-EXISTING duplicate contact (the mover reports it as `newContactId`), and on a no-duplicate skip it was the source contact ID. A chaining model would believe the move happened and operate on the wrong record; the truth (`skipped: true`, "No changes were made") was buried in `record.warnings`. `operation-dispatch.ts` now validates `skipped`/`dryRun` BEFORE `newContactId`, and the dispatch result carries `outcome: 'skipped' | 'dry-run'` plus root context (`sourceContactId`, `destinationCompanyId`, `duplicateContactId` when the mover found a duplicate, `warnings` with the mover's reason). `response-builder.ts` renders a new compound-style no-change envelope (`buildNoChangeMutationResponse`): `summary: 'No changes were made — moveToCompany skipped: <reason>.'` (or `'No changes were made — dry run.'`), top-level `outcome`, root context fields, and NO top-level `id`. Real moves are unchanged: `id = newContactId` with the existing `…successfully` shape. The `moveToCompany` operation doc (purpose + `skipIfDuplicateEmailFound` param) now states the skip/dry-run outcome semantics. `contact-mover.ts` itself is untouched — the standard-node path still consumes its result shape.

## [2.28.5] - 2026-08-25

### Fixed
- **`company.delete` no longer published for an operation the API cannot run (P1).** The Company entity declared `DELETE` in `constants/entities.ts` even though the Autotask API has no Company deletion endpoint (the bundled swagger spec has no `DELETE /company/{id}` path), so the AI tool advertised `delete` in the published operation enum while every call failed pre-dispatch with a generic `API_ERROR "Operation delete is not supported"`. The `DELETE` declaration is removed, so `getResourceOperations('company')` no longer lists `delete` and the operation disappears from the published schema, the tool description, and the node's operations dropdown. As a backstop for workflows that already have `delete` configured for Company (the surface now excludes it), `resources/companies/execute.ts` answers a `delete` call with a specific, actionable message — "Operation delete is not supported for Company — the Autotask API has no Company deletion endpoint. Remove delete from the node operations." — instead of the generic "not supported" throw. No `delete` case was added: the API call would 404/405, so shipping a guaranteed failure is worse than hiding the op.
- **Write-resolution blocker names the failing field instead of `[general-resolution-failure]` (F2a).** The field-name extraction regex in `write-guard.ts` required a `for ` prefix (`/for (?:field )?'([^']+)'/`), which the "no known entity type" reference warnings did not use (e.g. company `ownerResourceID` — a required field with no resolvable entity type), so a model blocked on such a field could not tell which field failed. The regex is now `/field '([^']+)'/` in both `summariseResolutionState` and `buildWriteResolutionBlocker`, and `label-resolution.ts` uses the uniform "Could not resolve reference label for field 'X' (no known entity type) — …" wording on both the write and read-filter paths (write-path exception warnings now say "for field 'X'" too), so every resolution-failure warning yields its field name.
- **Invalid picklist value on a write field classifies as `INVALID_PICKLIST_VALUE` (B2).** The write path blocked an unresolvable picklist label as generic `WRITE_RESOLUTION_INCOMPLETE` pointing at `describeFields`, while the read-filter path already classified properly. The write-path picklist branch now emits `[PICKLIST_MISMATCH] Could not resolve picklist value 'V' for field 'F'`, and `buildWriteResolutionBlocker` partitions the unresolved warnings: any picklist mismatch → `errorType INVALID_PICKLIST_VALUE` with `mustRetryAfter: ['listPicklistValues']` (plus `'describeFields'` when reference-style failures are present too), `invalidPicklistValues: [{field, value}, …]` at the response root, and a one-sentence `nextAction` naming the affected field(s) — matching the documented taxonomy. Warnings without a picklist mismatch keep the existing `WRITE_RESOLUTION_INCOMPLETE` branch (now with proper field names via the F2a fix). The read-filter classification (v2.22.3 `INVALID_FILTER_CONSTRAINT` behaviour) is untouched.

### Changed
- **Per-resource operation filter in the AI tools node (P1b).** `supplyData()` previously validated the configured operations against the global `SUPPORTED_TOOL_OPERATIONS` list only, so an operation valid for other resources (e.g. `delete`) slipped through for a resource that does not support it. Operations not in `getResourceOperations(resource)` are now excluded from the tool surface. This is deliberately not a hard failure — existing workflows (including ones that configured `delete` on Company) keep working, the op simply vanishes from the published enum — and the exclusion is never silent: a `console.warn` always fires, and a short note is appended to the tool description when the 1300-character budget allows it.

## [2.28.4] - 2026-08-25

### Fixed
- **Strict unified tool schemas reject junk arguments (F1).** Unified tool schemas are now `strictObject`, publishing `additionalProperties: false`. Unknown keys (e.g. a wrong filter key such as `name` on a company query) are rejected with a precise `unrecognized_keys` error naming the key instead of being silently stripped — which previously made the call "succeed" with unfiltered data reported as if filtered. The `execute()` path is intentionally left as-is (its `item.json` can legitimately carry workflow data beyond the tool call) — this promise is honoured from v2.28.9 (round 4): the strictening had made that path reject extra keys with `INVALID_INPUT`, and `execute()` now parses `item.json` with a strip-flavoured variant of the strict schema (see the 2.28.9 round-4 bullet).
- **Honest coverage on `searchByDomain`/`searchByIdentity` (C1).** Both bounded company-scan operations now publish a `coverage` object (`scanned`, `totalAvailable` from one unfiltered count call, `windowComplete`). When the scan window does not cover the whole company population the summary states PARTIAL coverage, `isTruncated: true` and `truncationReason: 'bounded-scan'`, and the coverage fields are spread at the response root. A no-match is reported as `NO_RESULTS_FOUND` with the same coverage context, so a bounded no-match can no longer read as "definitely no company has this domain/identity". Operation docs state the partial-coverage semantics.
- **Not-found error classification precedence (E1).** `formatApiError` now checks the deterministic Autotask `[NotFoundError]`/`[NotFound]`/`[NotExists*]` tag before the permission branch, and the `not found`/`does not exist` phrase branch runs above the permission branch. A not-found message that hedges with a "permission" phrase (e.g. the sandbox's `get` response for a bad ID) is now classified `ENTITY_NOT_FOUND` with a correct ID-validation `nextAction` instead of `PERMISSION_DENIED`.
- **Config-aware `targetOperation` example + impersonation hint only when the field is in the schema (F3).** The `targetOperation` schema description now examples the first non-helper operation of the configured set (e.g. `getMany` on a read-only config) instead of a stale literal that can never be valid. The "Impersonation supported" description hint is only advertised when the unified schema actually contains `impersonationResourceId` (shared `schemaHasImpersonationField` predicate), so a read-only tool no longer advertises a parameter the model cannot pass.

## [2.28.3] - 2026-08-18

### Fixed
- AI tool `create`/`update` calls no longer fail with `INVALID_WRITE_FIELDS` when the LLM includes the helper-operation control params `mode`, `fieldId`, or `query` (or `page`) in the call — e.g. carried over from an earlier `describeFields`/`listPicklistValues` call in the same turn (issue #136). `buildFieldValues()` now drops these control params by exact schema spelling before write-field validation, unless the resource has a real write field with the exact same name. A case-variant real field (e.g. a webhook `fieldID`) is therefore never conflated with the helper spelling (`fieldId`) — a stale helper param is dropped rather than canonicalised onto the real field.

## [2.28.2] - 2026-08-16

### Changed
- Removed the three unreachable "proceed anyway for Deactivated" branches inside the HMAC verification block of `AutotaskTrigger.webhook()`. Every `Deactivated` event is already acknowledged and returned before HMAC verification (the pre-HMAC early return added in v2.20.2 for GHSA-hh59-fgrr-93hf), so the branches could never execute — but they kept the deactivation-bypass pattern alive in the code and risked a future refactor re-introducing the bypass. The HMAC block is now a straight fail-closed path: missing signature → error, invalid signature → error, verification exception → error. Added a comment at the block noting that Deactivated events are handled earlier and warning against re-adding deactivation-specific bypasses. No runtime behaviour change.

## [2.28.1] - 2026-08-06

### Changed
- Removed the dead `REQUIRED_UPDATE_ID_FIELDS` map from `constants/field.constants.ts` (issue #133). No imports or consumers referenced it anywhere in the repo — it gave a false impression that extra validation exists for update operations. The actual parent-ID enforcement mechanism (`parentIdField` in `constants/entities.ts`) already handles the same concern.

## [2.28.0] - 2026-08-06

### Changed
- Added 4 new Autotask entities to the standard node and the AI-tool/MCP surface (issue #129): `PurchaseApprovals` (update, get, getMany, count), `PurchaseOrders` (create, update, get, getMany, count), `PurchaseOrderItems` (create/update parent-scoped under a `PurchaseOrder`, get/getMany/count), `PurchaseOrderItemReceiving` (create parent-scoped under a `PurchaseOrderItem`, get/getMany/count). Operations reflect exactly what the Autotask REST API supports — no operations the API lacks were invented.
- Registered all 4 entities in `constants/entities.ts`, `resources/definitions.ts`, and `Autotask.node.ts`'s resource/execute dispatch (standard node), plus `resources/tool/execute.ts`'s `RESOURCE_EXECUTORS` map (AI-tool/MCP dispatch — initially missing in the first pass of this work, since the AI-tool resource dropdown is auto-derived from `constants/entities.ts` while the actual per-resource executor lookup is a separate hand-maintained map; caught and fixed during review before merge).

### Fixed
- Corrected `childOf` parent-entity references for `PurchaseOrderItems` (was `'PurchaseOrder'`, no such entity exists — corrected to `'PurchaseOrders'`) and `PurchaseOrderItemReceiving` (was `'PurchaseOrderItem'` — corrected to `'PurchaseOrderItems'`), which caused `create`/`update` on these parent-scoped entities to throw `Invalid parent entity type` on every call.
- Removed a `resourceKey` override on `PurchaseOrderItemReceiving` that didn't match the entity's real name shape, which broke the Fields resourceMapper's endpoint construction; the resource key now derives correctly to `purchaseOrderItemReceiving`, and the resource's directory/exported symbol names were renamed to match (`purchaseOrderItemReceiving/` instead of `purchaseOrderItemsReceiving/`).

## [2.27.4] - 2026-07-30

### Changed
- Dropped the `change-case` dependency (issue #127). It had exactly one call site — `sentenceCase()` in `getFieldLabel()` (`operations/base/field-processor.ts`) — but pulled in ~15 transitive sub-packages (`sentence-case`, `no-case`, `upper-case-first`, etc.) for that single string-casing call. Replaced with a local `toSentenceCase()` (`helpers/field-conversion/utils.ts`) that ports the same split/strip regex behaviour `change-case`'s `sentence-case`/`no-case`/`upper-case-first` used internally; verified byte-for-byte identical output against the removed package across 16 field-name cases (plus a QA differential run of 200k+ fuzzed/exhaustive inputs) including all-caps abbreviations (`URLName`, `APIVendorID`) and single-character input.
- Removed the dead direct `moment` dependency. Nothing in `dist` calls `require('moment')` — only `moment-timezone` (a separate package, used for `.tz()`/`.utc()` across 7 files) is actually imported. `moment` remains in the install tree as `moment-timezone`'s own transitive dependency; only the redundant direct pin was removed.
- Both changes shrink this package's own `dependencies` tree, reducing exposure to the npm partial-install-corruption pattern reported in #127 for shared-`node_modules` / queue-mode n8n deployments (more packages to resolve concurrently across workers = more surface for a race). `keyv` was already pinned to `^5.6.0`, so no change was needed there for this package's own contribution to the reported v4/v5 split.

## [2.27.3] - 2026-07-29

### Fixed
- AI Tools: `create`/`update` field descriptions and required-fields summaries no longer drop Autotask's per-field string `length` constraint (issue #125). The raw length is fetched by `mapField()` (`helpers/entity/api.ts`) into `IAutotaskField.length`, but `describeResource()`'s `FieldMeta` conversion (`helpers/aiHelper.ts`) never copied it over, and the `FieldMeta` interface didn't even declare the property — so an LLM calling `autotask_contact` with `title` over 50 chars had no signal until the live Autotask API rejected the write with a length-exceeded error. Added `length?: number` to `FieldMeta`, copied it from `originalField.length` in `describeResource()`'s field-mapping loop (same guarded pattern as the existing `isPickList`/`isReference` copies), and surfaced it in `buildRequiredFieldsSummary()` (`(string, max 50 chars)`) and `buildWriteParams()` (`max 50 chars` param description) in `ai-tools/description-builders.ts`, plus `buildFieldDescription()` in `ai-tools/schema-generator.ts` (`[max 50 chars]`). The schema-generator site is the one that matters most for the reported case: it writes the `.describe()` text on every create/update/createIfNotExists write property, whereas the required-fields summary only covers required fields (`Contact.title` is optional) and `buildWriteParams()` is only reachable if the agent explicitly calls `describeOperation`.

## [2.27.2] - 2026-07-29

### Fixed
- AI Tools: `count` no longer ignores `excludeTerminalStatuses` on `ticket`/`task`/`project` (issue #123). The terminal-status auto-exclusion filter in `tool-executor.ts` gated on `normalisedOperation === 'getMany'` only, so `count` shared the same filter pipeline but never got the `status notIn [terminalStatusIds]` filter appended — silently including Complete/Cancelled records and inflating `matchCount` relative to the equivalent `getMany` call, despite the tool's own description claiming "same filter params as getMany." Widened the gate to `['getMany', 'count', 'getPosted', 'getUnposted'].includes(normalisedOperation)`, matching the operation list already used identically elsewhere in the same file.
- AI Tools: `describeOperation('count', ...)` now returns filter/recency-window guidance (`getOperationNotes()` was missing a `count` case), since `count` shares the same filter surface as `getMany`/`getPosted`/`getUnposted`. Uses new count-specific notes rather than the full list-family set: `count` has no `returnAll`/`fields` params and returns no records, so the shared `returnAll` pagination note and the ascending-ID ordering warning (both record-return concerns) are excluded — only the `filtersJson` and recency/since/until guidance apply.
- AI Tools: `count`'s purpose text and `describeOperation` parameter table now document `excludeTerminalStatuses` (default true) for `ticket`/`task`/`project`. Since this same fix makes `count` actually apply that default, the tool's own docs were the only place left claiming otherwise — callers had no way to discover why a count came back lower than expected, or how to pass `excludeTerminalStatuses=false` to include historical records. `buildCountDescription()` now takes the same `terminalStatusLabel` hint `buildGetManyDescription()` already used.
- Regenerated `package-lock.json` version fields (were still `2.27.1`) to match the `package.json` bump.
- AI Tools: fixed a tool config where `count` is exposed without `getMany` (e.g. a `ticket` tool configured with only `count`) being unable to opt out of terminal-status exclusion. `schema-generator.ts` only added `excludeTerminalStatuses` to the Zod shape when `operations.includes('getMany')`, so on a `count`-only config the parameter never reached the schema — an explicit `excludeTerminalStatuses=false` was silently stripped before `tool-executor.ts` ever saw it, and closed/historical records could never be counted. Widened the schema gate to the same `['getMany', 'count', 'getPosted', 'getUnposted']` operation list used for the executor-side default.
- AI Tools: terminal-status exclusion now applies on the `filtersJson` path too. The exclusion filter was skipped whenever `params.filtersJson` was set, on the reasoning that "the filtersJson path is unmanaged — user controls filters entirely" — but recency was already AND-appended on top of `filtersJson` a few lines above with the opposite reasoning ("time window constraint"), so a caller using `filtersJson` with `excludeTerminalStatuses` left at its documented default still got Complete/Cancelled records and an inflated `matchCount`. Removed the `filtersJson` guard so the exclusion is appended consistently with recency; `excludeTerminalStatuses=false` remains the explicit opt-out.
- AI Tools: the `excludeTerminalStatuses` schema field newly exposed for count-only tool configs used `rz.coerce.boolean()`, which coerces via JS `Boolean(val)` — so the string `"false"` (as some MCP/Copilot-style clients serialize scalar params) became `true`, silently defeating the opt-out this same PR was meant to unblock. Switched to an explicit preprocess matching `toBool()`'s semantics in the executor: strings parsed case-insensitively (`"false"`/`"true"`), numbers via `val !== 0` (so Copilot Studio's numeric `0`/`1` booleans — previously accepted by `rz.coerce.boolean()` — still validate), before the `rz.boolean()` check.

## [2.27.1] - 2026-07-24

### Fixed
- AI Tools: `getMany`/`count` filters no longer reject a JSON numeric `filter_value`/`filter_value_2` (issue #121). The schema declared these as `rz.string()`, so an MCP/Copilot-Studio-style client emitting an unquoted number — e.g. `filter_value: 0` for `companyID noteq 0` — failed Zod validation with "Expected string, received number", forcing the model into a count-all / count-one / subtract workaround instead of one filtered call. Changed to `rz.coerce.string()`, matching the repo convention for any field compared against IDs (the string `"0"` already worked). Covers both the `func()` and `execute()` paths.
- AI Tools: `hasProvidedValue()` treated the number `0` (and negatives) as "not provided" via a `value > 0` branch. On the Agent-V3 `execute()` path — which passes raw `item.json` without Zod coercion — a numeric `0` filter value or an `id: 0` (the root Company record) was wrongly seen as absent, tripping "filter value required" / xor-group validation. Now any finite number counts as provided.

### Changed
- AI Tools: `getMany` description now shows the exclude-a-value pattern explicitly (`filter_op='noteq'`, e.g. `companyID noteq 0`, or `'notIn'` with a comma-separated list) and steers away from count-and-subtract — both operators were already fully functional but had no example, the likely reason the model in #121 reached for the workaround.
- AI Tools: `filtersJson` description now states it must be a JSON-*encoded string* (not a native array/object) with an inline example, so clients stop sending structured objects and getting an opaque type-mismatch.

## [2.27.0] - 2026-07-24

### Fixed
- `CompanyAlert` create/update/delete failed on both the standard node and AI Tools node because its entity metadata declared all operations as flat `'self'` paths (`/CompanyAlerts/`), but the Autotask REST API only accepts create/update/delete for this entity under the parent-scoped path (`/Companies/{companyID}/Alerts`) — the flat path only ever supported query/count (issue #119). `entities.ts` now marks `CompanyAlert` as `childOf: 'Company'` with `parentIdField: 'companyID'` and `CREATE`/`UPDATE`/`DELETE` set to `'parent'` (`QUERY`/`COUNT` stay `'self'`), mirroring the existing `CompanyNote` pattern. Both nodes share the same generic URL-building and dispatch code paths off this metadata, so the one-line fix covers both.

### Changed
- `companyAlert` is now exposed as an AI Tools resource (`autotask_companyAlert`). No AI-tools-specific code was needed — the tool resource list, schema generation, and parent-scoping are all derived from the same `entities.ts` metadata fixed above.

## [2.26.4] - 2026-07-22

### Fixed
- AI Tools: `create`/`update` no longer reject a valid picklist value when the LLM emits it as a numeric literal (issue #118). `validateParameters()` compared `field.allowedValues[].id` against the supplied value with a strict `.includes()`; allowed-ids are always strings (`String(value.value)` in `mapFieldOptions`), so an unquoted JSON number such as `companyType: 8` failed `["8"].includes(8)` and returned `INVALID_PICKLIST_VALUE` for a value the field's own picklist metadata calls valid. Both sides are now coerced with `String()` before comparison — picklist ids are identifiers, not typed values. Fixed at the shared validation site, so it covers every entity's create/update tool call, not just company.

## [2.26.3] - 2026-07-22

### Fixed
- AI Tools: schema descriptions now state cross-field filter constraints, resolving the incomplete-second-filter friction in #116 (the model would emit a partial second filter clause with an empty value, which the node correctly rejected as `INVALID_FILTER_CONSTRAINT`). Each filter field now states its pairing rule explicitly: provide `filter_field`/`filter_field_2` together with its value (operator optional, defaults to `eq`; value not needed for `exist`/`notExist`), or omit the clause. Also corrected the `since` description, which claimed it "overrides recency" while the runtime rejects the combination — now stated as mutually exclusive; and added the missing `filter_logic` rule (valid only when both filter pairs are present, rejected with one).
- AI Tools: stated previously-undocumented constraints on `globalNotesSearch` (at least one of `keyword`/`since`/`until` required), `transferOwnership` allowlists (`companyIdAllowlist` applies only when `includeCompanies=true`; `statusAllowlistByValue` takes precedence over `statusAllowlistByLabel`), and `rejectReason` (required when `rejectReasonPolicy='mandatory'`).

### Changed
- AI Tools: concision pass over all tool and field description text — tight-imperative phrasing, filler removed, every semantic token (field names, enum values, defaults, examples, bounds) preserved. Extracted the shared read-param descriptions into a single source imported by both the Zod schema and the `describeOperation` docs, so cross-field constraints are stated once and cannot drift between the two.

## [2.26.2] - 2026-07-17

### Fixed
- `autotaskAiTools` parent-scoped child `.update` (and `.delete`): updating a child entity whose REST path is nested under a parent (e.g. `contact`, `companyLocation` under `Companies/{companyID}/...`) by supplying only the record `id` — without the parent ID (`companyID`) — failed with `MISSING_REQUIRED_FIELDS` demanding the parent ID, even though the node already resolves it internally by fetching the existing record (issue #115). The standard node resolved it correctly; the AI Tools path did not. Root cause was an asymmetry in `getParameter()` (`operations/base/base-operation.ts`): its three-source parent-ID fallback (node params → mapped fields → **fetch existing record by `id` and read the parent ID off it**) ran only inside a `catch` block. On the standard node an absent parameter makes `getNodeParameter` throw, so the fallback fired; on the AI Tools path the synthetic `getNodeParameter` returns `undefined` instead of throwing, so `getParameterInsensitive` returned `undefined` without throwing, the `catch` never ran, and the fallback (including the record fetch that already had everything needed to resolve the parent ID) was unreachable — `buildOperationUrl` then threw the parent-ID error. `getParameter()` now treats an `undefined`/`null` result identically to a throw, so the fallback chain runs on both paths. Fixing it at this shared chokepoint covers every parent-scoped child (~44 entities with `operations.update === 'parent'`) and the delete and nested-parent-chain paths, not just Contact — so an AI agent can update/delete a parent-scoped child with only its `id`, no wasted parent-ID discovery round-trip. Defined-but-falsy values (`0`, `false`, `""`) are still returned unchanged; non-parent params still surface a validation error when genuinely absent. Regression test added covering both node paths.
- Package no longer causes npm 7+ to install a broken nested `n8n-workflow` copy under `~/.n8n/nodes/node_modules` (issue reported in PR #113, thanks @Gamedirection). The `n8n-workflow` peer dependency (`"*"`, required by `@n8n/eslint-plugin-community-nodes`) is now marked `optional: true` via `peerDependenciesMeta`, so npm resolves it to n8n core's already-loaded copy rather than auto-installing a separate nested one whose class identity diverges from the host's. No effect under pnpm.

## [2.26.1] - 2026-07-17

### Fixed
- `autotaskAiTools` generic list ops (`getMany`, `count`, `getPosted`, `getUnposted`): a tool call that scoped a query via a top-level read-field param (e.g. `companyID` on `companyLocation`) **and** redundantly restated that same field as an incomplete generic filter triple (`filter_field=companyID`, `filter_op=eq`, no `filter_value`) was rejected with `INVALID_FILTER_CONSTRAINT` — "requires 'filter_value' when 'filter_field' is provided" (issue #114). The top-level param is already turned into an `eq` filter by `promoteReadFieldsToFilters`, so the incomplete triple is a harmless duplicate (`buildFilterFromParams` silently drops value-less triples), yet the pre-flight validation still errored on it, tripping the LLM into asking the user how to proceed instead of self-correcting. The filter cross-validation now suppresses the "requires filter_value" error for any field already present as a value-bearing filter (covers both filter slots). Resource-agnostic — promotion runs for every generic list op on every resource, so any entity exposing a `<entity>ID`-style read field benefits. The coverage check is a pure `isFilterFieldCovered` helper (`ai-tools/tool-executor-helpers.ts`) with regression tests; value-less filters (`exist`/`notExist`, empty string) never count as coverage, so a genuinely incomplete filter still errors.

## [2.26.0] - 2026-07-08

### Changed
- `autotaskAiTools` runtime resolution (`ai-tools/runtime.ts`) is now anchored on **package identity** rather than a bare-module-path match, closing a residual correctness gap under pnpm strict isolation (n8n >=2.29.x) surfaced while reviewing the sibling `n8n-nodes-connectwise-cpq` package. The deferral fix from #108/#109 already prevented the total-package crash; this change prevents the AI tool being **silently rejected** on multi-community-node installs. Under pnpm the `require.cache` key is the flat virtual-store realpath, which does not encode *who* required a module — so the previous blind first-match scan for a bare `@langchain/core` / `zod` path could return **another installed community node's private bundled copy**, whose class identity fails n8n's `instanceof DynamicStructuredTool` / `instanceof ZodType` checks in `normalizeToolSchema`, causing the tool to be dropped with no clear error. The fallback now finds a cached module inside an **n8n-owned** anchor tree (a package a community node never bundles) and `createRequire()`s the dependency from that module's filename, walking n8n's real dependency graph to n8n's own copy — independent of cache ordering and store-path naming:
  - `DynamicStructuredTool`: anchor patterns `@n8n/n8n-nodes-langchain` (first — its `normalizeToolSchema` runs the `instanceof` check and it is always resident by the time `supplyData()` runs), then `@langchain/classic`.
  - `zod`: anchor patterns `@n8n/n8n-nodes-langchain` (first), then `n8n-workflow`, `n8n-core`. Deliberately **not** anchored off `@langchain/classic` — that reaches its nested zod copy, which fails n8n's top-level `instanceof ZodType`.
- The blind `require.cache` scans for bare `@langchain/core` and `zod` paths (`findCachedExports`) are removed. If the identity anchor cannot resolve, resolution now **fails clean** (the Proxy throws a clear, actionable diagnostic) rather than returning a first-match guess — guessing wrong is worse than failing because it fails `instanceof` silently.
- `require.main`-first resolution is retained and symmetric across both the zod and `DynamicStructuredTool` paths, with **no `__filename` fallback** (anchoring off this module's own filename would resolve this package's bundled copy, whose class identity fails the host's checks).
- Host-anchor resolution (`_anchorRequire`) is now memoised on **success only**; a negative result no longer latches permanently, so a fallback that can only succeed once n8n has finished loading its langchain-dependent nodes is not permanently disabled. (The DST/zod resolvers were already success-only.)
- `getLazyLogWrapper()` migrated to the same identity-anchored helper for consistency (`@n8n/ai-utilities` is n8n-owned and never bundled by a community node, so it was not a correctness risk — this is a consistency change only).

## [2.25.1] - 2026-07-08

### Fixed
- `autotaskAiTools`: the "Operations Names or IDs" field can no longer be switched to expression / "Let the model define this parameter" mode, which previously produced a persistent error (issue #105). That field configures *which* operations the tool exposes — it is not a runtime value. Its option list is populated by a `loadOptionsMethod` that depends on the selected `resource`, so in expression/model-defined mode the list can never resolve and n8n raised an error. The field now sets `noDataExpression: true` (mirroring the `resource` field), so the expression toggle is not offered. This does not reduce capability: the AI agent still selects the operation on every call via the tool schema's required `operation` argument — the configured set here is just the menu the agent chooses from. The field description was updated to explain this.
- "Thread Threshold Exceeded" (Itgenatr005) surfacing on `getFieldInfo`/`entityInformation` field-metadata fetches, especially right after an upgrade (the version bump invalidates the field-info cache, forcing a cold-cache burst of metadata calls). The per-endpoint thread semaphore keys each request by the entity extracted from its URL via `getEndpointFromUrl`, but that extractor's version-matching patterns used `\d+` for the API version segment — which cannot match Autotask's dotted `v1.0` (the character after the `1` is a `.`, not the required `/`). All four version patterns silently failed for every real Autotask URL, so extraction fell through to the last-path-segment pattern. For entityInformation URLs (`/v1.0/Tickets/entityInformation/fields`) that returned `fields` / `userdefinedfields` instead of the entity name, so field-info fetches were **not** scoped to their entity's thread bucket: the concurrent read+write × standard+UDF metadata fetches `describeResource` issues for a single entity split across two shared keys, each stayed under the limit, and all fired at Autotask's single per-object thread bucket → thread-limit rejection. The version patterns now accept dotted versions (`v[\d.]+`), so every URL — queries, single-record GETs, ThresholdInformation, and entityInformation field/UDF metadata — keys to the correct entity endpoint and field-info fetches share their entity's 3-slot budget. Regression test added covering all URL shapes.

## [2.25.0] - 2026-07-08

### Fixed
- `autotaskAiTools` sub-nodes no longer crash n8n's MCP Server Trigger with HTTP 500 under pnpm-isolated installs (n8n >=2.29.x). Under pnpm's strict dependency isolation, community nodes installed outside n8n's own workspace have no `node_modules` edge into `@n8n/n8n-nodes-langchain`'s isolated LangChain bundle, so both host-anchored resolution strategies in `runtime.ts` always failed and resolution threw synchronously inside `supplyData()` — since n8n's MCP Server Trigger calls `supplyData()` on every connected AI-tool sub-node in the same synchronous pass, this single throw took down all `autotaskAiTools` sub-nodes in the workflow. `runtime.ts` now falls back to scanning Node's process-global `require.cache` when the host's LangChain module tree is unreachable by directory-based resolution: n8n's own Agent/MCP Trigger machinery always loads `@langchain/core/tools` (and `zod`, and `@n8n/ai-utilities`) into the process before it ever calls `supplyData()` on a connected sub-node, so the exact instances n8n itself uses are already resident in the cache and can be recovered by cache key even from an isolated install location. This preserves `instanceof` class identity with the host (a locally-bundled copy could not) and adds no new runtime dependency — `@langchain/core` stays a type-only `devDependency`. Fixes #108.
- The zod fallback path is now identity-safe: when host-anchor resolution fails, `zod` is recovered from the same `require.cache` scan (validated to be zod by checking `ZodType`/`object`) rather than falling through to a differently-instanced copy, so `normalizeToolSchema`'s `instanceof ZodType` check keeps working. `getLazyLogWrapper()` no longer latches a permanent `null` result if invoked before the runtime is resolved.

## [2.24.0] - 2026-07-04

### Fixed
- The ThresholdInformation poll could exceed Autotask's 3-thread limit on the (tracking-id + ThresholdInformation) endpoint. Autotask scopes its concurrent-thread limit to 3 per (tracking identifier + object endpoint), so the poll shared the cap of 3 with Autotask's own concurrent count on that endpoint with zero headroom — multiple uncoordinated poll sources plus release/decrement skew could admit a 4th request, surfacing as "Thread Threshold Exceeded" on method getThresholdAndUsageInfo. The poll now uses a dedicated concurrency limit of 1, leaving 2 slots of headroom. This also closes a lease-eviction race where a request running the full 5-minute Autotask exec timeout could have its semaphore lease evicted mid-flight: the lease has been raised above that ceiling so a slot is only reclaimed after Autotask has already timed out and decremented its own thread count.

### Changed
- The in-memory concurrency fallback now honours per-call limits, so the poll's cap-1 holds even during a Redis degradation. The per-endpoint thread key is retained (Autotask's limit is per tracking-id + endpoint, so cross-object parallelism stays permitted) and entity requests keep the full 3-slot budget per endpoint.

## [2.23.2] - 2026-06-24

### Fixed
- ThresholdInformation polling now acquires a Redis concurrency slot, closing the unguarded-poller hole that tripped the 3-thread limit on getThresholdAndUsageInfo in queue mode. The guard sits at the fetchThresholdInformation chokepoint, covering both in-request polling and the apiThreshold resource fallback. The rate tracker now prefers the shared Redis usage snapshot before polling, reducing redundant poll volume.

## [2.23.1] - 2026-06-17

### Changed
- AI tools: `company.searchByDomain` always searches both company website fields and contact-email domains — the `searchContactEmails` toggle is removed from the AI tool schema. The model previously emitted `searchContactEmails=false` nondeterministically, silently disabling the only match path for companies with no website field and returning zero results; prompt steering alone did not prevent it. A public email-provider guard (gmail.com, outlook.com, etc.) skips the contact-email fallback for consumer domains to avoid over-matching. The manual (non-AI) node keeps the website-only toggle for human users.

### Fixed
- AI tools: parent-scoped list queries no longer return `INVALID_FILTER_CONSTRAINT` when a valid read field is passed as a top-level param. Calling a child resource's `getMany`/`count`/`getPosted`/`getUnposted` with a parent-scope field (e.g. `companyID` on `companyLocation`) now auto-promotes that field to an `eq` filter so the query is correctly scoped, rather than being rejected. Fields that are not valid read fields (genuine write-only leaks) still raise the leak error. Previously the field was treated as a leaked write field even though it is a queryable read field. Empty/blank read-field values are left in place (and flow to the leak check) rather than being silently dropped.
- AI tools: `company.searchByDomain` no-match responses now return a `NO_RESULTS_FOUND` error carrying the resolution directive, and successful matches report the actual company rows and count. The standard companies handler returns the search result as a single envelope object, so the AI dispatch path always saw exactly one "record" — every search (including genuine no-matches and the public-domain skip) reported `Found 1 company records — complete set, no further calls needed`, burying the `unresolvedSearch` directive inside the envelope. The dispatch case now unwraps the envelope: no-match (`source: 'none'` or empty results) surfaces the directive as the error `nextAction`, and a real match returns `envelope.results` with the correct `returnedCount`.

## [2.23.0] - 2026-06-12

### Changed
- Cross-worker coordination of Autotask's 3-concurrent thread limit via Redis (opt-in per credential), preventing Itgenatr005 hard rejections under multi-container/queue-mode deployments.
- ThresholdInformation polling deduplicated to once per ~90s cluster-wide via a shared Redis key; the same snapshot powers cluster-wide usage reporting on the API Usage operation.

### Fixed
- Retry handler now retries Autotask thread-limit rejections (Itgenatr005), which may arrive with a non-429 status, not just HTTP 429. Detection inspects all n8n/Autotask error-body shapes (`message`, `response.data.errors`, top-level `errors`, `error.errors`).
- Thread slot is acquired per HTTP attempt and after rate pacing, so a rate-limit wait never holds a concurrency slot.
- Redis client fails fast on an unreachable or misconfigured host (no infinite reconnect) and degrades to the in-memory guards, instead of hanging the worker.
- Poll/usage keys are scoped per credential `Username` (the thread-semaphore key stays per integration code, matching Autotask's thread-limit scope), so distinct API users on one integration code no longer share each other's ThresholdInformation snapshot or poll-lock.
- Custom-zone base URLs are normalised (trailing slashes stripped) before key hashing, so `.../zone` and `.../zone/` share one semaphore instead of each granting three slots.
- A full thread semaphore applies local backpressure (a retryable thread-limit error) instead of firing an unguarded request, and the retry budget bounds total wall-clock time (including slot-acquire waits), so a workflow cannot block materially past the 5-minute budget.
- Redis coordination keys are derived from hashed, opaque credential identity (Username and Secret excluded from key material); the Redis password is never hashed or written to logs.

## [2.22.3] - 2026-06-03

### Fixed

- **AI tools: picklist partial-filter now surfaces candidate IDs in error response** — When a picklist filter value was a partial/substring match (e.g. `chargeType='Ope'` matching `'Operational'`), the pre-dispatch blocker correctly returned `INVALID_FILTER_CONSTRAINT`, but the error body omitted the `pendingConfirmations` candidates collected during label resolution. The model received no candidate IDs and had to make an extra `listPicklistValues` call to find the correct label. The error response now includes `pendingConfirmations` (with candidate IDs) and an updated `nextAction` directing the model to pick the correct ID immediately.

## [2.22.2] - 2026-06-03

### Fixed

- **AI tools: unfiltered `getMany` on Agent V3 path sent `limit` as a filter field name** — When a read operation (`getMany`, `count`, `getPosted`, `getUnposted`) was invoked with no filter parameters via the Agent V3 `execute()` path, `requestData` contained only `{limit: N}`. The `fieldsToMap` override fell through to `value: requestData`, leaking `limit` into the filter body constructed by `convertFieldsToFilters`. The Autotask API received `{filter: [{field:"limit", op:"eq", value:5}]}`, found no field named `limit` on the entity, and returned `"Unable to find limit in the <Entity>"`. Fixed by returning `{value:{}}` for read ops when `requestData.filter` is absent, allowing the `{op:exist, field:id}` fallback in `finalizeResourceMapperFilters` to fire. Affects all entities; was most visible on `company` because `ticket`/`contact` callers almost always include at least one filter.

## [2.22.1] - 2026-06-03

### Fixed

- **AI tools: picklist filter guard now covers `in`/`notIn` array elements** — The `unresolvedPicklistFilters` pre-dispatch check only inspected scalar string values. A request such as `chargeType in ['Operational','material']` had its array value bypass the guard (`typeof array !== 'string'`), and the unresolved string element reached the API unchanged, causing the same `Conversion failed when converting varchar` error as scalar mismatches. The guard now iterates array elements for picklist fields when `filter_op` is `in`/`notIn`, blocking dispatch if any element is a non-numeric, unrecognised string.
- **AI tools: picklist filter partial-match values no longer bypass pre-dispatch guard** — When a picklist filter value (e.g. `chargeType='Op'`) partially matched an allowed label, `resolveFilterLabelsToIds` left the raw string in `filter.value` and recorded a `pendingConfirmation`. The `unresolvedPicklistFilters` guard previously excluded any filter with a pending confirmation, assuming a separate path would block dispatch — but no such path existed for picklist fields. Partial-match picklist strings now flow through the same `INVALID_FILTER_CONSTRAINT` blocker as no-match values, with available labels listed in the error response.

## [2.22.0] - 2026-06-01

### Fixed

- **AI tools: virtual label fields in `fields` param now silently corrected** — LLMs passing `resourceID_name` or `resourceID_label` in the `fields` param received a hard `INVALID_FIELDS` error. These fields are virtual (auto-appended by `outputMode=idsAndLabels`) and cannot be requested via `fields`. The AI tools path now strips `_label`/`_name` suffix fields and re-injects the canonical base field (e.g. `resourceID_name` → `resourceID`), matching the behaviour of the standard-node path. If the base field doesn't exist in the entity's schema, the column is dropped silently.
- **AI tools: partial `in`-filter resolution now shows resolved labels in error** — When `filter_field='resourceID', filter_op='in', filter_value='Neil,Andrew'` partially resolved (Neil→31131377, Andrew→multiple candidates), the `INVALID_FILTER_CONSTRAINT` error listed `pendingConfirmations` but didn't show what WAS resolved. New `resolvedElements` field in the error body lists already-resolved label→ID mappings. `nextAction` is now constructed dynamically: when both resolved and pending exist, it explicitly states the resolved IDs and instructs the model to pick from pending candidates and retry.
- **AI tools: `outputMode`, `fields`, `filter_value`, and `filtersJson` descriptions clarified** — `outputMode=idsAndLabels` now documents that it appends derived label fields (e.g. `resourceFullName`, `*_label`) automatically and that these must not be requested via `fields`. `fields` description now explicitly warns against `*_label`/`*_name` fields. `filter_value` description now explains `in`/`notIn` name resolution and the `resolvedElements`/`pendingConfirmations` response fields. `filtersJson` notes that label resolution does not apply and the `filter_value` path must be used for name-based `in`/`notIn`.
- **AI tools: `getMany` on timeEntry produced false `INVALID_FILTER_CONSTRAINT` error mentioning `resourceID`** — `getAvailableRoles` added `resourceID` to the unified Zod schema as `rz.coerce.string()` (required, no `.nullish()`). When the LLM called `getMany` without providing `resourceID`, Zod coerced the absent field via `String(undefined)` → the literal string `"undefined"`, which passed parse validation. `buildFieldValues` then included `resourceID: "undefined"` (non-empty string, not excluded), triggering the entity-field leak guard with a misleading `INVALID_FILTER_CONSTRAINT` error. Fixed by adding `.nullish()` to the `resourceID` schema entry for `getAvailableRoles`; the `getAvailableRoles` operation handler (`ai-tools/operation-handlers/resource-operations.ts`) already validates `resourceID` at runtime, making schema-level enforcement redundant.
- **AI tools: `getPosted`/`getUnposted` descriptions referenced `getMany` confusingly** — Both operation descriptions said "Supports the same optional filters as getMany", which led LLMs to infer `getMany` was a distinct, callable operation for time entries and call it directly. Replaced with explicit filter parameter documentation (including `offset`, `outputMode`, and the `filtersJson` mutual-exclusivity note) that does not reference `getMany`.
- **AI tools: `getPosted`/`getUnposted` `describeOperation` param table incomplete** — The static `READ_OP_PARAMS` table used by `describeOperation` for `getPosted` and `getUnposted` was missing `filter_field_2`, `filter_op_2`, `filter_value_2`, `filter_logic`, `filtersJson`, `outputMode`, and `offset` — all of which the Zod schema exposes and the executor handles for these operations. An LLM calling `describeOperation('getPosted')` would receive an incomplete parameter list inconsistent with actual capability. All seven params added.
- **AI tools: options-type boolean filter fields now coerced to 0/1** — Fields such as `isBilled`, `isBillableToCompany`, and `isAnnouncement` have Autotask type `"options"` (non-picklist, non-reference) and expect numeric `0`/`1`. When an LLM passed a JS boolean (`false`) or a string literal (`"false"`, `"true"`) as a `filter_value`, the value reached the API unchanged and caused either a silent wrong result (no records found) or a hard `API_ERROR: Conversion failed when converting varchar 'false' to data type int`. Fixed in `coerceFilterValueByFieldType`: `normalisedType === 'options'` now coerces `false` → `0`, `true` → `1`, `"false"` → `0`, `"true"` → `1`, `"0"` → `0`, `"1"` → `1`. Numeric values and unrecognised strings pass through unchanged for subsequent label resolution.
- **AI tools: invalid picklist filter values blocked before API dispatch** — When a picklist filter value (e.g. `chargeType="material"`) didn't match any allowed label and had no partial candidates, the warning was generated but the raw string was still sent to the API, causing `API_ERROR: Conversion failed when converting varchar 'material' to data type int`. A new post-resolution check in `resolveAndClassifyFilters` detects picklist fields whose `filter_value` remains a non-numeric string after resolution with no pending confirmations, and returns `INVALID_FILTER_CONSTRAINT` listing the attempted value and available labels (e.g. `chargeType='material' — available: Operational, Capitalized`).

## [2.21.0] - 2026-06-01

### Fixed

- **AI tools: company/account ID=0 recognised as valid ID** — `isLikelyId` rejected `0` (`v > 0`), so when a reference field held the root company record (id=0), label resolution treated it as a label name, failed to resolve, and added a spurious warning. Changed to `>= 0`. `toNumericId` helper in `getAvailableRoles` tightened from `Number.isFinite` to `Number.isInteger` (no change to the `> 0` threshold — ticket/queue/contract never have id=0). `resourceID` numeric guard in resource lookup kept at `> 0` (resources never have id=0). Affects all resources — `isLikelyId` is the single global ID-detection utility.
- **AI tools: entity ID schema accepts string IDs** — `id` field in the unified Zod schema was typed as `rz.number()`, causing a Zod parse error ("expected number, received string") when an LLM or Copilot Studio passed a numeric ID as a string (e.g. `"12345"` instead of `12345`). Changed to `rz.coerce.string()`, consistent with CLAUDE.md guidance for ID params. `entityId` was already coerced to string at line 340, so no executor behaviour changes. Affects all resources with `get`, `update`, `delete`, `approve`, `reject`, and `getFullDetail` operations. Also applied the same fix to `ticketID`, `queueID`, and `contractID` in the `getAvailableRoles` schema; the handler now converts these to numbers at read time via a `toNumericId` helper that validates `isFinite && > 0`, eliminating a silent `===` mismatch between string and number values.
- **AI tools: write-field leak error message improved** — When an LLM passed entity fields (e.g. `resourceID`) as top-level params to `getMany` alongside valid date filters, the error message said "remove them" but gave no concrete guidance on how to re-express the field as a filter. The "alongside filter" case now includes a concrete `filter_field_2` / `filtersJson` example using the actual leaked field name and value, matching the actionability of the "without filter" case. Terminology changed from "write-field params" to "entity fields" (more accurate — `buildFieldValues` includes any non-excluded param, not just write-only fields).
- **Supply chain: axios dev-dependency CVEs** — Four Dependabot security advisories detected in `axios` (transitive dev-only dependency via `@n8n/node-cli` → `@n8n/ai-utilities` → `@langchain/community` → `ibm-cloud-sdk-core`; axios is not present in the published package). Forced `axios>=1.16.1` via npm `overrides` and `pnpm.overrides` to address: MitM via Prototype Pollution in `config.proxy` (High), IPv4-mapped IPv6 `NO_PROXY` bypass (High, CVE-2025-62718 incomplete fix), DoS/Header Injection via merge-function Prototype Pollution (Moderate), and Proxy-Authorization Header Injection (Low). No end-user runtime impact; this is a development environment hygiene fix.
- **Rate limit: `Retry-After` cap bug** — `retryHandler.ts` was capping the `Retry-After` header at 60 s regardless of what the server specified. If Autotask responded with `Retry-After: 300`, the handler retried after 60 s and immediately hit 429 again. Now parses the server value (integer-seconds and HTTP-date formats) and applies it within the 5-minute total-wait budget; zero/negative values are floored to 1 s.
- **Rate limit: HTTP-date `Retry-After` format** — RFC 7231 allows `Retry-After` as either integer seconds or an HTTP-date string. Only the integer form was handled; HTTP-date fell back to 60 s silently. Both forms are now parsed; unparseable values still fall back to 60 s.
- **Rate limit: no structured error type for LLM** — HTTP 429 errors surfaced through the AI tools path as generic `API_ERROR` with no actionable guidance. LLMs would retry indefinitely. New `RATE_LIMITED` error type added with a stop instruction and optional `retryAfterSeconds` field in the flat response envelope.
- **Rate limit: AI tools node never initialized rate tracker** — `AutotaskAiTools.node.ts` never called `initializeRateTracker`, so the ThresholdInformation API sync was never wired up for AI tool executions. The tracker ran on pure local counting only. Both `supplyData()` and `execute()` now initialize the tracker.
- **Rate limit: stale `actualUsageCount` after window reset** — `resetCounterIfNeeded()` only reset the local request counter but not the API-synced `actualUsageCount`. Stale counts from the previous window continued to drive throttle decisions after the hourly boundary.
- **Rate limit: sync interval too long** — `syncIntervalMs` was 3,600,000 ms (1 hour). Reduced to 300,000 ms (5 minutes) for more accurate usage tracking.

### Changed

- **Per-credential rate tracker** — `RequestRateTracker` is now instantiated per credential key (derived from zone + Username + APIIntegrationcode) via a new `getTrackerForCredential(key)` factory. Multi-tenant n8n instances with multiple Autotask credentials no longer share rate limit state. `handleRateLimit(tracker?)` accepts an optional tracker parameter; the `rateTracker` default export is retained for backward compatibility.

## [2.20.2] - 2026-05-28

### Fixed
- **Security (GHSA-hh59-fgrr-93hf): HMAC bypass via unsigned Deactivated event**: `AutotaskTrigger.webhook()` processed `Action=Deactivated` payloads before HMAC verification and cleared `webhookData.secretKey`. An unauthenticated attacker could send a fake Deactivated event to permanently disable signature verification, then inject arbitrary forged webhook events. Fix: (1) the pre-HMAC deactivated handler no longer clears `secretKey` — only `webhookId` is cleared; (2) the no-secretKey fallback is now fail-closed, throwing a `NodeOperationError` instead of accepting unsigned requests; (3) `checkExists()` auto-migrates legacy webhooks — if `webhookId` is stored but `secretKey` is absent, a new HMAC secret is generated and PATCHed onto the Autotask webhook record automatically on next workflow load, with no user action required. If the PATCH fails, a warning is logged and the user must re-activate manually. CWE-287 / CVSS 8.2 (AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:H/A:L).
- **Security: force `langsmith >= 0.6.0`**: Added npm `overrides` and `pnpm.overrides` to resolve three Dependabot advisories (CVE-2026-45134 high — untrusted manifest deserialization; CVE-2026-41182 medium — streaming token bypass of output redaction; CVE-2026-40190 medium — prototype pollution via incomplete `__proto__` guard). Transitive chain: `@n8n/node-cli` → `@n8n/ai-utilities` → `@langchain/classic` → `langsmith@0.3.87`. Forced to 0.7.3 via override.
- **Security: force `tmp >= 0.2.6`**: Added npm `overrides` and `pnpm.overrides` to resolve CVE-2026-44705 (high — path traversal via unsanitised prefix/postfix). Transitive chain: `@n8n/node-cli` → `@n8n/ai-utilities` → `tmp-promise` → `tmp@0.2.5`. Forced to 0.2.7 via override.

## [2.20.1] - 2026-05-26

### Fixed
- **Security: force `uuid >= 11.1.1`**: Added npm `overrides` to resolve CVE-2026-41907 (missing buffer bounds check in uuid v3/v5/v6 when `buf` is provided). Transitive copy pulled in by `@langchain/classic` was pinned to `10.0.0`.

## [2.20.0] - 2026-05-23

### Changed
- **Per-user Autotask credential injection via X-Autotask-* MCP headers**: `AutotaskMcpTrigger` now supports two new authentication modes. `Inject Autotask Credentials` passes caller-supplied `X-Autotask-Username`, `X-Autotask-Secret`, `X-Autotask-IntegrationCode`, and `X-Autotask-Zone` request headers into tool calls so each MCP client executes as their own Autotask user. `Autotask Credentials (Per-User)` additionally enforces these headers at the webhook level, probes credentials before accepting requests, and hard-rejects misconfigurations. Per-user credentials are isolated via AsyncLocalStorage so concurrent callers never bleed across sessions.
- **`AutotaskAiTools` opt-in for credential injection**: New `Accept Injected Credentials` toggle on `AutotaskAiTools` nodes. When enabled, per-user headers replace the workflow-owner credential for that tool's API calls. When disabled, the node always uses the configured workflow credential.
- **Credential probe cache**: Validated credentials are cached for 60 s (positive) / 5 s (negative) to avoid re-probing on every tool call. Network errors (ECONNREFUSED, timeout) are not cached — the cache fails open on infrastructure faults.
- **SSE transport security hardening**: SSE POST (`/messages`) short-circuits before tool loading for performance; enforces header-level auth and `acceptInjectedCredentials` opt-in check before routing to the session transport. `getParentNodes` failures in `autotaskCredentials` mode fail closed (503) rather than silently proceeding.
- **Credential scrubbing in error logs**: `createOverrideScrubber` applied to all error logging paths in `request.ts`, `rateLimit.ts`, and `initRateTracker.ts` so Username/Secret/IntegrationCode values are never exposed in n8n server logs.
- **New unit test suite**: 30 unit tests covering `credential-store` (ALS singletons, probe cache TTLs, invalidation logic) and `credential-proxy` (header validation, SSRF allowlist, proxy merging).

## [2.19.6] - 2026-05-22

### Fixed
- **Update `describeOperation` output surfaces create-required fields**: `buildUpdateDescription()` now accepts `writeFields` and appends a compact "Fields required on create (PATCH preserves existing value if omitted)" note when required fields exist. LLMs calling `describeOperation` with `targetOperation='update'` see the relevant field names upfront, eliminating the need for a `describeFields` round-trip to discover parent anchor fields like `companyID`.
- **Write-field leak detection fires even when filters are present**: The pre-flight check for top-level write-field params on `getMany`/`count`/`getPosted`/`getUnposted` previously required no filters to be present. Write-field params are always wrong on read ops regardless of filter state. Widened the check to fire unconditionally; message branches: "remove top-level X" when filters exist vs "use filter_field=X" when no filter was provided.
- **"Invalid parent ID type for Company" errors now name the field**: `formatApiError` has a new pattern that matches the internal `base-operation.ts` "Invalid parent ID type for \<Entity\>" message, cross-references the resource's `parentIdField` via `getEntityMetadata()`, and returns a `MISSING_REQUIRED_FIELDS` error naming the exact field (e.g. `companyID`) rather than falling through to the generic `API_ERROR` with no actionable context.

## [2.19.5] - 2026-05-21

### Fixed
- **Generic list ops misinterpret top-level write fields as query body**: When an AI tool call invoked `getMany`/`getPosted`/`getUnposted`/`count` with no `filter_field`/`filtersJson` but with a top-level write-field param (e.g. `companyID` on `companyLocation.getMany`), the executor sent `fieldValues` as the query body instead of `{ filter: [...] }`. Autotask then tried to interpret reserved keys like `limit` as entity fields, yielding obscure errors such as `"Unable to find limit in the CompanyLocation Entity."` The fix is two-layered: (1) a pre-flight `INVALID_FILTER_CONSTRAINT` error scoped to the four generic list ops that detects write-field leak and tells the model to use `filter_field='X', filter_op='eq', filter_value='...'` instead; (2) defense-in-depth in `tool-executor.ts requestData` so read ops (`getMany`/`getPosted`/`getUnposted`/`count`) never fall through to `fieldValues` as the request body. Convenience list ops (`getByCompanyAndStatus`, `getByAge`, `searchByKeyword`, `getUnassigned`, `getBySLAStatus`) are explicitly excluded from the leak check — they take operation-specific params at top level by design and are handled by dedicated dispatchers.
- **`excludeTerminalStatuses` control flag leaked into request bodies**: `excludeTerminalStatuses` is a getMany control flag that toggles terminal-status exclusion for `ticket`/`task`/`project`. It is not an entity field. It was missing from the `buildFieldValues` exclusion set, so when an LLM passed `excludeTerminalStatuses=false` the value landed in `fieldValues` and would have leaked into the request body via the bug above. Added to the exclusion set in `tool-executor-helpers.ts`.

## [2.19.4] - 2026-05-21

### Fixed
- **`searchByDomain` fallback fails with "Unable to find companyName in the Contact Entity"**: When the company-website lookup returned no matches and `searchContactEmails=true` triggered the contact-email fallback, the Contact query passed `companyName` in `IncludeFields`. Contact entity has no `companyName` field (only `companyID`), so the API rejected the query and the entire `searchByDomain` operation errored. Removed the unused `companyName` entry from the Contact `IncludeFields` list in `helpers/company-domain-search.ts:483`. The canonical `companyName` is still resolved correctly via the subsequent Company lookup (lines 521-534) using the matched `companyID` values.

## [2.19.3] - 2026-05-21

### Fixed
- **AI tools — `update` operations rejected with "Required field 'X' is missing"**: `validateParameters()` in `helpers/aiHelper.ts` was enforcing create-required fields on every operation regardless of mode. Update is PATCH-style (per `describeOperation`), so omitted required fields must keep their existing value. Required-field enforcement now correctly gates on `mode === 'create'`. Affected every entity with required fields (Company, Contact, Ticket, etc.) when called via the AI tool path.
- **AI tools — spurious "Unknown field 'id' provided" warning on update**: `id` is injected by `validateToolRequestData` as the entity identifier but is not in the writable fields list. The unknown-field warning now skips `id` when `mode === 'update'`.
- **AI tools — dependency-validation false positives on update**: `validateParameters()` was enforcing field-dependency rules on every operation. For PATCH-style update the dependency is satisfied by the existing record, so a partial update that touches a dependent field without re-supplying its dependency is valid. Dependency enforcement now gates on `mode === 'create'`.

### Changed
- **AI tools — Tool Contract block: EFFICIENCY line added**: The fixed contract header now surfaces two architectural facts LLMs frequently miss: `operation='count'` exists for totals-only questions, and pairing `getMany` with a sparse `fields` list + `returnAll=true` lifts the 500-record payload cap (needed for grouped/top-N analysis with client-side aggregation). Kept short and principled — no exhaustive operator-by-operator prescriptions.
- **AI tools — `count` description**: Trimmed to make clear it returns the total only and accepts the same filter params as getMany.

## [2.19.2] - 2026-05-21

### Added
- **AI tools — conditional uncapped `returnAll`**: When the `fields` param is specified (sparse fieldset), `returnAll=true` now returns all matching records without a payload cap. Without `fields`, the cap remains at `MAX_RESPONSE_RECORDS` (500). Pair `returnAll=true` with a narrow `fields` list for efficient bulk ID/lookup patterns. A warning is included in the response when more than `MAX_RESPONSE_RECORDS` records are returned in sparse mode.

### Changed
- **AI tools — payload cap raised 100 → 500**: `MAX_RESPONSE_RECORDS` increased from 100 to 500. `returnAll=true` (without sparse fields) and large `limit` queries now return up to 500 records in a single response instead of being silently truncated at 100.
- **AI tools — `filtersJson` description**: Documents nested AND/OR group syntax and the `in`/`notIn` operators with their JSON-array value shape (max 500 values per Autotask API OR-condition limit). Agents can now construct complex nested filters in a single call. Concrete field-name examples were intentionally omitted to avoid encouraging hallucinated field names — `describeFields` should be consulted for valid field names on each resource.
- **AI tools — `fields` description**: Documents the `fields` param as a sparse fieldset selector (maps to Autotask's `IncludeFields`), efficiency benefits, automatic `id` inclusion, and the conditional cap-lift behaviour when paired with `returnAll=true`.
- **AI tools — `returnAll` description**: States the conditional `MAX_RESPONSE_RECORDS` cap (without `fields`) versus uncapped behaviour (with `fields`).
- **AI tools — `description-builders.ts`**: Updated two stale "100 records" cap strings visible to the LLM; both now reference `MAX_RESPONSE_RECORDS` dynamically.

## [2.19.1] - 2026-05-21

### Added
- **AI tools — `userDefinedFields` parameter for UDF write access:** Resources with write operations that have UDF fields whose names contain characters outside `[a-zA-Z0-9_.-]` (spaces, parentheses, etc.) now expose a `userDefinedFields` schema parameter. Pass a JSON object string where keys are the exact UDF field names (as returned by `describeFields mode=write`) and values are the field values. Example: `{"Customer Size": "Enterprise", "Region": "APAC"}`. The executor parses the JSON and converts it to the `[{name, value}]` array format that the Autotask REST API expects. UDF picklist fields require the numeric picklist value ID (label auto-resolution is not applied to UDF values).

### Fixed
- **AI tools — UDF field names with invalid characters no longer break MCP schema serialisation:** `buildUnifiedSchema` now validates every write field ID against Anthropic's property-key pattern (`^[a-zA-Z0-9_.-]{1,64}$`) before adding it to the Zod schema object. Fields with admin-defined names containing spaces, parentheses, or other disallowed characters (common in Autotask UDFs) are silently skipped instead of causing the Anthropic API to return `400 tools.N.custom.input_schema.properties: Property keys should match pattern…` (which made Claude Code unusable while the MCP server was connected). The same guard is applied to the `filter_field` enum and `recency_field` enum.

## [2.19.0] - 2026-05-16

### Added
- `countAdvanced` operation: count entities matching raw JSON filter criteria using the same filter format as Get Many (Advanced). Available on all resources that support Get Many (Advanced).

## [2.18.0] - 2026-05-14

### Changed
- **AI tools — lean unified tool description (target ≤800 chars, hard limit 1300):** `buildUnifiedDescriptionTemplate` no longer inlines per-operation summaries into the tool description. Per-op detail (required fields, params, semantics) is reached on demand via `operation='describeOperation'`. Removes ~60-70% of the description size while preserving signal — Tool Contract block, write-safety header, entity AI description/identity hint, operations enum list, helper-op summary line, and impersonation note remain in the inline description. `buildToolContractBlock()` trimmed from ~600 chars to ~270. `DESCRIPTION_HARD_LIMIT` lowered from 2400 → 1300; `truncateDescription` default `limit` from 2000 → 1300. Empirical floor across 114 resources is ~850 chars (structural overhead from contract block + helper-ops summary + write-safety header + ops list); max 1203 (timeEntry). 800-char target retained as aspirational; 1300 hard limit chosen as actual-floor + 100 buffer.
- **AI tools — outer catch distinguishes `INTERNAL_ERROR` from `API_ERROR`:** `executeAiTool`'s outer catch now returns `ERROR_TYPES.INTERNAL_ERROR` with a "Do not retry" nextAction when the thrown exception is a `TypeError`, `ReferenceError`, or `RangeError` (programming bugs in the tool code itself). All other exceptions continue to flow through `formatApiError` as `API_ERROR`. Stops pointless LLM retry loops on bugs that present as API failures. `INTERNAL_ERROR` is non-actionable (no `REQUIRED NEXT STEP:` prefix added by `wrapError`). The LLM-facing `summary` is sanitised to `"Internal tool error: ${ErrorClassName}"` to avoid leaking file paths or internal identifiers from raw error messages; the full `error.message` and `error.stack` are retained in the JSONL trace channel (`traceError` payload) for operator debugging.

### Fixed
- **AI tools — 7 `.optional()` calls replaced with `.nullish()`:** `searchNotes` op (`keyword`/`since`/`until`/`limit` in `globalNotesSearch`) and `getAvailableRoles` op (`ticketID`/`queueID`/`contractID` in `resource`) now accept `null` from LLMs that emit `null` for unused optional fields (non-frontier models — Qwen, smaller models). Prevents silent Zod parse failures on MCP Trigger and Agent V3 execute() paths. All other AI tool fields already used `.nullish()` — this brings the last seven holdouts in line.
- **AI tools — `+1 probe` truncation accuracy on ticket/task/project convenience operations:** `getByCompanyAndStatus`, `getUnassigned`, `getBySLAStatus`, and `getByAge` previously derived `hasMore` structurally as `items.length >= queryLimit`, which is a false-positive when the upstream had exactly `queryLimit` matches and no more — the LLM saw `hasMore:true`, retried with a larger limit, and got the same set (wasted call). Now requests `MaxRecords = queryLimit + 1` and emits `hasMore:true` only when the probe actually returned more than `queryLimit`. Results are sliced back to `queryLimit` before serialisation. When `queryLimit` equals the Autotask server cap (`MAX_QUERY_LIMIT=500`) the probe is skipped to stay within the cap, falling back to the structural derivation (the standard `getMany` path's count-injection already corrects false positives via authoritative totals, and the wide-fetch-then-merge `getByResource` path owns its own truncation via dedup — both intentionally left alone per `+1 probe` skip rules).

## [2.17.0] - 2026-05-12

### Security
- **CVE-2026-41907 (uuid <13.0.1) — dev-tree advisory pinned out via overrides:** `uuid@13.0.0` was pulled in transitively by `@langchain/classic` → `@langchain/langgraph-sdk` (devDependency only). Source code does not import or invoke `uuid` anywhere, and `uuid` is not a runtime dependency of the published package, so installed node consumers are unaffected. Added `pnpm.overrides` and npm `overrides` entries pinning vulnerable ranges to `>=13.0.1` so contributor/CI install trees no longer flag the advisory.

## [2.16.1] - 2026-05-07

### Fixed
- **Webhook deactivation — static data now fully cleared on both deactivation paths:** Both the `Deactivated` event (main webhook URL) and the deactivation URL callback (`setupWebhook`) now clear both `webhookId` and `secretKey` from static data. Previously `secretKey` was only cleared via `setupWebhook` but not on the `Deactivated` event path, leaving stale signing material in static data until the next activation cycle.
- **Webhook deactivation URL handler — unconditional clear replaces unreliable ID match:** `setupWebhook` previously tried to match the incoming payload's `webhookId` field before clearing static data. Autotask's deactivation URL payload format is undocumented, making the match unreliable. Now clears unconditionally when the deactivation URL is called, since the main webhook handler is already the primary deactivation path and recovery via `checkExists`/`create` is automatic.
- **Webhook output — `webhookId` now populated from static data:** Outgoing webhook event payloads previously always contained `webhookId: 0`. Now populated from stored static data so downstream workflows can identify which registered webhook fired.

## [2.16.0] - 2026-05-06

### Changed
- **Dependency updates:** `moment-timezone` 0.5.47 → 0.5.48, `prettier` 3.5.2 → 3.8.3, `typescript` 5.7.3 → 5.9.3, `@n8n/node-cli` 0.23.0 → 0.29.0.

## [2.15.3] - 2026-05-05

### Fixed
- **`createIfNotExists` — entity ID field name now consistent across all outcomes:** `skipped` and `updated` outcomes previously returned `existingId`. All outcomes (`created`, `updated`, `skipped`) now return `id`, matching regular `create`/`update` operation responses. Affects both the standard node path (`compound-response-formatter.ts`) and the AI tools path (`buildCompoundResponse`).

## [2.15.1] - 2026-05-05

### Changed
- **`createIfNotExists` — standard node path now matches AI tools response shape (all 14 entities):** Standard node path previously returned raw helper result (`chargeName`, `chargeId`, etc. as flat fields). Now returns the same structured shape as the AI tools path: `record{}` containing all supplied entity fields + entity `id`, `dedupFields`, `updateFields` (when non-empty), `matchedDedupFields`, `fieldsUpdated`, `fieldsCompared`, `context` (parent scope), `warnings`. Implemented via shared `helpers/compound-response-formatter.ts` — no per-helper duplication.

## [2.15.0] - 2026-05-05

### Changed
- **`createIfNotExists` — `record{}` now included in `created` and `updated` responses (all entities):** All 14 compound `createIfNotExists` handlers now return a `record{}` containing every entity field supplied by the caller, plus the entity `id`. Previously only a subset of hardcoded fields was surfaced (e.g. `chargeName`, `datePurchased` for charges; only `contractId`/`companyID` for contract). Fix is in the single dispatch point (`compound-operations.ts` → `handleCreateIfNotExists`); no per-helper changes required. `skipped` outcome is unchanged (no entity was written).
- **`createIfNotExists` — `dedupFields` and `updateFields` now included in response:** All `createIfNotExists` responses include `dedupFields` (always) and `updateFields` (when supplied by caller) alongside `record{}`, `matchedDedupFields`, and `fieldsUpdated`. Callers can see which fields drove duplicate detection and which were checked for update drift.

## [2.14.2] - 2026-05-04

### Fixed
- **`createIfNotExists` — parent not found returned as silent success (all entities):** All compound `createIfNotExists` helpers (`contractCharge`, `ticketCharge`, `projectCharge`, `configurationItems`, `contract`, `contractService`, `opportunity`, `holiday`, `ticketAdditionalConfigurationItem`, `ticketAdditionalContact`) now throw `ParentNotFoundError` when the parent entity is not found, instead of returning a `xxx_not_found` success-shaped object. Standard node path: workflow node fails with a descriptive error (or `continueOnFail` captures `{ error: "..." }`). AI tools path: `compound-operations.ts` catches `ParentNotFoundError` and returns `ENTITY_NOT_FOUND` error envelope. `notFoundOutcome` field removed from `CompoundRegistryEntry`; `COMPOUND_PARENT_NOT_FOUND_OUTCOMES` set removed.

## [2.14.1] - 2026-05-04

### Fixed
- **`createIfNotExists` — contract/ticket/project charge parent lookup always returns not-found:** `findParentEntity` passed the parent ID as a string to the Autotask `id` field filter (a Long). Autotask returns 0 results for string values against Long fields, so the parent was never found and the charge was never created. Fix: `lookupValue` / `parentLookupValue` now typed `string | number`; callers pass numeric IDs as numbers (`Number(id)`) and string identifiers (e.g. `ticketNumber`) as strings. Affected: `contractCharge`, `ticketCharge`, `projectCharge` `createIfNotExists`.
- **`createIfNotExists` — parent not found silently returned as success envelope:** When parent entity (contract/ticket/project) was not found, `createChargeIfNotExists` returned `{ outcome: 'contract_not_found', ... }` as a success-shaped object. Now throws an error so the workflow node fails (or `continueOnFail` captures it as `{ error: "..." }`). `parent_not_found` outcome and `contract_not_found`/`ticket_not_found`/`project_not_found` outcome variants removed.

## [2.14.0] - 2026-05-04

### Changed
- Architecture: all compound `createIfNotExists` POST/PATCH calls now route through a shared wire layer (`helpers/entity-writer.ts` — `performCreate`/`performPatch`) that uses the same `buildRequestBody` body-builder as `CreateOperation`/`UpdateOperation`. Eliminates body-building drift between compound and regular paths.
- `buildRequestBody` (`helpers/http/body-builder.ts`) no longer requires a `FieldProcessor` — accepts `IExecuteFunctions` context directly. `getFields` failures now warn and continue rather than throwing (matches prior `buildApiCreateBody` behavior).
- `applyDuplicateUpdate` is now a thin wrapper over `performPatch` — UDF splitting and endpoint construction unified.

### Fixed
- `withInactiveRefRetry` now active on all compound creates and updates (previously only on `CreateOperation`/`UpdateOperation` — compound helpers hard-failed on inactive reference entities).
- Debug `console.log` statements removed from `buildRequestBody` (log noise + PII risk on request bodies).

## [2.13.4] - 2026-05-04

### Fixed
- **`createIfNotExists` — UDF values omitted on create:** Compound helpers bypass `CreateOperation.execute()` and call `autotaskApiRequest` directly, so `buildRequestBody()`'s UDF→`userDefinedFields` conversion never ran. Records were created without any UDF values supplied by the caller. Fix: `handleCreateIfNotExists` now splits UDF flat fields into `userDefinedFields:[{name,value}]` immediately after `convertDatesToUTC`, before passing `createFields` to any compound helper — mirrors `applyDuplicateUpdate`'s UDF handling on the update path. Applies to all entities with `hasUserDefinedFields: true` (Contract, ConfigurationItem, TimeEntry, Opportunity, ExpenseItem). Non-UDF entities skip the fetch.

## [2.13.3] - 2026-05-04

### Fixed
- **`contractCharge.createIfNotExists` / `contractService.createIfNotExists` — hardcoded `externalServiceIdentifier` lookup removed:** Both creators were resolving the parent contract by querying `externalServiceIdentifier` (a user-defined field on Contract) when a non-numeric value was passed, which is incorrect — UDFs must not be hardcoded in node logic. Both now require a numeric `contractID` directly. `contractCharge` result field renamed `externalServiceIdentifier` → `contractID`.
- **UI reference field slowdown — Company/Contact/Contract/Project causing full-table fetches:** Commit `366f305` added large customer-data entities to `REFERENCE_ENABLED_ENTITIES`, which caused `loadReferenceValues` to fetch all active records for those entities every time a reference field dropdown rendered in the n8n UI (e.g. configuring a Ticket node would fetch all Companies). Fix: introduce `UI_REFERENCE_ENABLED_ENTITIES` (bounded entities only: BillingCode, CompanyLocation, Country, Queue, Role, Resource, ServiceLevelAgreement). `isEnabledReferenceType` now uses this subset, preventing Company/Contact/Contract/Project from being rendered as UI dropdowns. `loadReferenceValues` uses a context-aware allowlist: UI path restricts to bounded entities; execution path retains full entity set so `addReferenceLabels` output continues to include Company/Contact/Contract/Project resolved labels. `enrichWithReferenceLabels` is unchanged.

## [2.13.2] - 2026-05-04

### Fixed
- **`createIfNotExists` update path — 405 on PATCH `/{id}`:** `applyDuplicateUpdate` was constructing the PATCH URL as `/{entity}/{id}` for root entities (e.g. `PATCH /Contracts/30131266/`). Autotask REST API only allows GET on that endpoint; PATCH must go to the collection endpoint (`/Contracts`) with `id` in the body — matching the pattern used by the standard `UpdateOperation`. Fixed both the metadata-known path and the unknown-entity fallback.
- **`createIfNotExists` update output — from/to field changes:** `fieldsUpdated` in update responses previously contained only a flat list of changed field names (`string[]`). Now contains a `Record<string, { from: unknown; to: unknown }>` map showing the before and after value for each changed field. Applied uniformly across all `createIfNotExists` helpers.

## [2.13.1] - 2026-05-04

### Planned
- **`createIfNotExists` — remaining UDF-supported entities:** `company`, `companySiteConfiguration`, `contact`, `product`, `project`, `salesOrder`, `serviceBundle`, `service`, `subscription`, `task`, and `ticket` all support UDFs per Autotask docs but have no `createIfNotExists` operation implemented yet. When added, they will automatically inherit UDF dedup support via `entity-dedup.ts`.

## [2.13.0] - 2026-05-03

### Changed
- **`createIfNotExists` — UDF dedup field support + centralised dedup logic:** All `createIfNotExists` operations (`contract`, `configurationItem`, `opportunity`, `expenseItem`, `timeEntry`, `contractService`, `contractCharge`, `ticketCharge`, `projectCharge`) now correctly handle user-defined fields in `dedupFields`. Previously, UDF field names were sent as standard API filter fields, causing Autotask to return a 500 error ("Unable to find \<field\> in the Entity"). Fix: new `helpers/entity-dedup.ts` centralises duplicate detection — calls `getFields()` at runtime to classify each dedup field as standard or UDF, pushes the first dedup field server-side (standard fields use normal filter shape; UDF fields use `{ field, udf: true, op, value }`, respecting Autotask's one-UDF-per-query limit), and compares all dedup fields client-side. UDF values are read from `record.userDefinedFields[]` via new `getEntityFieldValue()` in `dedup-utils.ts`. All per-creator inline dedup loops replaced with calls to `findDuplicate()`. `computeFieldDiffs` in `update-fields-on-duplicate.ts` fixed to read UDF values via `getEntityFieldValue()` when comparing for update-on-duplicate; `applyDuplicateUpdate` fixed to send UDF patch fields in `userDefinedFields: [{name, value}]` format rather than flat root (Autotask requirement).

## [2.12.6] - 2026-04-29

### Fixed
- `getValues(activeOnly=true)` no longer sends `isActive` filter to entities that do not have that field (Contract, Project, Queue, ServiceLevelAgreement). Field support is now checked at runtime via `getFields()` with a module-level memo, eliminating the 500 API error seen when building reference dropdowns or resolving labels for those entities.
- `getValuesByIds()` now batches large ID sets at `QUERY_LIMITS.MAX_OR_CONDITIONS` (500) and runs batches sequentially, fixing the "Queries are limited to 500 or fewer 'OR' conditions" error that occurred when enriching result sets with 500+ unique reference IDs of the same entity type. All callers are protected automatically.

## [2.12.5] — 2026-04-29

### Fixed
- **AI tools — Copilot Studio MCP enumeration failure on Contact (and all resources with write fields):** `rz.union([rz.number(), rz.string()])` and `rz.union([rz.boolean(), rz.number()])` in `schema-generator.ts` produce `anyOf: [{type: ["number","string"]}, {type: "null"}]` in JSON Schema — the **type array inside anyOf** pattern is what Copilot Studio's .NET parser cannot handle, causing the entire `tools/list` MCP response to fail. Root cause: v2.12.4 re-introduced this pattern for write fields and boolean params. Fix: replaced all 46 `.union()` calls with `rz.coerce.string()` (for picklist/reference/ID fields) and `rz.coerce.boolean()` (for boolean params). Both produce `{type: ["T", "null"]}` — no `anyOf` — while still accepting Copilot Studio's coerced integers at runtime (`42 → "42"` via coerce.string(), `1 → true` / `0 → false` via coerce.boolean()). `isLikelyId()` correctly identifies coerced string IDs; `toBool()` correctly handles coerced booleans. Affects `schema-generator.ts` only.

## [2.12.4] — 2026-04-29

### Fixed
- **AI tools — Copilot Studio integer coercion on picklist/reference fields:** Dynamic write-field loops in `schema-generator.ts` changed from `rz.string()` to `rz.union([rz.number(), rz.string()])`. Copilot Studio coerces numeric-looking values to integers before MCP schema validation; the string-only schema previously rejected these, requiring retries with label strings. Numeric IDs now pass through `isLikelyId()` without triggering label resolution; string labels continue to auto-resolve. Both create/update and createIfNotExists loops updated. `impersonationResourceId` (5 sites) updated the same way.
- **AI tools — Copilot Studio boolean coercion (`true` → `1`):** Boolean input params widened from `rz.boolean()` to `rz.union([rz.boolean(), rz.number()])` across ~25 fields including `returnAll`, `excludeTerminalStatuses`, `includeNotes`, `includeTimeEntries`, `includeHistories`, `errorOnDuplicate`, and others. Added `toBool()` helper in `tool-executor.ts` for handler-side coercion. Fixed missed `=== true` checks in `ticket-specialty.ts` (`includeNotes`, `includeTimeEntries`, `includeHistories`) and `compound-operations.ts` (`errorOnDuplicate`). Fixed `proceedWithoutImpersonationIfDenied` and `searchContactEmails` `!== false` guards to also exclude integer `0`.
- **AI tools — `searchByKeyword` tool error with `includeTimeEntries=true`:** Caused by `=== true` strict check failing when Copilot coerces boolean to integer `1`. Fixed by `Boolean()` coercion in handler. Stage 3 (TimeEntries search) now activates correctly.
- **AI tools — `timeEntry` roleID guidance:** `RESOURCE_EXTRA_HINTS.timeEntry` rewritten to lead with explicit "NEVER guess roleID" directive, state auto-default behaviour (omit for standard logging), and direct LLM to call `getAvailableRoles` first when a non-default role is needed.
- **AI tools — reference resolution hint on no-match:** Added `REFERENCE_RESOLUTION_HINTS` map in `label-resolution.ts`. When Role or Queue label resolution returns no match, warning now includes an actionable directive pointing to the correct lookup operation (`getAvailableRoles` / `listPicklistValues`).

## [2.12.3] — 2026-04-28

### Added
- **AI tools — `globalNotesSearch.searchNotes` operation:** New virtual resource (AI tools node only). Fans out 7 parallel queries to all Autotask note entity types simultaneously (TicketNote, CompanyNote, ProjectNote, TaskNote, ContractNote, ConfigurationItemNote, ProductNote). Parameters: `keyword` (contains match on title+body), `since`/`until` (ISO 8601 bounds on `createDateTime`), `limit` (1–25 per entity type, default 10). Returns flat `records[]` with `entityType` discriminator, `groupCounts` per entity, and `truncatedEntities[]` when results hit the per-type cap. All parent FK fields auto-enriched (ticketNumber, companyName, projectNumber, etc.). At least one of keyword/since/until required.

### Changed
- **AI tools — `tool-executor.ts` modularised:** Reduced from 3,621 lines to ~1,623 lines. Handlers extracted to `operation-handlers/ticket-convenience.ts` (6 handlers), `ticket-specialty.ts` (3 handlers), `resource-operations.ts` (1 handler), `compound-operations.ts` (createIfNotExists). `ExecutorState` interface introduced in `executor-state.ts` for type-safe handler dispatch via `SPECIAL_HANDLERS` lookup table. Zero behaviour change to existing operations.

### Changed
- **AI tools — `timeEntry.createIfNotExists` auto-injects `roleID`:** When `roleID` is not supplied but `resourceID` is, the executor fetches the resource's `defaultServiceDeskRoleID` and injects it automatically. Eliminates 8+ wasted API calls caused by role name guessing. Injection is recorded in `resolvedLabels` as `auto:resource.defaultServiceDeskRoleID`. Non-fatal on failure — falls through to API error.
- **AI tools — `timeEntry` role hint updated:** `RESOURCE_EXTRA_HINTS.timeEntry` now documents the auto-injection behaviour. LLM instructed to omit `roleID` for standard logging and only provide it for non-default contexts (onsite, after-hours, travel).
- **Reference enrichment — `Role`, `Company`, `Contact`, `Contract`, `Project`, `CompanyLocation` enabled:** All added to `REFERENCE_ENABLED_ENTITIES`. `Company` (`companyName`), `Contract` (`contractName + contractNumber`), `Project` (`projectName + projectNumber`), `CompanyLocation` (`name`), and `Role` (`name`) added to `PICKLIST_REFERENCE_FIELD_MAPPINGS`. Standard node now generates `_label` suffix fields for these reference types across all entities.
- **Reference enrichment — performance hardening:** `FieldProcessor.enrichWithReferenceLabels()` now derives minimal `includeFields` from `PICKLIST_REFERENCE_FIELD_MAPPINGS` before calling `getValuesByIds()`. Company/Contact response payloads shrink from ~80 fields/record to 2–4 fields.
- **Reference enrichment — `Status` removed from `REFERENCE_ENABLED_ENTITIES`:** Dead code — no Autotask field uses `Status` as a reference entity type.
- **AI tools — ENRICHMENT_REGISTRY expanded (+27 entries, tiered factory):** All 21 Resource/Contact entries refactored via `buildPersonEntry(entityName, prefix, tier)`. Primary tier (`resourceID`, `assignedResourceID`, `ownerResourceID`, `projectLeadResourceID`, `contactID`) emits `${prefix}FullName` + `${prefix}Email`; audit tier (all other person references) emits `${prefix}FullName` only. New FK entries: `ownerResourceID`, `completedByResourceID`, `lastActivityResourceID`, `projectLeadResourceID`, `createdByResourceID`, `companyOwnerResourceID`, `createdByContactID`, `installedByContactID`, `queueID`, `serviceLevelAgreementID`, `impersonatorCreatorResourceID`, `impersonatorUpdaterResourceID`, `firstResponseAssignedResourceID`, `firstResponseInitiatingResourceID`, `billingApprovalResourceID`, `canceledByResourceID`, `voidedByResourceID`, `lastPublishedByResourceID`, `approvalStatusChangedByResourceID`, `countryID`, `billToCountryID`, `parentCompanyID`, `billToCompanyID`, `companyLocationID`, `phaseID`, `opportunityID`, `configurationItemID`.
- **AI tools — `ticket.getByResource` response includes `searchedResource` + `searchMode`:** Response carries top-level `searchedResource: { id, name, email }` and `searchMode` (`primary`|`secondary`|`both`). LLM no longer needs to remember input resource identity across returned records. Numeric input resolves name via one cached Resource fetch.
- **AI tools — `create` per-op summary notes `createIfNotExists`:** When a resource exposes both `create` and `createIfNotExists`, the `create` summary appends "Prefer 'createIfNotExists' for agent workflows — idempotent and retry-safe."

## [2.12.2] — 2026-04-28

### Added
- **AI tools — `ticket.getByResource` operation:** New convenience operation finds tickets where a resource is assigned as primary, secondary, or both. Required: `resourceID` (name, email, or numeric ID — auto-resolved). Optional: `mode` = `primary` | `secondary` | `both` (default `both`). Primary branch filters `assignedResourceID`; secondary branch queries `TicketSecondaryResources` then fetches matching tickets. Results are merged and deduplicated — each ticket includes `_matchedAs: ['primary'|'secondary'|...]`. Supports `limit` (per branch), `recency`/`since`/`until`, `excludeTerminalStatuses` (default true), `returnAll`, `fields`. Secondary join-table capped at 500 rows with warning if saturated.
- **AI tools — `ticket.getFullDetail` child counts expanded:** `childCountEntities` now includes notes, secondaryResources, charges, timeEntries, checklistItems, and additionalContacts (previously empty). Child count fetching hoisted above the `sla`/`simple` branch split so ticket `getFullDetail` (which uses `sla` mode) now returns `childCounts` alongside SLA fields — previously the counts were never fetched for tickets despite being configured.
- **AI tools — `timeEntry.getAvailableRoles` operation:** New read operation. Given `resourceID` (name, email, or numeric ID — auto-resolved) and optionally `ticketID`, `queueID`, or `contractID`, returns active roles for the resource on that queue with contract exclusion rules applied. `suggestedDefault` flagged when derivable from ticket assignment.
- **AI tools — Role selection guidance for `timeEntry`:** `create`, `update`, and `createIfNotExists` descriptions now direct the AI to call `getAvailableRoles` before submitting when `roleID` is unknown.

### Changed
- **AI tools — Secondary resource awareness:** Ticket identity hint and `ticketSecondaryResources` entity description updated to explain that `assignedResourceID` is primary-only, secondary assignees live in `TicketSecondaryResources`, and to direct agents to `ticket.getByResource` for combined lookups.
- **AI tools — Tool contract block:** "NO cross-entity joins" clause updated to explicitly exempt documented convenience operations (`ticket.getByResource`, `ticket.searchByKeyword`) and document the legitimate two-step manual pattern for other cross-entity lookups.

### Fixed
- **AI tools — `roleID` enrichment:** `timeEntry` responses now include `roleName`, `roleDescription`, and `roleIsActive` enriched from the `Role` entity.
- **AI tools — Numeric string IDs coerced to integer before API submission:** Label resolution now coerces numeric-string IDs (e.g. `"29682834"`) to integers, scoped to reference/picklist fields only, fixing `"expects type number but got string"` errors. Same fix applied to filter values in `resolveFilterLabelsToIds`.

### Backlog (future releases)
- **AI tools — Entity `aiDescription` quality improvements:** ~50 entities in `constants/entities.ts` carry generic boilerplate descriptions (e.g. "X records scoped to a Y parent record"). High and medium priority entities identified for replacement with specific usage guidance, query patterns, and cross-entity pointers. Deferred to avoid scope creep; tracked here to prevent loss.

## [2.12.1] — 2026-04-28

### Changed
- **AI tools — `getMany` defaults to open records for ticket/task/project:** `excludeTerminalStatuses` boolean parameter added (default `true`). When omitted, `getMany` automatically appends a `status notIn [terminal IDs]` filter, returning only active/open records. Set `excludeTerminalStatuses=false` to include completed/cancelled/historical records. No effect when `filtersJson` is used.

## [2.12.0] — 2026-04-28

### Added
- **AI tools — Response enrichment expanded:** `ENRICHMENT_REGISTRY` extended with 8 new foreign-key enrichments auto-injected into all `records[]` and `record{}` responses: `resourceID` → `resourceFullName`, `resourceEmail`; `assignedResourceID` → `assignedResourceFullName`, `assignedResourceEmail`; `companyID` → `companyName`; `contractID` → `contractName`+`contractNumber`; `contactID` → `contactFullName`, `contactEmail`; `billingCodeID` → `billingCodeName`; `projectID` → `projectName`+`projectNumber`; `productID` → `productName`. Covers the top-8 most-frequent foreign keys by Autotask swagger occurrence count. Existing `ticketID` and `taskID` (with Project nextHop) entries unchanged. Cache refactored to store only raw records (avoiding outputFields shape collision when multiple registry entries share the same entity).
- **AI tools — `ticket.timeline` operation:** New read operation on the ticket resource returns a chronological merged event stream of notes, time entries, and (optionally) field-change history for a single ticket. Accepts `id` or `ticketNumber`. Parameters: `since`/`until` (date range), `resourceId` (name or numeric ID, filters all event types), `includeHistories` (default false), `textLimit` (default 500 chars), `limit` (default 50 per entity type). Partial-failure tolerant: if one entity type fails, others are returned with a warning.
- **AI tools — Time Entry Notes Guidance**: New optional textarea on the `AutotaskAiTools` node, displayed only when the selected resource is **Time Entry**. The supplied text is appended (under a `TIME ENTRY NOTES GUIDANCE:` header) to the generated tool description, letting deployers convey their org's note-format standards (Summary Notes, Internal Notes) to the AI agent inline. Combined description is hard-capped at 2400 characters with a `…[truncated]` marker; truncation is logged via the existing `traceToolBuild` instrumentation under a new `description-truncated` phase.

### Changed
- **AI tools — Tool description compression:** Reduce per-tool description overhead by ~1 400 chars across five changes targeting Qwen3-class (3–7 B-active) models: compress `buildToolContractBlock` from 492 → ~340 chars; remove verbose name-resolution examples from create/update descriptions; compress `buildTicketSummaryDescription` response-shape prose while preserving `includeRaw`, SLA routing, and population-level filter pattern; deduplicate trailing helper-op reminders; reorder `buildUnifiedDescriptionTemplate` so per-op summaries are truncated last.

### Fixed
- **MCP schema compliance (Copilot Studio):** Replace Zod `.positive()` with `.min(1)` or `.nullish()` on all 11 integer/float ID fields to eliminate `"exclusiveMinimum": 0` in emitted JSON Schema. Microsoft Copilot Studio throws `System.FormatException` on numeric `exclusiveMinimum` values, causing the entire `tools/list` MCP response to fail and all tools to disappear.
- **MCP schema compliance (Copilot Studio):** Replace all 18 `rz.union([rz.number(), rz.string()])` fields and 3 compound union schemas (`rFilterValueSchema`, `rRecencySchema`) with `rz.string()` to eliminate `anyOf` from emitted JSON Schema. Simplifies schemas for broader MCP client compatibility.
- **MCP schema compliance (Copilot Studio):** Update `filter_value` description to specify comma-separated string format for `in`/`notIn` operators (e.g. `'1,2,3'`) to match new `rz.string()` schema type.

## [2.11.0] — 2026-04-26

### Fixed

- **Search Filter — Array value type for In/Not In operators**: Dynamic Build and Build operations now support an **Array** value type that serialises comma-separated input (e.g. `200,201,202`) as a proper JSON array, fixing the type mismatch that caused `notIn`/`in` filters to fail. Numeric strings are auto-cast to numbers. Value Type dropdown and field tooltip both warn that Array is only valid with In List / Not In List operators.

### Added

- **AI tools — Tool description appendix**: New optional textarea on the `AutotaskAiTools` node appends deployer-supplied content to the generated tool description, allowing instance-specific context or constraints to reach the AI agent.
- **company — `searchByIdentity` operation**: New operation accepts partial or noisy identity signals (name, email, website/domain), performs domain-first lookup, and returns ranked candidates with confidence and matched-signals metadata.
- **company — Unresolved-search directive**: `searchByDomain` no-match responses now include retry-key tracking, detecting repeated identical failed queries and escalating to terminal disambiguation guidance.
- **company — Typed domain-search results**: `searchCompaniesByDomain` returns consistent typed results (id, companyName, matchSource, confidence) across all match paths, including the contact-email fallback.

### Changed

- **company — Domain-first identifier priority**: AI tool descriptions and schema hints now state explicitly that domain should be extracted from email or website before falling back to name-contains matching.
- **company — `searchByDomain` guidance**: Description now emphasises domain extraction from email (e.g. `user@domain.com` → `domain.com`) and warns against exact-name-only matching.

## [2.10.0] — 2026-04-26

### Added

- **AI tools — `ticket.getByCompanyAndStatus`**: New operation filters tickets by company and optionally by status or priority in one call, accepting human-readable labels that auto-resolve to IDs.
- **AI tools — `ticket.getUnassigned`**: New operation returns open, unassigned tickets with optional company, priority, and recency filters.
- **AI tools — `ticket.getBySLAStatus`**: New operation filters tickets by SLA state (`breached`, `at_risk`, `compliant`) with a configurable at-risk window and optional company filter.
- **AI tools — `ticket.getFullDetail`**: New single-record operation merges ticket fields, derived SLA status, breach datetime, and a summary text into one response, accepting either `id` or `ticketNumber`.
- **AI tools — `ticket.countByPeriod`**: New count operation uses named period presets (e.g. `today`, `this_week`, `last_30d`) against `createDate` with optional company, status, and priority filters.
- **AI tools — `ticket.getByAge`**: New list operation returns tickets older than a given number of days with optional status, company, priority, and `returnAll` filters.
- **AI tools — `ticket.searchByKeyword`**: New cross-entity full-text search across ticket title and description, optionally including ticket notes and time-entry summary notes, with per-stage match attribution and a root-level search summary.
- **AI tools — Task convenience operations**: `task.getByCompanyAndStatus`, `task.getUnassigned`, `task.getFullDetail`, `task.countByPeriod`, and `task.getByAge` are now available, with company filters resolved via the parent project and `createDateTime` used as the create-date field.
- **AI tools — Project convenience operations**: `project.getByCompanyAndStatus`, `project.getUnassigned`, `project.getFullDetail`, `project.countByPeriod`, and `project.getByAge` are now available, with `getUnassigned` filtering on `projectLeadResourceID` and terminal status set to `Complete` only.
- **AI tools — Count injection**: Truncated `getMany` responses now include a true `totalAvailable` value sourced from a count query, excluding `searchByDomain`, `getPosted`, `getUnposted`, and `count` itself.
- **AI tools — `completenessVerdict` field**: List responses now include a `'complete'` or `'incomplete'` verdict, set to `'complete'` when the count query confirms no further data exists.
- **AI tools — `windowLabel` field**: Recency-path summaries now interpolate a human-readable window label (e.g. "in the last 7 days").
- **AI tools — Date-range filter warning**: A warning is emitted when flat filter triplets target a date field with `gte`+`lte` or `gt`+`lt`, nudging the LLM toward `recency` or `since`/`until`.
- **AI tools — Count-query failure warning**: A warning is emitted when count injection fails so list results still return without `totalAvailable` (graceful degradation).
- **AI tools — Automatic ID enrichment of response records**: Records containing `ticketID` or `taskID` are now auto-enriched with human-readable display fields (`ticketNumber`, `ticketTitle`, `taskTitle`, `taskProjectNumber`, `taskProjectName`) on all list, single-record, and compound responses.
- **AI tools — Enrichment cache**: Module-level in-memory cache (1800 s TTL) with in-flight request coalescing avoids redundant lookups during enrichment, with no CacheService dependency.
- **EntityValueHelper — `includeFields` parameter**: `getValuesByIds()` accepts an optional list of field names to restrict the API response payload, used by the enrichment engine to minimise per-entity fetch size.

> ⚠️ **Behavioural note:** List and single-record operation responses will now include additional fields (`ticketNumber`, `ticketTitle`, `taskTitle`, `taskProjectNumber`, `taskProjectName`) when records reference tickets or tasks. LLM prompts or downstream automations that depend on the **absence** of these fields should be reviewed.

### Changed

- **AI tools — Convenience-op config registry**: Convenience operations now read endpoint, date field, assignment field, terminal statuses, priority support, and full-detail mode from a per-resource config map, making future additions a single config entry.
- **AI tools — `getMany` summary line**: Reworked to a `Found N of M ${resource} records [in window] — [deficit + next action]` framing that subsumes the prior offset hint.
- **AI tools — Short-window auto-`returnAll`**: Recency or `since`/`until` windows of seven days or less now auto-enable `returnAll` behaviour, removing the need for LLMs to request full fetches manually.
- **AI tools — Recency granularity presets**: The recency enum gains nine new short-window presets (`last_2h`, `last_3h`, `last_6h`, `last_8h`, `last_1d`, `last_2d`, `last_4d`, `last_5d`, `last_6d`).
- **AI tools — Filter-field date guidance**: `filter_field` and `filter_field_2` descriptions now explicitly direct the LLM toward `recency` or `since`/`until` for date filtering.
- **AI tools — Recency-vs-since-until rule**: The decision-tree guidance is firmed up with an imperative against filtering a date field via `filter_field`.
- **AI tools — `nextOffset` suppression on complete results**: When `completenessVerdict === 'complete'`, `nextOffset` is omitted to avoid prompting a guaranteed-empty follow-up call.
- **AI tools — `MAX_RESPONSE_RECORDS` exported**: The constant is now exported from `operation-handlers/operation-dispatch.ts` for reuse.
- **AI tools — Typed-reference auto-resolution for ticket and project**: Reference fields targeting tickets or projects auto-resolve human-readable identifiers on both write and filter paths, with companion lookup fields for non-numeric searches; replaces the previous full-list fallback.
- **AI tools — `ticket.summary` ticketNumber routing**: The `summary` operation now correctly resolves `ticketNumber` via the identifier-pair registry, fixing a silent fall-through to id-only mode.
- **AI tools — Identifier-pair omission guidance**: Schema descriptions for `id`, `ticketNumber`, and the `operation` enum now instruct the LLM to omit the unused field entirely rather than sending `null`.
- **AI tools — Token-efficient tool descriptions**: Six micro-optimisations reduce MCP context consumption for multi-resource configurations from ~14k–21k tokens down to ~7k–13k, with no schema-shape changes.
- **AI tools — Compressed typed-reference hints**: Hint text for typed-reference fields is shortened (~180 → ~95 chars) and branches on the resolution strategy's number pattern.
- **AI tools — `filter_field_2` enum deduplication**: `filter_field_2` is now a plain nullish string rather than a duplicate of the full readable-field enum, with no runtime change.
- **AI tools — Description boilerplate extraction**: Repeated description fragments are factored into shared constants and template helpers (`ASCENDING_ID_WARNING`, `describeFieldsHint`, `RECENCY_VS_SINCE_UNTIL_RULE`).
- **AI tools — Unified impersonation descriptions**: Five near-duplicate impersonation `.describe()` calls are replaced with two shared constants.
- **AI tools — Identifier-pair disambiguation consolidated**: The "supply EITHER id OR altIdField" note is removed from the operation description, shortened on `id`, and kept in full on `altIdField`, with runtime enforcement unchanged.
- **AI tools — Picklist inlining threshold lowered**: The three-tier inlining model collapses to two tiers (≤4 inline, >4 count + hint), reducing description size for medium-sized picklists.
- **AI tools — Description compression round 2**: Trimmed `.describe()` strings and unified-description boilerplate cut an additional ~27–30 % of tokens, letting the ticket resource fit under the 2000-char description cap without truncation.
- **AI tools — Description compression round 3**: Removed prose that was load-bearing only in description but already enforced at runtime — tool contract trimmed to API CAPABILITIES and ERROR RECOVERY, `buildGetManyDescription` trimmed ~46 %, recency-vs-since-until decision tree moved to `describeOperation` only, `filtersJson` describe compressed, and impersonation note deduplicated.

### Fixed

- **AI tools — `searchByKeyword` pagination summary**: Summary text now includes `totalAvailable` when the merged result set exceeds the limit, `offset` is correctly forbidden for this operation, and dedicated operation notes replace shared filter notes that advertised forbidden fields.
- **AI tools — `getFullDetail` task/project child counts**: Counts no longer always return 0 or 1 — the operation now uses the `<entity>/query/count` endpoint and `queryCount` response field.
- **AI tools — viaProject company resolution**: Company-not-found errors now include partial-match suggestions, attribute the calling resource correctly, no longer hardcode "tickets" in the `olderThanDays` description, and no longer claim `delete` is required for resources without delete support.
- **AI tools — Filter-field alias map**: Common field-name mistakes are silently corrected with a warning so the model learns the canonical name (e.g. `name`→`companyName`, `title`→`subject`, `createDateTime`→`createDate`).
- **AI tools — Invalid filter_field pre-flight**: Unknown filter fields now return `INVALID_FIELDS` with field suggestions instead of silently producing zero API results.
- **AI tools — `notExist`/`exist` filter_value pre-flight bug**: Pre-flight no longer requires `filter_value` for null-check operators, and empty-string values are stripped.
- **AI tools — Picklist resolution failure warning**: Unresolved picklist filter values now include the available valid values inline, reducing unnecessary `listPicklistValues` round-trips.
- **AI tools — `recency_field` rejection note**: Invalid `recency_field` responses now state which fallback was used and which date fields are available.
- **AI tools — `listPicklistValues` fieldId guard**: Missing or empty `fieldId` now returns a structured error with next-step guidance instead of a generic throw.
- **AI tools — `contains` hint on empty string-field results**: A `getMany` with `filter_op='eq'` on a string field that returns zero results now includes a `containsHint` suggesting `filter_op='contains'`.
- **AI tools — Integer picklist filter resolution**: Filter label resolution now fires for integer-type fields like `status` and `priority` even when the API marks them as `isPickList: false`, resolving labels to numeric IDs.
- **AI tools — Auto-correct filter op for integer picklists**: When picklist resolution produces a numeric ID, `filter_op='contains'`/`'beginsWith'` is auto-corrected to `'eq'` since those operators are invalid on integer fields.
- **AI tools — `ticket.summary` rejects filter params**: Passing `filter_field`/`filter_op`/`filter_value` to `summary` now returns `INVALID_FILTER_CONSTRAINT` instead of silently ignoring the filter.
- **AI tools — Company name filter field hint**: Identity hint for the `company` resource now states that `filter_field='companyName'` is required (not `'name'`) and instructs the model to use `filter_op='contains'` for name lookups, fixing a dominant failure pattern.
- **AI tools — Resource name filter field hint**: Identity hint for `resource` now directs the model to use `filter_field='firstName'` and/or `filter_field_2='lastName'` with `filter_logic='and'`, not `'name'`.
- **AI tools — Picklist label hint in getMany**: Description now states that status, priority, and other picklist filter values accept human-readable labels and auto-resolve to IDs.
- **AI tools — Recency composability hint**: `getMany` description now clarifies that `recency` and `filter_field`/`filter_value` are AND-combined, preventing the model from abandoning recency.
- **AI tools — Error recovery signal**: Actionable error responses now emit `nextAction` as the first JSON key and include `actionRequired: true` to surface the directive to smaller models.
- **AI tools — `id:"null"` sentinel guard**: String sentinels (`"null"`, `"undefined"`, `""`) for `id` or `ticketNumber` are normalised to absent before identifier-pair pre-flight, preventing spurious `INVALID_FILTER_CONSTRAINT` errors.
- **AI tools — Integer picklist type-check fix**: Label-resolution detection now recognises n8n's mapped `'number'` type alongside the raw `'integer'` API type, fixing a dead-code path that blocked label→ID resolution for integer picklist fields.
- **AI tools — `listPicklistValues` targetOperation disambiguation**: Passing `targetOperation` instead of `fieldId` now returns an explicit error explaining that `targetOperation` belongs to `describeOperation` and directs the model to pass `fieldId`.
- **AI tools — `slaHealthCheck`/`summary` population-level guidance**: Descriptions now state that population-level SLA queries should use `count`/`getMany` with the SLA-met filter, not `slaHealthCheck` without an `id`.
- **AI tools — ENTITY_NOT_FOUND retry rule**: Tool contract block now instructs the model not to retry with the same identifier on `ENTITY_NOT_FOUND` and to broaden the search, change the field, or ask the user.
- **AI tools — `filtersJson` string-label warning**: Description now states prominently that label auto-resolution does not apply to `filtersJson`, requiring numeric IDs or a prior `listPicklistValues` call.
- **DeleteOperation — Parent-scoped URL for child entities**: `DeleteOperation` now uses `metadata.parentIdField` instead of deriving the parent ID name with the wrong casing, fixing 405 errors on `ticketSecondaryResource` and `taskSecondaryResource` deletes.
- **AI tools — Recency slice respects auto-`returnAll`**: The recency slice now honours auto-enabled `returnAll` for short windows instead of reverting to the default limit.
- **AI tools — `completenessVerdict` after count injection**: The verdict is correctly set to `'complete'` when count injection confirms `totalAvailable === returnedCount`, even if the pre-injection heuristic flagged truncation.
- **AI tools — Companion fields excluded from API bodies**: `ticketLookupField` and `projectLookupField` are now stripped from field values before API requests, preserving them as schema-only resolver inputs.
- **AI tools — `.optional()` fields use `.nullish()` for null safety**: All 101 optional schema fields now accept both `null` and `undefined`, fixing silent Zod parse failures on identifier-pair and mutation operations with LLMs (e.g. Qwen) that emit `null` for unused fields.
- **AI tools — Agent V3 contract error surfacing**: Failed schema parses on the `execute()` path now surface operation-contract violations with human-readable messages, replacing opaque Zod type errors.
- **AI tools — Pre-parse normalisation**: Metadata stripping and `null→undefined` coercion now run before parsing on both the `execute()` and `supplyData()→func()` paths for consistent handling.
- **AI tools — Null fields treated as omitted**: Null-valued params are deleted at the `executeAiTool()` entry point and filtered in `buildFieldValues()`, preventing unintended field clears on writes and crashes on filter coercion.

## [2.9.1] — 2026-04-17

### Changed

- **Breaking: AI tool response envelope redesign (v3)**. All AI tool responses now use a flat JSON shape with `summary` always at root. Old nested `{ result: { kind, data, flags } }` shape is removed.
  - Success responses: top-level key determines shape (`records[]`, `record{}`, `id`+`record{}`, `matchCount`, `outcome`, `dryRun`, `fields[]`, `picklistValues[]`, `operationDoc{}`, `ticketSummary{}`). No `kind` discriminator.
  - Error responses: `error: true`, `errorType`, `summary`, `nextAction`, context fields (`filtersUsed`, `missingFields`, etc.) lifted to root — no nesting under `context`.
  - `summary` always present — plain English, termination signals for lists baked in.
  - `appliedResolutions` renamed to `resolvedLabels`; `method` field dropped.
  - `flags` removed. `dryRunOnly` flag replaced by top-level `dryRun: true`.
  - `schemaVersion`, `result` wrapper, `kind` discriminator removed.
  - `returnedCount` (list) and `matchCount` (count) replace ambiguous `count`.
- `operation-dispatch.ts`: all operation cases rewritten to use new flat builders.
- `tool-executor.ts`: helper operations (describeFields, listPicklistValues, describeOperation), dry-run block, and compound block updated to use flat builders.
- `write-guard.ts`: `buildWriteResolutionBlocker` now produces flat error with named root fields.
- `debug-trace.ts`: `summariseResponseEnvelope` updated to parse new flat shape.
- `wrapError` now returns `FlatErrorResponse` (flat shape, no `schemaVersion`). All thin wrappers updated accordingly.

### Fixed

- **AI tools — False-negative on all `create` operations**: `create` operations now correctly extract the new entity ID from the wrapped `{ item: { id: N } }` response shape instead of failing with a "did not return a created entity ID" error despite a successful API write.
- **AI tools — Mutation response shape on `update`/`reject`**: The mutation envelope now unwraps the API's `item` wrapper before assignment so `response.record` contains the entity fields directly rather than a nested `{ item: { id: N } }`.
- **tool/execute**: Removed stale `dryRun` suggestion from write-blocked safety gate error message — AI agents cannot use `dryRun` (removed from schema in v2.9.0, stripped via `N8N_METADATA_FIELDS`), so the hint caused an unactionable retry loop.
- **schema-generator**: Removed `.superRefine()` from top-level Zod schema — restores `ZodObject` shape required by n8n's `normalizeToolSchema` `instanceof` check. `superRefine` produced `ZodEffects` which silently corrupted the schema for MCP Trigger and Agent V3 execution paths. The `readOnlySchemaCache` no longer caches a corrupted type.
- **operation-contracts**: `hasProvidedValue` now rejects non-positive numbers (`id: 0`, `id: -1`), restoring the `id > 0` guard from the old identifier-pair pre-flight.
- **operation-contracts**: `getXorMessage` no longer hardcodes "numeric Ticket ID" — derives the entity label dynamically from the resource name.
- **operation-contracts**: Added module-load self-consistency assertion — throws on startup if any contract has a field in both `requiredFields` and `forbiddenFields`, or an `xorGroup` with fewer than 2 members.
- **tool-executor**: Filter cross-validation (filtersJson/flat conflicts, filter pair integrity, recency/since/until conflicts) migrated from the removed `superRefine` block — enforced on both MCP and Agent V3 execution paths.
- **tool-executor**: `reject` + `rejectReasonPolicy=mandatory` pre-flight now runs correctly (was unreachable dead code inside `superRefine`'s list-operation early-return guard).
- **tool-executor**: Contract violation `nextAction` messages now include specific violation details instead of the generic "provide arguments that satisfy the operation contract" phrase.

## [2.9.0] — 2026-04-10

### Changed

- **AI tools — optional debug trace (JSONL)**: Added a low-noise, code-togglable
  debug trace system for `AutotaskAiTools` (`debug-trace.ts`). Tracing is off by
  default and writes compact append-only JSONL events for tool build, schema/description
  hints, execution/filter planning, label resolution, write blockers, response envelopes,
  and error paths.

### Fixed

- **AI tools — timezone-aware date handling**: Date values provided by the LLM are now
  correctly interpreted in the user's configured timezone (set in Autotask credentials)
  and converted to UTC before reaching the API, matching the behaviour of the standard node.
  - `filter_value` / `filter_value_2`: datetime field values are now converted from user
    timezone to UTC when the field's metadata type is `dateTime`.
  - `since` / `until`: now accept date strings in the user's configured timezone
    (e.g. `2026-01-15T09:00:00`) in addition to explicit UTC offsets
    (e.g. `2026-01-15T09:00:00Z`). Explicit offsets are always respected.
  - `createIfNotExists` write fields: date fields are now converted to UTC before being
    passed to compound helpers, which previously bypassed `CreateOperation.execute()`.

### Known Limitations

- Date values inside `filtersJson` are **not** automatically converted — they must be
  provided in UTC. The schema description now states this explicitly.
- Date filter values on UDF fields are not converted (UDFs are absent from `readFields`
  metadata at filter-build time).
- Date-only strings (e.g. `2026-01-15` with no time component) are not matched by the
  ISO datetime pattern and are not converted. Always include the time component.

## [2.9.0] - 2026-04-09 (unreleased)

### Changed

- **`describeOperation` operation**: New always-available metadata helper (alongside `describeFields`/`listPicklistValues`). Pass `targetOperation='<op>'` to get full documentation — purpose, parameters, and usage notes.
- **`getMany`/`getPosted`/`getUnposted`: `filtersJson` parameter**: Accepts a JSON array of Autotask `IFilterCondition` objects for complex filters (3+ conditions, nested OR/IN). Mutually exclusive with flat `filter_field` triplets. Recency/since/until always AND-appended on top.
- **`getMany`/`getPosted`/`getUnposted`: `returnAll` parameter**: When true, fetches ALL matching records via API-native pagination; response still subject to 100-record truncation safety valve.
- **`MAX_QUERY_LIMIT` raised 100 → 500; `MAX_RESPONSE_RECORDS` raised 25 → 100**: Reduces truncation noise for realistic result sets.
- **Tool description truncation suffix** now directs LLM to `describeOperation` for operation-specific detail.
- **`getMany` description updated**: Offset pagination de-emphasised; `filtersJson`/`returnAll`/ordering notes added.

- **Enforceable write resolution blocking**: Write operations (create, update, delete, approve, reject, move, transfer, createIfNotExists) are now blocked before execution when label/reference resolution fails. New `WRITE_RESOLUTION_INCOMPLETE` error type with structured context: `pendingConfirmations` (ambiguous matches with candidates), `unresolvedFields` (no-match fields), `infraErrors` (infrastructure failures during resolution), `impersonationFailed` (unresolvable impersonationResourceId). Previously, writes executed with raw unresolved values and returned advisory `safeToContinue: false` after the mutation. Read operations are unaffected — filter label resolution continues to degrade gracefully.
- **Description safety header + visible truncation**: `buildUnifiedDescription()` now places a write-safety header as the first section (guaranteed to survive truncation) when write operations are configured. Silent `.slice(0, 2000)` replaced with `truncateDescription()` that cuts at word boundary and appends a visible `...[description truncated — call with operation='describeFields' for full field detail]` suffix.

### Fixed

- **`isResolutionFailureWarning()` incomplete coverage**: Added detection for `'resolution error'` (non-infra exceptions), `'has no known entity type'` (unknown reference entity), and `'Could not resolve'` (no-match warnings). Previously these warning strings bypassed the resolution failure classifier, allowing writes to proceed with raw values.
- **Impersonation catch warning missing `[INFRASTRUCTURE]` prefix**: The catch block in impersonation resolution now prefixes its warning with `[INFRASTRUCTURE]`, consistent with `label-resolution.ts` error handling.
- **Case mismatch in write guard impersonation exclusion**: `buildWriteResolutionBlocker()` filtered `'Impersonation'` (capital I) but actual warnings use lowercase `'impersonation'`. Fixed to match actual casing.
- **`createIfNotExists` double-prefix bug**: All three `wrapSuccess`/`wrapError` call sites for `createIfNotExists` compound operations were passing `` `${resource}.createIfNotExists` `` as the `operation` argument. Because `buildOperationString` internally prepends `${resource}.`, the final envelope `operation` field was double-prefixed (e.g. `ticket.ticket.createIfNotExists`). All three sites now pass the literal `'createIfNotExists'`, producing the correct `ticket.createIfNotExists`.
- **`summary` operation missing envelope metadata**: The `summary` case in `formatToolResponse` omitted the `extras` argument to `buildResultPayload`, causing `warnings`, `pendingConfirmations`, and `appliedResolutions` to always be empty in summary responses regardless of what label resolution produced. The standard extras block is now passed from `context`, consistent with all other operation families.

## [2.9.0] - 2026-04-09

### Added

- **Change Info Field aliases (credential-level)**: Ticket read operations (`get`, `getMany`, `getManyAdvanced`, `slaHealthCheck`, AI tool reads) can now append stable alias fields alongside the canonical `changeInfoField1..5`. Enable `Enrich Ticket Output with Change Info Field Aliases` in the credential and configure up to 5 alias names (defaults: `issueBusinessImpact`, `changesToBeMade`, `implementationPlan`, `reversionPlan`, `risksInvolved`). Output fields are named `changeInfoField{N}_{alias}`. Original fields are preserved unchanged. Aliases are normalised to safe property-name tokens; blank aliases fall back to `field1`..`field5`; duplicate tokens are suffixed deterministically (`_2`, `_3`, …).
- **New resource: Change Request Link**: `get`, `getMany`, `count`, `create`, `delete`, `createIfNotExists`. Idempotent link between a Change Request ticket and a Problem/Incident ticket (dedup: `changeRequestTicketID` + `problemOrIncidentTicketID`).
- **Ticket: Summary**: New operation (`ticket.summary`) providing a compact, type-aware summary of any Autotask ticket. Accepts `id` or `ticketNumber`. Automatically detects ticket type (Change Request, Incident, Problem, Service Request, Alert) and prioritises the most relevant fields. Filters out null/empty fields; truncates long text fields (`description`, `resolution`) to a configurable `summaryTextLimit` (default 500 chars). Reference label enrichment, picklist label enrichment, and UDF flattening are always applied — no per-operation toggles required. Returns four enrichment blocks alongside the filtered summary: `computed` (ageHours, daysSinceLastActivity, isAssigned; for open tickets: isOverdue + hoursUntilDue or hoursOverdue; when SLA assigned: slaStatus, slaNextMilestoneDueHours, slaEarliestBreachHours — all derived from ticket's own fields using the same milestone logic as slaHealthCheck), `relationships` (linkedProblem, project, opportunity — when present), `childCounts` (notes, timeEntries, attachments, additionalConfigurationItems, additionalContacts, checklistItems with completed/remaining breakdown, changeRequestLinks for CR tickets — fetched in parallel), and `_meta` (detectedTicketType, excludedFieldNames, truncatedFields, countErrors, generatedAt). Set `includeRaw=true` to receive the full enriched payload before alias renaming — label/UDF enrichments intact, original `changeInfoField{N}` keys, no null filtering or truncation — with `_meta.suppressedCanonicalFields` and `_meta.aliasMap` providing canonical↔alias traceability when Change Info aliases are active. Available in both the standard node and AI Tools.

### Fixed

- **`createIfNotExists` not-found outcomes now return `ErrorEnvelope`**: `company_not_found`, `contract_not_found`, `ticket_not_found`, `project_not_found`, `holiday_set_not_found` outcomes now return `ErrorEnvelope` (ENTITY_NOT_FOUND) instead of a success envelope.
- **`ticket.summary` `_meta` transformation audit trail**: The `_meta` block now explicitly records how summarisation shaped the result. Added: `typeDetectedBy` (`'label'` / `'numericField'` / `'fallback'` — explains which field drove type detection), `rawIncluded` (boolean — whether the raw enriched payload is included), `transformationsApplied` (ordered string array — e.g. `['aliasExpansion', 'nullFiltering', 'textTruncation', 'typeAwareOrdering']`), `prioritisedFields` (string array — fields placed in the universal or type-specific priority buckets), `truncationApplied` (boolean — true when any field was truncated; complements the existing `truncatedFields` detail), `countsPartial` (boolean — true when at least one count fetch failed; complements `countErrors`). Removed the uninformative `typeAwarePrioritisationApplied: true` flag (superseded by `transformationsApplied`). Field ordering within `_meta` is now stable and grouped by concern: identity → detection → options → transformations → fields → aliases → truncation → counts.
- **`ticket.summary` pure-transform refactor**: `buildTicketSummary` no longer mutates the `ticket` object passed by the caller. All enrichment (alias injection, canonical key removal, text truncation) now operates on an internal working copy. The input ticket is untouched after the call returns, making the helper safe to reuse across node execution, AI tools, and tests without defensive copying at the call site.
- **`ticket.summary` `raw` is now truly canonical**: When `includeRaw=true`, the `raw` payload is now captured after label/UDF enrichment but before alias renaming — it contains the original `changeInfoField{N}` keys and is unaffected by Change Info alias settings. Previously `raw` was captured post-alias (after originals were deleted), making it impossible to recover canonical field names from it.
- **`ticket.summary` `_meta` now includes alias traceability**: When Change Info aliases are active, `_meta` now includes `suppressedCanonicalFields` (array of suppressed canonical keys) and `aliasMap` (object mapping canonical→aliased key name), making the alias transformation fully traceable without duplicating field values.
- **Remove `usableAsTool: true` from AutotaskAiTools**: Caused n8n to register a phantom `AutotaskAiToolsTool` variant that throws at runtime (n8n PR #13075). Dedicated tool nodes with `supplyData()` must not use this flag.
- **`runtime.ts` two-strategy module resolution**: `getRuntimeRequire()` now tries `require.main` first, preventing local devDep copies of `@langchain/core` from shadowing n8n's copy (fixes `instanceof` failures).
- **Resolve `zod` from n8n's top-level `node_modules`**: `@langchain/classic` bundles a nested `zod` copy that differs from n8n's top-level `zod`. `normalizeToolSchema` in `n8n-nodes-langchain` does `instanceof ZodType` against the top-level copy — schemas built with the nested copy fail that check and get corrupted ("object schema missing properties"). Zod is now resolved from `require.main` separately from `DynamicStructuredTool`.
- **`ticket.summary` computed block — `isOverdue`/`hoursUntilDue` split**: Resolved tickets no longer emit `isOverdue: false` (a resolved-after-due ticket previously gave false reassurance). For open tickets, `hoursUntilDue` is now only emitted when positive (ticket not yet overdue). New field `hoursOverdue` (positive magnitude) is emitted instead when an open ticket is past its due date. Both fields are absent for resolved tickets.
- **`ticket.summary` computed block — SLA logic unified with `slaHealthCheck`**: The SLA status and milestone timing fields in `ticket.summary` now use `computeMilestoneStatus` from a new shared helper (`helpers/sla-milestone.ts`), eliminating parallel reimplementation. `slaStatus` now checks all three SLA milestones (first response, resolution plan, resolution) rather than only `resolvedDueDateTime`. A milestone is only counted as breached when its actual date is absent — milestones already met do not count as breaches.
- **`ticket.summary` computed block — `slaNextDueHours` renamed and split**: Replaced by two semantically distinct fields. `slaNextMilestoneDueHours`: hours until the next upcoming unmet milestone (positive only; absent when no future milestones). `slaEarliestBreachHours`: hours since the earliest unmet overdue milestone (positive magnitude; absent when no breaches). Previously `slaNextDueHours` included negative values and picked the most-overdue past milestone rather than the next upcoming one.

### Changed

- **Result Envelope Standard v2**: `SuccessEnvelope.result` is now a typed `ResultPayload` instead of `unknown`. Every success response has a consistent shape: `kind`, `data`, `flags`, `warnings`, `pendingConfirmations`, `appliedResolutions`, plus optional `pagination` (list kind) and `notes`. `kind` discriminator: `item | list | count | mutation | compound | summary | metadata`. `flags` block always present: `mutated`, `retryable`, `partial`, `truncated`, `needsUserConfirmation`, `safeToContinue`. `warnings[]`, `pendingConfirmations[]`, `appliedResolutions[]` always present (never absent). `searchByDomain` always returns `kind: list` regardless of result count. `createIfNotExists` compound data normalised: entity-specific ID fields unified to `id`/`existingId`; parent/scope fields in `context` block. `resolvedLabels` renamed to `appliedResolutions`. `result.itemId` (create/update) renamed to `result.data.id` under `mutation` kind. `recencyWindowLimited` warning now routes to `warnings[]`. `safeToContinue` defined as `!needsUserConfirmation && !partial`.
- **Tightened identifier-pair schema contract**: `ticket.slaHealthCheck` and `ticket.summary` field descriptions now use imperative, rejection-aware language — `id` and `ticketNumber` descriptions state "exactly one must be present; calls with neither identifier are rejected immediately with INVALID_FILTER_CONSTRAINT." The `operation` enum description is annotated with the identifier requirement when identifier-pair operations are present. The `ticket.summary` operation summary line now states the identifier requirement. Long-form descriptions for both operations lead with the identifier constraint. Runtime pre-flight checks in `tool-executor.ts` remain as the enforcement layer.
- **`ticket.summary` extended type-aware prioritisation**: Added dedicated field priority profiles for Problem, Service Request, and Alert ticket types. Problem surfaces assignment, role, queue, SLA milestones, and resolution timeline (same set as Incident — root-cause investigations share that operational context). Service Request surfaces assignment, role, queue, due date, estimated hours, and all SLA milestone fields. Alert surfaces assignment, queue, due date, first-response milestone, and SLA. The Unknown/fallback profile is unchanged. Previously all non-Change-Request, non-Incident tickets fell through to a minimal default (assignedResource, queue, dueDateTime, estimatedHours).
- **Centralised ticket type detection**: Extracted `TicketType`, `TICKET_TYPE_NUMERIC`, and `detectTicketType` into `helpers/ticket-type.ts`; removed duplicated inline logic from `resources/tickets/execute.ts`.
- **Add `logWrapper` from `@n8n/ai-utilities` (best-effort)**: Tool returned from `supplyData()` is now wrapped with `logWrapper` when available, adding input/output logging to n8n's execution view. Gracefully skipped if unavailable.
- **Dev dependency updates**: `@langchain/core` 0.3→1.x, `@langchain/classic` 1.0.29, `n8n-workflow` 2.x, `@types/node` ^22. Removed `@types/moment-timezone`.
- **`NodeConnectionType` enum → string literals**: Reverted the v2.7.0 enum imports back to plain string literals (`'main'`, `'ai_tool'`) across all three node files for compatibility with `n8n-workflow` 2.x which changed the enum export.
- **tsconfig.json `paths` for `@langchain/core` 1.x**: Added subpath mapping for `@langchain/core/tools` — required because `@langchain/core` 1.x uses package.json `exports` which `moduleResolution: "node"` does not resolve.
- **UI property ordering**: `fieldsToMap` resource mapper now renders after shared getMany options in the standard node UI.
- **Ticket identifier contract — centralised registry**: Introduced `IDENTIFIER_PAIR_OPERATIONS` in `constants/resource-operations.ts` as the single source of truth for operations that accept `id` OR `ticketNumber`. `schema-generator.ts` and `tool-executor.ts` derive all identifier-pair behaviour from this registry. Adding a future operation (e.g. `ticket.timeline`) requires only one registry entry instead of seven scattered edits.
- **Ticket summary/slaHealthCheck pre-flight validation**: Missing-identifier calls now return a structured `INVALID_FILTER_CONSTRAINT` error with actionable guidance instead of an unhandled runtime exception. Schema descriptions and operation descriptions now explicitly state that at least one of `id` or `ticketNumber` is required.
- **`ticket.summary` configurable child-count enrichment**: Added `includeChildCounts` parameter (boolean, default `false`). When `false` (default), all child-count API calls (notes, time entries, attachments, additional CIs, additional contacts, checklist items, change request links) are skipped and the `childCounts` block is omitted from the response. Set `true` to fetch child counts and include the block. `_meta.childCountsIncluded` always reflects the chosen mode; `_meta.countsPartial` is `false` when counts were not fetched.

## [2.8.0] - 2026-04-07

### Changed

- **`createIfNotExists` drift-update via `updateFields`**: All 13 compound operations accept an optional `updateFields` parameter. When a duplicate is found and `errorOnDuplicate` is false, listed fields are compared against the existing record and any drifted fields are patched. Response includes `outcome: 'updated'` with changed fields, or `outcome: 'skipped'` when nothing changed. Omitting `updateFields` leaves existing behaviour unchanged.
- **New resource: Resource Role Queue**: `get`, `getMany`, `count`, `create`, `update`. Resource-to-queue role assignments.
- **New resource: Expense Report**: `get`, `getMany`, `count`, `create`, `update`. Expense reports submitted by resources for approval and reimbursement.
- **New resource: Expense Item**: `get`, `getMany`, `count`, `create`, `update`, `createIfNotExists`. Line items on an expense report.
- **New resource: Expense Item Attachment**: `getMany`, `count`, `create`, `download`, `delete`. Receipt files attached to expense items. Standard node only.
- **New resource: Ticket Additional Contact**: `get`, `getMany`, `count`, `create`, `delete`, `createIfNotExists`. Additional contact associations on a ticket.
- **New resource: Ticket Additional Configuration Item**: `get`, `getMany`, `count`, `create`, `delete`, `createIfNotExists`. Additional configuration item associations on a ticket.
- **New resource: Department**: `get`, `getMany`, `count`, `create`, `update`. Organisational units for resource assignment.
- **Opportunity**: Added `createIfNotExists`; fixed `get` not being available in the AI tools node.
- **New resource: Opportunity Attachment**: `getMany`, `count`, `create`, `download`, `delete`. Files attached to opportunities.
- **New resource: Opportunity Category**: `get`, `getMany`, `count`, `update`. Pipeline category records.
- **Credential zone label**: Renamed `Australia / New Zealand` (webservices6) to `Old Australian zone (webservices6)`.
- **New resource: Holiday Set**: `get`, `getMany`, `count`, `create`, `update`, `delete`, `createIfNotExists`. Named groups of holidays used for scheduling.
- **New resource: Holiday**: `get`, `getMany`, `count`, `create`, `update`, `delete`, `createIfNotExists`. Individual holiday dates within a holiday set.
- **Skill**: `get`, `getMany`, `count` now available in the AI tools node. Skills are read-only system-defined proficiency categories.
- **New resource: Resource Skill**: `get`, `getMany`, `count`, `update`. Skill proficiency assignments linking a resource to a skill with an associated level.
- **New resource: Time Off Request**: `get`, `getMany`, `count`, `approve`, `reject`. Read and action time off requests submitted by resources.
- **New resource: Resource Time Off Additional**: `get`, `update`. Annual and additional time-off hour quotas (vacation, personal, sick, floating holiday) per resource per year. AI tools: `getByResource` and `update` with resource name resolution.
- **New resource: Resource Time Off Approver**: `get`, `getMany`, `count`. Authorised approvers per resource for time off requests. Reference fields `resourceID` and `approverResourceID` support name-based resolution in AI tools.
- **New resource: Resource Time Off Balance**: `get` (all years), `getByYear` (specific year). Accrued, used, planned, and waiting-approval hours per resource per year. AI tools: `getByResource` and `getByYear` with resource name resolution.
- **New AI operations**: `getByResource` and `getByYear` — two new special operations for parent-path entities where records are accessed by `resourceID` rather than their own record ID.

### Fixed

- **`createIfNotExists` fallback for unimplemented resources**: Previously fell through silently to `executeToolOperation`; now returns explicit `INVALID_OPERATION` error with guidance to use `create` instead.
- **`getByResource`/`getByYear` empty-array false positive**: Empty array `[]` was incorrectly treated as `ENTITY_NOT_FOUND`; now returns a valid success response (resource exists, no entries).
- **Label resolution failure for non-numeric resource IDs**: `resourceTimeOffBalances` and `resourceTimeOffAdditional` now throw an actionable error when name→ID resolution fails instead of passing the raw string into the API URL.
- **Holiday set dedup skip warning**: Logs a warning when dedup fields are configured but values are undefined in `createFields`, instead of silently skipping the dedup check.
- **Attachment error context**: All 5 attachment handlers now include parent entity ID and filename in the error message when the API response lacks an attachment ID.
- **Impersonation for approve/reject/delete**: `isWriteOperation` gate now includes `approve`, `reject`, and `delete` operations for impersonation resource ID resolution.
- **`expenseItem` dedup fields**: Removed redundant `expenseReportID` (already scoped by parent); dedup now uses `['expenseDate', 'description']`.
- **`isNumericId` tightening**: `contract-service-creator` and `ticket-charge-creator` now reject zero, negative, and zero-padded string IDs.
- **Silent `catch` blocks**: `resourceTimeOffAdditional` and `resourceTimeOffBalances` now log resolution failures via `console.warn` instead of swallowing silently.
- **ResourceMapper defaults**: `ticketAdditionalConfigurationItems` and `ticketAdditionalContacts` use `{ mappingMode: 'defineBelow', value: null }` instead of `{}`.
- **Missing executor registration**: `expenseItemAttachment` added to `RESOURCE_EXECUTORS` in `tool/execute.ts`.
- **Department UI fixes**: `count` operation was missing from the dropdown; `update` operation referenced the wrong resource mapper name.
- **Holiday `delete` missing parent ID**: `holidaySetID` was not passed on delete operations.
- **`resourceTimeOffAdditional` get response shape**: Used `.item` (singular) instead of `.items` array from `QueryActionResult`, returning wrong data shape.
- **Opportunity `createIfNotExists` dedup**: Server-side dedup filter, `DEFAULT_DEDUP_FIELDS`, and `company_not_found` reason were incorrect.
- **`parentUrlSegment` entity metadata**: Added override field to `IEntityMetadata` for child entities with non-standard URL segment names (e.g. expense item attachments).

## [2.7.2] - 2026-04-02

### Fixed

- **Strip `Prompt__*` framework fields from execute() path**: Agent Tool Node v3 injects `$fromAI()`-generated keys like `Prompt__User_Message_` into `item.json`. The `supplyData()` → `func()` path was unaffected (Zod strips unknown keys), but the `execute()` path (Agent V3) passed raw `item.json` to the executor, causing `INVALID_WRITE_FIELDS` errors on write operations. Added `N8N_METADATA_PREFIXES = ['Prompt__']` with prefix-based stripping alongside the existing exact-match `N8N_METADATA_FIELDS`

## [2.7.1] - 2026-04-02

### Fixed

- **n8n 2.14.x AI tool execution compatibility**: Tool invocations through `execute()` were returning "This is an AI Tool node. Connect it to an AI Agent node to use it." instead of executing the operation. n8n 2.14.x routes AI tool calls through `execute()` with params in `item.json` (including `operation`) but without the `tool` field that older versions injected. The guard now detects tool calls via `operation` OR `tool` presence. Additionally, `execute()` now fetches field metadata for label resolution parity with `supplyData()`, includes `describeFields`/`listPicklistValues` in allowed operations, and passes field metadata to `executeAiTool()`

## [2.7.0] - 2026-04-02

### Changed

- **Proxy-based top-level runtime exports**: `runtime.ts` now exports `RuntimeDynamicStructuredTool` and `runtimeZod` as Proxy-wrapped top-level constants alongside the existing `getLazyRuntimeDST()` / `getLazyRuntimeZod()` lazy getters. The Proxy approach defers resolution identically (errors surface at invocation, not module load) but provides a cleaner import API — consumers use `new RuntimeDynamicStructuredTool(...)` directly instead of `new (getLazyRuntimeDST())(...)`

### Fixed

- **Proxy [[Construct]] compatibility**: The `RuntimeDynamicStructuredTool` Proxy target is `function () {}` (not `{}`). Per ECMAScript §10.5.13, a Proxy only has a `[[Construct]]` internal method if its target does — plain objects lack `[[Construct]]`, so `new Proxy({}, { construct… })` throws `TypeError: RuntimeDynamicStructuredTool is not a constructor` before the construct trap ever fires. The function target provides `[[Construct]]` so the Proxy's construct trap delegates correctly to n8n's resolved `DynamicStructuredTool` class
- **`NodeConnectionTypes` → `NodeConnectionType` enum**: Fixed build compatibility with n8n-workflow 1.70.0 — the old `NodeConnectionTypes` enum was removed. All three node files (`Autotask.node.ts`, `AutotaskAiTools.node.ts`, `AutotaskTrigger.node.ts`) now use the `NodeConnectionType` enum value import (e.g. `NodeConnectionType.Main`, `NodeConnectionType.AiTool`) instead of string literals with casts

## [2.6.1] - 2026-03-19

### Fixed

- **Lazy LangChain runtime initialisation**: Deferred `DynamicStructuredTool` and `zod` resolution from module load time to first `supplyData()` call. Previously, importing `runtime.ts` eagerly resolved `@langchain/classic/agents` at startup — if LangChain was unavailable (older n8n, missing AI features), the entire node package (including the standard Autotask and AutotaskTrigger nodes) was marked as errored in the n8n UI. Now only the AI Tools node fails gracefully when LangChain is absent.

## [2.6.0] - 2026-03-19

### Changed

- **Compound operations — `createIfNotExists`**: Added idempotent create-if-not-exists operations to 7 entities: `contractCharge`, `ticketCharge`, `projectCharge`, `configurationItems`, `timeEntry`, `contractService`, and `contract`. Each follows the find-parent → check-duplicates → resolve-references → create pattern with configurable dedup fields and `errorOnDuplicate` control. Outcomes: `created`, `skipped` (duplicate found), or entity-specific not-found (e.g. `contract_not_found`, `ticket_not_found`, `company_not_found`)
- **Charge family refactoring**: Extracted shared charge creation logic into `helpers/charge-creator-base.ts` — `contractCharge`, `ticketCharge`, and `projectCharge` now share ~90% of code via parameterised config
- **Dynamic dedup fields**: All `createIfNotExists` operations accept dynamic dedup field names via `rz.array(rz.string())` (AI tools) or multiOptions dropdown (standard node). Users call `describeFields` to discover valid field names.
- **Shared dedup utilities**: New `helpers/dedup-utils.ts` provides field-type-aware comparison (`compareDedupField`), date normalisation, quantity rounding, and response extraction helpers
- **New helper files**: `contract-charge-creator.ts` (refactored to shared base), `ticket-charge-creator.ts`, `project-charge-creator.ts`, `configuration-item-creator.ts`, `time-entry-creator.ts`, `contract-service-creator.ts`, `contract-creator.ts`
- **createIfNotExists aligned with create pattern**: All 7 `createIfNotExists` operations now use the same dynamic resourceMapper/entity-metadata for fields as the `create` operation — no hardcoded field definitions. Only `dedupFields` and `errorOnDuplicate` remain as operation-specific additions. Helper interfaces simplified to `{ createFields: Record<string, unknown>, dedupFields, errorOnDuplicate }` with `createFields` keys being API field names.
- **AI tools createIfNotExists schema**: Uses dynamic `writeFields` loop (same as create/update) instead of per-entity hardcoded Zod fields. Gains field validation (`validateWriteFields`) and label resolution (`resolveLabelsToIds`) — LLM can now pass human-readable names for picklist/reference fields.
- **AI tools field name change**: createIfNotExists schema now shows API field names (e.g., `name` instead of `chargeName`, `isBillableToCompany` instead of `isBillable`). This is consistent with the `create` operation schema.
- Removed `fieldNameToApiName` from `ChargeCreatorConfig` — no longer needed since `createFields` uses API field names directly
- Replaced 7 per-entity AI description functions with single generic `buildCreateIfNotExistsDescription`

### Fixed

- `createIfNotExists` now included in `isWriteOperation` checks in both `tool-executor.ts` and `resources/tool/execute.ts`
- `needsWriteFields` in `AutotaskAiTools.node.ts` now includes `createIfNotExists` so write field metadata is fetched for schema generation

## [2.5.2] - 2026-03-17

### Fixed

- Set `usableAsTool: false` on AutotaskTrigger node — trigger nodes don't support tool wrapping, `true` caused n8n to fail with "Unrecognized node type" at startup

## [2.5.1] - 2026-03-16

### Fixed

- Removed unnecessary `index.ts` from tsconfig include; dropped `DOM` lib; target lowered to `es2019` to match `@n8n/node-cli` template

## [2.5.0] - 2026-03-16

### Infrastructure

- Added n8n codex metadata to `AutotaskAiTools` node — registers it under the AI → Tools category so n8n's node panel correctly lists it alongside other AI tool nodes
- Migrated build tooling to `@n8n/node-cli` (`n8n-node build`/`lint`/`dev`), replacing gulp + rimraf
- Modernized ESLint from legacy `.eslintrc.js` to flat config (`eslint.config.mjs`) with ESLint 9
- Bumped TypeScript target from ES2019 to ES2022
- Removed 7 devDependencies (`@eslint/js`, `@typescript-eslint/*`, `eslint-plugin-n8n-nodes-base`, `globals`, `gulp`, `rimraf`), added `@n8n/node-cli`
- Added `typecheck`, `release`, `format:fix`, `build:watch` scripts
- Added `.prettierignore`

### Changed

- **AI Tools — Name-based label resolution for write operations:** Create and update operations now auto-resolve human-readable names to numeric IDs for picklist and reference fields. The LLM passes a string label in the *same field* that would normally take a numeric ID — e.g. `resourceID: "Will Spence"` instead of `resourceID: 29683`, or `status: "In Progress"` instead of `status: 5`. Resolution is transparent — successful responses include a `resolvedLabels` array showing each `{ field, from, to, method }` mapping. Ambiguous or unresolvable labels produce `resolutionWarnings`; partial/substring matches produce `pendingConfirmations` for LLM-driven user confirmation. Resolution is best-effort: numeric IDs still work as before, and if resolution fails the error is surfaced in `resolutionWarnings` and the raw value passes through to the API. Implementation: `resolveLabelsToIds()` in `helpers/label-resolution.ts` is called from `tool-executor.ts` after `validateWriteFields()` but before the `getNodeParameter` override, so resolved values flow into `fieldsToMap`, `bodyJson`, and `requestData`.
- **AI Tools — Label resolution for read filters:** `getMany`, `count`, `getPosted`, and `getUnposted` operations now auto-resolve human-readable names to numeric IDs for reference and picklist filter values. When `filter_field` is a reference or picklist field and `filter_value` is a non-numeric string, the tool resolves it before building the API filter — e.g. `filter_field='companyID', filter_value='Contoso'` auto-resolves to `companyID=42`. Uses the same two-pass active→all strategy and `pendingConfirmations` for ambiguous matches as write label resolution. Resolved labels appear in the response `resolvedLabels` array. Implementation: `resolveFilterLabelsToIds()` in `helpers/label-resolution.ts`, called from `tool-executor.ts` after `buildFilterFromParams()`.
- **AI Tools — Schema accepts string|number for picklist/reference fields:** Zod schemas for write operations now use `rz.union([rz.number(), rz.string()])` for fields where `field.isPickList || field.isReference` in `schema-generator.ts`. Without this, `rz.number()` schemas reject string labels before they reach the resolution layer. Non-picklist, non-reference number fields remain `rz.number()` only.
- **AI Tools — Required fields embedded in tool descriptions:** Create operation descriptions now include a compact required-fields summary with type info — reference fields show their target entity (e.g. `companyID (ref→Company)`), picklist fields with ≤10 values inline the options (e.g. `status (picklist: New|In Progress|Complete)`), larger picklists show count + hint. This eliminates the `describeFields` prerequisite call for 80%+ of create workflows.
- **AI Tools — Pagination via offset parameter:** List operations (`getMany`, `getPosted`, `getUnposted`) now accept an `offset` parameter to skip records. Response includes `offset`, `hasMore`, and `nextOffset` fields for pagination context. Pagination is limited to the first 100 records (`MAX_QUERY_LIMIT`); offset ≥ 100 returns an `INVALID_FILTER_CONSTRAINT` error directing the LLM to narrow filters instead.
- **AI Tools — Impersonation name→ID resolution:** The `impersonationResourceId` parameter now accepts a human-readable name or email address instead of requiring a numeric resource ID. String values are auto-resolved against the Resource entity using exact name match or email field match (`email`, `email2`, `email3`). Schema changed from `rz.number()` to `rz.union([rz.number(), rz.string()])`. Resolved values appear in `resolvedLabels`.
- **AI Tools — OR filter logic between filter pairs:** New `filter_logic` parameter for list operations accepts `'and'` (default) or `'or'` to control how the two filter triplets are combined. This eliminates the double-call pattern for compound queries like "tickets that are Open OR In Progress". Implementation adds `or` to `FilterOperators` and `FilterOperator` type; `tool-executor.ts` builds a pre-structured `{ op: 'or', items: [...] }` group directly, and `finalizeResourceMapperFilters()` in `helpers/filter.ts` wraps the top-level array with AND when multiple items exist.
- **AI Tools — Updated create/update/getAll descriptions:** Tool descriptions now inform the LLM that name-based resolution is available for picklist and reference fields (writes and read filters). The unified description summaries for create/update also mention the feature. Reference field descriptions in `buildFieldDescription()` include "accepts ID or name".
- **AI Tools — Label resolution: partial matches → pendingConfirmations:** Substring/partial matches for both picklist and reference fields are never auto-resolved. Instead, candidates are returned in a `pendingConfirmations` array (`PendingLabelConfirmation[]`) so the LLM can ask the user to confirm the correct match.
- **AI Tools — Label resolution: two-pass active→all for references:** Reference label resolution now searches active entities first, then falls back to all entities (including inactive) only when no match is found in the active set.
- **AI Tools — Label resolution: picklist cache:** `listPicklistValues()` results are cached per field within a single `resolveLabelsToIds()` call, avoiding redundant API calls.
- **AI Tools — Label resolution: infrastructure error classification:** Reference resolution errors are classified as `[INFRASTRUCTURE]` when the error message matches network/auth patterns (timeout, ECONNREFUSED, 401, 403, etc.), distinguishing transient failures from logic errors.

### Fixed

- **AI Tools — Double-offset bug in pagination:** The `offset` parameter was being sent to the API AND applied client-side, causing double-skip that returned empty or wrong records. Offset is now purely client-side as designed.
- **AI Tools — OR filter logic incorrectly folded recency filters:** When `filter_logic='or'` was used with `recency` or `since/until`, the recency date constraint was OR-grouped with user filters instead of being ANDed on top. Now user filters are wrapped in an OR group while recency filters are always ANDed externally.
- **AI Tools — `_logic` marker leaked into API payload:** The internal `_logic` filter marker was included in the `requestData` JSON sent to the API. Removed the marker approach entirely; OR grouping is now built as a proper nested filter structure before passing to downstream paths.
- **AI Tools — Filter mutation in `finalizeResourceMapperFilters`:** `delete fAny._logic` mutated the caller's original filter objects. Now shallow-copies each filter before stripping internal markers.
- **AI Tools — `searchByDomain` dropped multiple results:** When a domain search returned multiple companies, only the first was returned. Now returns `{ items, count }` when multiple matches exist.
- **AI Tools — Redundant API call in reference label resolution:** `helper.getValues(false)` was called twice when no exact match was found — once for the exact-match pass and again for the partial-match collection. Hoisted the variable to avoid the duplicate call in both `resolveLabelsToIds` and `resolveFilterLabelsToIds`.
- **AI Tools — Fragile pendingConfirmations dedup guard:** The "don't warn if pendingConfirmation already exists for this field" check used a last-element comparison instead of set membership, which could miss fields processed earlier. Now uses a `Set<string>` for reliable deduplication.
- **AI Tools — Offset beyond available records returned misleading "no results":** When `offset` exceeded the number of available records, the empty slice was treated as a filter mismatch, potentially causing LLM data fabrication. Now returns a clear `INVALID_FILTER_CONSTRAINT` error.
- **AI Tools — Recency + offset interaction undefined:** When recency was active, `offset` was silently ignored but `hasMore`/`nextOffset` still emitted misleading values. Now suppresses `hasMore`/`nextOffset` in recency mode and adds an explanatory note when offset is ignored.
- **AI Tools — `in`/`notIn` filter label resolution gap:** Array filter values on reference/picklist fields silently bypassed label resolution with no warning. Now emits a warning directing the LLM to use numeric IDs for array filter values.
- **AI Tools — `isLikelyId` accepted 0 and negative numbers:** `isLikelyId("0")` and `isLikelyId(0)` returned true, bypassing label resolution for invalid IDs. Now requires positive integers (>0).
- **AI Tools — `isLikelyId` rejects zero-padded strings:** The ID detection now uses a `parseInt` round-trip check, rejecting values like `"00123"` that look numeric but aren't valid IDs.
- **AI Tools — Label resolution silent catch replaced:** The bare `catch {}` around `resolveLabelsToIds()` in `tool-executor.ts` now captures and surfaces the error message as a `labelWarnings` entry, preventing silent failures.
- **AI Tools — Debug logging for unrecognized fields:** Fields not found in write metadata now produce a `console.debug` log with the field name and resource, aiding troubleshooting of schema mismatches.
- **AI Tools — Reference resolution Pass 2 skipped when active set had partial matches:** When looking up a reference label (e.g. `"John Smith"`), if the active entity set contained only partial matches (e.g. `"John Smithson"`), Pass 2 (all entities including inactive) was never reached — so an exact match against an inactive entity was missed. Both `resolveLabelsToIds` and `resolveFilterLabelsToIds` now always attempt Pass 2 when no exact match is found, regardless of active partial matches. Partial matches from both passes are merged and deduplicated in `pendingConfirmations`.
- **AI Tools — Picklist resolution missing try/catch in `resolveLabelsToIds`:** A network error on `listPicklistValues()` for one picklist field would abort resolution for ALL remaining fields. Now wrapped in try/catch matching the pattern already used in `resolveFilterLabelsToIds`.
- **AI Tools — Empty-string labels skipped in `resolveLabelsToIds`:** Whitespace-only values (e.g. `" "`) now skip resolution instead of attempting API lookups with an empty label. `resolveFilterLabelsToIds` already had this guard.
- **AI Tools — `hasMore` pagination used raw `params.limit` instead of capped limit:** When the LLM passed a limit above `MAX_QUERY_LIMIT` (100), `hasMore` was always `false` because it compared against the uncapped value. Now uses `getEffectiveLimit()` consistently.
- **AI Tools — Deduplicated `isLikelyId` utility:** Extracted `isLikelyId` to a shared module-level function, eliminating identical closures in `resolveLabelsToIds` and `resolveFilterLabelsToIds`.
- **AI Tools — Impersonation email matching only checked first email field:** The `??` chain (`email ?? email2 ?? email3`) short-circuits at the first non-null value, so `email2`/`email3` were never compared if `email` existed but didn't match. Now checks all three email fields independently.
- **AI Tools — Offset bounds check fired for `count` operations:** The offset cap (`>= 100`) check ran before operation routing, returning an inappropriate error for `count` which doesn't use offset. Now scoped to list-style operations only (`getMany`, `getPosted`, `getUnposted`).
- **AI Tools — `count` queryLimit inflated by offset:** When `offset > 0` was supplied alongside a `count` operation, the API received an unnecessarily large `limit`. Now offset inflation only applies to operations that use offset pagination.
- **AI Tools — `mapFilterOp` accepted `'and'`/`'or'` as field-level operators:** After adding `and`/`or` to `FilterOperators` for grouping, they were also accepted by `mapFilterOp` as valid field comparison operators. Now explicitly rejected with a helpful error directing to `filter_logic`.
- **AI Tools — `domainOperator` schema included `'like'`:** The `'like'` operator was in the Zod enum for `domainOperator` but bypassed `mapFilterOp` normalization. Removed from the AI schema since `'contains'` is the canonical equivalent.
- **AI Tools — Posted/unposted time entry descriptions missing OR and offset:** `getPosted`/`getUnposted` descriptions referenced "AND filters" only, not mentioning the new `filter_logic='or'` or `offset` pagination support.
- **AI Tools — Unresolved impersonation name leaked raw string to API:** When `impersonationResourceId` was a non-numeric string that failed name resolution, the raw string was passed through to `getOptionalImpersonationResourceId()` which threw a type error. The composed warning in `labelWarnings` was discarded and the LLM received a generic `API_ERROR`. Now returns `fallbackValue` (undefined) for unresolved non-numeric strings, allowing the operation to proceed without impersonation while surfacing the warning.
- **AI Tools — Impersonation resolution ran for all operations including reads:** The impersonation name→ID resolution block fetched the full active Resource entity list unconditionally, wasting an API call on read operations that don't use impersonation. Now gated to write operations only.
- **AI Tools — Filter label resolution missing "could not resolve" warnings:** `resolveFilterLabelsToIds` silently returned unresolved values when no exact or partial matches were found for both picklist and reference filter fields. The write-path equivalent (`resolveLabelsToIds`) correctly emitted warnings. Now produces `Could not resolve picklist/reference filter label` warnings.
- **AI Tools — Filter label resolution missing warning for reference fields without `referencesEntity`:** When a filter field was a reference type but had no `referencesEntity` metadata, `resolveFilterLabelsToIds` silently skipped it. Now emits a warning matching the write-path behavior.
- **AI Tools — Picklist resolution errors missing infrastructure classification:** Picklist `catch` blocks in both `resolveLabelsToIds` and `resolveFilterLabelsToIds` produced generic error messages without the `[INFRASTRUCTURE]` prefix used by reference resolution errors. Network/auth errors (timeout, ECONNREFUSED, 401, 403) during picklist resolution are now tagged consistently.
- **AI Tools — `filtersUsed` error context incomplete in no-results response:** The `formatNoResultsFound` context for empty `getMany`/`getPosted`/`getUnposted` results omitted `filter_value_2`, `filter_op`, `filter_op_2`, `filter_logic`, `since`, and `until`. Now includes all active filter parameters.
- **AI Tools — `buildRequiredFieldsSummary` showed raw type for picklists without `allowedValues`:** Required picklist fields with no inline `allowedValues` (e.g. large picklists) were labeled with their raw type (e.g. `integer`) instead of indicating they are a picklist. Now shows `(picklist — use listPicklistValues for options)`.
- **AI Tools — Lint: `let` → `const` for immutable array references:** `filterResolutions`, `filterWarnings`, `filterPendingConfirmations` in `tool-executor.ts` used `let` but were only mutated via `.push()`, not reassigned.
- **Lint compliance with `@n8n/node-cli` ESLint rules:** Resolved 951 lint errors/warnings introduced by the stricter `@n8n/eslint-plugin-community-nodes` ruleset. Added targeted ESLint overrides for `no-console` (server-side logging), `import-x/no-duplicates` (type-only vs value imports), `no-empty-object-type`, `no-unused-expressions`, and `no-deprecated-workflow-functions`. Added `icon` to credential class, `usableAsTool: true` to `AutotaskAiTools` and `AutotaskTrigger`, fixed company limit default (25→50) and description. Removed stale `eslint-disable` directives. Exported `MAX_OR_CONDITIONS`/`MAX_UDF_PER_QUERY` to fix unused-vars-as-type errors.

## [2.4.0] - 2026-03-13

### Changed

- **AI Tools — Result Envelope Standard:** All tool responses now use `SuccessEnvelope` / `ErrorEnvelope` with `schemaVersion: "1"`, enabling MCP clients and LLMs to reliably distinguish success from error and detect schema version changes. New `wrapSuccess()` / `wrapError()` factories and `ERROR_TYPES` named constants in `error-formatter.ts`.
- **AI Tools — `getMany` uses `items` instead of `results`:** List responses now return `{ items, count }` per envelope standard (was `{ results, count }`).
- **AI Tools — runtime.ts fail-fast:** `getRuntimeRequire()` now tries an `ANCHOR_CANDIDATES` array (`@langchain/classic/agents`, `langchain/agents`) and throws a diagnostic error listing all failed candidates instead of silently falling back to bundled `require`. This prevents hard-to-diagnose `instanceof` failures.

### Fixed

- **AI Tools — Write safety in execute() path:** The `execute()` method (Test Step / direct execution) now returns an explicit `WRITE_OPERATION_BLOCKED` error when a write operation is requested but not permitted, instead of silently falling back to a different operation.
- **AI Tools — Write safety in func() path:** The `func()` closure now checks for blocked write operations before returning `INVALID_OPERATION`, giving a specific `WRITE_OPERATION_BLOCKED` error with guidance.
- **AI Tools — Null guards for single-record operations:** `whoAmI`, `searchByDomain`, `slaHealthCheck`, `moveConfigurationItem`, `moveToCompany`, and `transferOwnership` now return `ENTITY_NOT_FOUND` errors instead of `{ result: null }`, preventing LLM data fabrication.
- **AI Tools — Default case in formatToolResponse:** Unknown operations now return a structured `INVALID_OPERATION` error instead of a bare array.
- **AI Tools — Delete description safety:** Added "ONLY on explicit user intent. Do not infer from context. Confirm ID is correct before proceeding." to delete operation descriptions.
- **AI Tools — Create/update description safety:** Added "Confirm field values with user before executing when acting autonomously." to create and update operation descriptions.

## [2.3.2] - 2026-03-13

### Fixed

- **Duplicate operations in Operation dropdown:** 'Get Entity Info', 'Get Field Info', and 'Get Many (Advanced)' appeared 4–7× for most resources, and 'Custom API Call' appeared 3×. Root cause: `addOperationsToResource` mutated shared module-level `*Fields` objects — `[...baseFields]` shallow-copies the array but shares the same property object references, so each `new Autotask()` call accumulated duplicate options into the original constants. Fixed by (a) cloning the operation property (index + spread) before mutating in `addOperationsToResource`, and (b) moving the node description to a module-level constant so `consolidateProperties` + all `addOperationsToResource` calls run exactly once per module load. The 'Custom API Call' ×3 issue is auto-fixed as a downstream consequence.

## [2.3.1] - 2026-03-13

### Fixed

- **AI Tools — field labels discarded in FieldMeta:** `aiHelper.ts` was setting `name: field.id` (camelCase) instead of `name: originalField?.label || field.id`. The Autotask API returns a human-readable `label` for every field (e.g. "Mobile Phone" for `mobilePhone`), but this was silently dropped. Now `FieldMeta.name` carries the label, which flows into every Zod `.describe()` call in the schema, giving the LLM semantic context for each field.
- **AI Tools — LLM omits optional fields it already has data for:** The `create` operation description in `buildUnifiedDescription` now includes: *"Populate every optional field for which you already have data — do not omit known information."* This addresses the pattern where the LLM only populates required fields despite having additional context.

## [2.3.0] - 2026-03-13

### Changed

- **AI Tools — unified single-tool-per-resource architecture (MCP queue-mode fix):** Each configured resource now exposes a single `DynamicStructuredTool` named `autotask_<resource>` (e.g. `autotask_ticket`) instead of N separate per-operation tools. The required `operation` field in the tool's schema routes to the correct handler. This fixes silent failures in n8n queue-mode MCP Trigger execution where the worker could not identify which sub-tool to invoke.
- **AI Tools — helper operations folded into unified tool (⚠️ breaking):** `describeFields` and `listPicklistValues` are now operations within the unified `autotask_<resource>` tool rather than separately-named tools (`autotask_<resource>_describeFields` / `autotask_<resource>_listPicklistValues`). They are always available regardless of the configured operations list. Update any hardcoded tool name references in MCP tool lists or saved workflows.
- **AI Tools — raw Zod schemas replace JSON schema normalisation:** Tool schemas are now passed as raw Zod instances to `DynamicStructuredTool`, fixing MCP Trigger's `schema.parseAsync()` path which previously silently failed when receiving a plain JSON object. `schema-normalizer.ts` has been removed.
- **AI Tools — `runtime.ts` for `instanceof` compatibility:** `DynamicStructuredTool` and Zod are now resolved from n8n's module tree via `createRequire`, anchored to `@langchain/classic/agents`. This ensures `instanceof` checks for both classes pass across bundled module copies in all n8n versions.

### Fixed

- **AI Tools — `operation` field leaked into API request bodies:** The `operation` parameter is now included in `N8N_METADATA_FIELDS` and stripped before routing to the executor. Previously, `operation: "create"` could reach API request bodies via the `execute()` code path.
- **AI Tools — `get` null response causes LLM hallucination:** A null/empty guard is now applied to `get` results. When the API returns HTTP 200 with a null or empty body (instead of 404), the tool returns a structured `ENTITY_NOT_FOUND` error rather than `{ result: null }`, which the LLM would otherwise interpret as success.
- **AI Tools — filtered `getMany` empty results trigger data fabrication:** When `getMany` with filters returns zero records, the tool now returns a structured `NO_RESULTS_FOUND` error with the filters used as context. Unfiltered empty results continue to return `{ results: [], count: 0 }`.

## [2.2.1] - 2026-03-09

### Fixed

- **Package — install fails with "Cannot find module @langchain/core/tools.cjs" (critical):** The top-level `import { DynamicStructuredTool } from '@langchain/core/tools'` and `import { toJsonSchema } from '@langchain/core/utils/json_schema'` compiled to synchronous `require()` calls that ran at package load time. In some n8n environments the resolved `@langchain/core` is ESM-only (no `.cjs` files), causing an immediate "Cannot find module" error that prevented the entire package — including the standard Autotask node — from loading. All three `@langchain/core` imports are now `import type` (type-only, no runtime require). The runtime values are acquired via lazy `require()` calls inside `supplyData()` / `buildHelperTools()` / `normaliseToolInputSchema()`, so they only execute when the AI Tools node is actually invoked by an agent, at which point n8n's CJS-compatible copy is used.
- **AI Tools — "Test step" in editor produces confusing errors:** `execute()` now returns a friendly stub (`"This is an AI Tool node. Connect it to an AI Agent node to use it."`) when no `tool` field is present in the input, instead of falling back to the first configured operation and likely throwing a missing-ID error.
- **AI Tools — `getById` description missing ID prerequisite guard:** `buildGetDescription` now explicitly states *"ONLY call this when you already have a numeric ID — never pass a name or text"* and names `autotask_<resource>_getMany` as the prerequisite lookup step. Previously the description omitted this guard, risking the LLM passing names instead of IDs.
- **AI Tools — `update` description missing ID prerequisite:** `buildUpdateDescription` now includes *"PREREQUISITE: you need the numeric ID"* with an explicit getMany lookup hint before calling update. Previously omitted, risking update-by-name attempts.
- **AI Tools — `delete` description uses generic tool names:** `buildDeleteDescription` now references the exact tool names (`autotask_<resource>_getMany` / `autotask_<resource>_getById`) in the confirmation-before-deletion guidance instead of the generic "getMany or get".

## [2.2.0] - 2026-03-09

### Fixed

- **AI Tools — toolkit compatibility with older n8n versions:** `StructuredToolkit` is now resolved from `n8n-core` with a try/catch fallback to `@langchain/classic/agents` `Toolkit`. Previously, if `n8n-core` did not export `StructuredToolkit` (n8n < 2.9), the node would throw at startup or be treated as an unnamed tool, producing *"multiple tools with the same name: 'undefined'"* when more than one toolkit node was connected.
- **AI Tools — n8n metadata fields contaminating API requests:** Framework-injected fields (`sessionId`, `action`, `chatInput`, `root`, `tool`, `toolName`, `toolCallId`) are now stripped from tool call parameters before routing. These could previously reach create/update request bodies, causing silent API errors.
- **AI Tools — `NodeConnectionType` value import breaks on some n8n versions:** `NodeConnectionType` is now imported as `import type` and the outputs array uses the string literal `'ai_tool' as NodeConnectionType`, matching the pattern required when `NodeConnectionType` is type-only in the host's `n8n-workflow` build.

### Changed

- **AI Tools — `get` tool renamed to `getById` (⚠️ breaking for existing workflows):** The `get` operation tool is now named `autotask_<resource>_getById` (e.g. `autotask_contact_getById`) instead of `autotask_<resource>_get`. This makes it unambiguous to the LLM that a numeric ID is required. A silent backward-compat alias (`autotask_<resource>_get`) is registered so existing workflows continue to function — it is intentionally undescribed so the LLM will not use it. **This alias will be removed in v3.0.0; update any hardcoded tool name references before then.**

## [2.1.2] - 2026-02-25

### Fixed

- **Trigger — webhook name exceeds 50-character API limit:** For entity types with long names (e.g. `ConfigurationItems`), the constructed webhook name could reach 53 characters, causing Autotask's API to reject activation with *"name must be less than or equal to 50 characters"*. The name is now capped at 50 characters via `.slice(0, 50)`. The stale-webhook cleanup prefix is unaffected — it is at most 45 characters for the longest entity type and always fits within the stored truncated name, so `beginsWith` cleanup continues to work correctly.

## [2.1.1] - 2026-02-20

### Fixed

- **Label resolution — ambiguous substring fallback causes wrong picklist/reference value selection (Issue #43):** When a user-supplied label did not exactly match a candidate (e.g. supplying `"Place Order"` when the stored label is `"4-Place Order"`), the previous `.includes()` fallback returned the first label containing the search string as a substring — which could be an entirely different option such as `"Place Order Waiting Payment"`. The fallback is now uniqueness-gated: a substring match is only accepted when exactly one candidate matches. If multiple candidates match, a descriptive warning is emitted listing the conflicting labels, and the field is left unresolved so the user can supply a more specific label. This fix applies to both picklist and reference field resolution.

## [2.1.0] - 2026-02-20

### Fixed

- **Company: Search by Domain — Limit field description and default:** Corrected the `Limit` field default from `50` to `25` to match `DEFAULT_DOMAIN_LIMIT` and the execute fallback. Updated the description to clarify that the limit controls the size of the embedded `results` array in the returned object, not the number of n8n output items.

### Changed

- **Remove `preinstall` lifecycle hook:** Dropped `"preinstall": "npx only-allow pnpm"` from `package.json`. The hook was intended to enforce pnpm usage in this repo but shipped in the published tarball, causing unnecessary latency or failures in restricted-network consumer environments where pnpm is not pre-resolved via npx.
- **Remove unused runtime dependencies:** Removed `chalk`, `pino`, and `pino-pretty` from `dependencies`. None of these packages were imported anywhere in the codebase; their presence added installation weight without benefit.
- **Bump `keyv` and `keyv-file`:** Updated `keyv` from `5.2.3` to `^5.6.0` and `keyv-file` from `5.1.1` to `^5.3.3`, picking up minor/patch improvements and switching from exact pins to caret specifiers to allow future patch updates.

## [2.0.7] - 2026-02-20

### Added

- **Company: Search by Domain — selectColumns / field selection support:** The `searchByDomain` operation now supports the same field-selection controls as `get` and `getMany`.
  - **Manual node:** A **Select Columns** multi-select dropdown (identical to the one on Get / Get Many) is now shown for the Search by Domain operation. Leave it empty to return all company fields; select specific columns to limit the response.
  - **Default behaviour — full entity returned:** Previously, each result contained only `id`, `companyName`, `matchedField`, `matchedValue`, and a single `website` convenience field. The default now returns the complete company entity (all fields), matching what a Get by ID would return.  `matchedField` and `matchedValue` are still always appended to each result as search metadata.
  - **AI Tool:** The `autotask_company_searchByDomain` tool schema gains a `fields` parameter (comma-separated field names) with the same semantics as `get`/`getMany`. Supplied field names are validated against the entity's field list before execution, returning a clear error with valid examples if an unknown field is specified. The tool description is updated to document this capability.

## [2.0.6] - 2026-02-19

### Fixed

- **Trigger — stale webhook detection & cleanup (Issue #27):** When a workflow is deactivated without a clean webhook deletion (network timeout, n8n crash, tunnel change), the next activation could silently reuse a webhook pointing to the wrong URL, or create a duplicate alongside the orphaned one. Two self-healing mechanisms are now in place:
  - **URL-mismatch detection in `checkExists()`:** After fetching the stored webhook from Autotask, the stored `webhookUrl` is compared against the node's current URL. If they differ, the stale webhook is deleted, static data is cleared, and `create()` is invoked to register a fresh webhook.
  - **Stale-webhook query in `create()`:** Before creating a new webhook, the node queries Autotask for any existing webhooks whose name matches the node-specific prefix (`n8n-{entityType}-{eventTypeCode}-{workflowId8}-{nodeId8}-`). Any matches are deleted before the new webhook is created. Query failure is non-fatal — creation proceeds regardless.
  - **Webhook naming now includes node ID:** The webhook name format is updated to `n8n-{entityType}-{eventTypeCode}-{workflowId8}-{nodeId8}-{timestamp}`, making it unique per node and preventing false-positive cleanup when two trigger nodes in the same workflow watch the same entity and events.

## [2.0.5] - 2026-02-19

### Fixed

- **Ticket / Ticket Note / Time Entry attachments — uploaded file corrupt or 1 KB:** `binaryItem.data` was used directly as the base64 payload, which is unreliable when n8n is configured with filesystem or S3 binary data storage (the field is empty or a storage reference in those modes). All three attachment `create` operations now use `this.helpers.getBinaryDataBuffer()` to retrieve the actual bytes, then convert to base64. The returned attachment `id` was also always `undefined` due to an incorrect response-type cast; corrected to `response.item.itemId`.

## [2.0.4] - 2026-02-17

### Fixed

- **Inactive contact/resource retry — new Autotask error format not recognised:** Changes to cover additional edge cases.

## [2.0.3] - 2026-02-17

### Fixed

- **Inactive contact/resource retry — new Autotask error format not recognised:** The inactive-entity retry mechanism (`withInactiveRefRetry`) failed silently when Autotask returned the newer error format `Reference value on field: contactID of type: Contact does not exist or is invalid.` instead of the previously observed `contactID: Value 12345 does not exist or is invalid`. The unified regex now handles both formats. Because the newer format omits the entity ID from the message, the request body (`fieldValues`) is now threaded through to all call sites so the ID can be resolved from the payload. Affected operations: create, update, contact move, work reassignment, and configuration item move.

## [2.0.2] - 2026-02-16

### Fixed

- **Get Many Advanced / Get Entity Info / Get Field Info — "Entity type not found in metadata":** `buildResourceToContextMap` was storing the `resourceKey` (e.g. `"configurationItems"`) as `entityType` instead of `entity.name` (e.g. `"ConfigurationItem"`). Because `getEntityMetadata` matches by name, any entity whose `resourceKey` differs from its camelCase name — including Configuration Items, Configuration Item Categories, Ticket Categories, Ticket Secondary Resources, and others — would throw `Invalid entity type: <resourceKey>. Entity type not found in metadata` for all three common operations. Regular Get Many was unaffected as it routes directly to a dedicated executor that never resolves entity types at runtime.


## [2.0.1] - 2026-02-16

### Changed

- **Impersonation on standard writes:** Added `Impersonation Resource ID` and `Proceed Without Impersonation If Denied` options to supported resources for standard create/update operations via the shared base operation path. Impersonation is off by default (blank ID), and strict mode is default (`Proceed Without Impersonation If Denied` defaults to off) for these standard write operations. AI Tools create/update schemas and descriptions now expose the same impersonation controls where supported.
- **Resource: Transfer Ownership:** Consolidated project/task options. Removed standalone "Include Tasks" and "Include Task Secondary Resources" toggles; tasks and task secondary resources are now controlled only via **Include Projects** and **Project Reassign Mode** (lead, tasks, and task secondary resources within projects). Added description to Include Projects. AI Tools transfer ownership schema updated to match.
- **Ticket Change Request Approval & Service Level Agreement Result:** Aligned with TicketNotes execution model. Removed dual-scope exception plumbing; both resources now use base operation classes for reads and common ops use root endpoints only. Ticket ID is required only for create/delete on Ticket Change Request Approval; Service Level Agreement ID parameter removed from Service Level Agreement Result.
- **AI Tools (Autotask AI Tools node):** Improved usability for date/time and recency:
  - Tool descriptions that reference date or time now include the **current UTC date-time** when tools were loaded, so the AI uses the real "now" instead of assuming its training cutoff. Applies to getMany, getPosted, getUnposted, count, create, and update operations.
  - **Recency vs since/until** behaviour is now explicit in both descriptions and schema: use **either** recency **or** since/until, not both; when since or until is set, recency is ignored (since/until take precedence). Preset windows (e.g. `last_7d`, `last_30d`) are for simple "last N days" queries; use since/until only for an explicit UTC range.
  - **Custom recency:** `recency` now accepts **last_Nd** with N from 1 to 365 (e.g. `last_5d`, `last_45d`) in addition to presets, so the AI can limit how far back to look and reduce result size.
  - Schema parameter descriptions for `recency`, `since`, and `until` direct the AI to use the current UTC reference from the tool description when interpreting dates.

### Fixed

- **Contact: Move to Company — note attachment copy silently skipped:** Attachment download response was cast as `{ items[] }` instead of the correct `{ item }` shape returned by single-entity GET endpoints; every note attachment was silently skipped regardless of options.
- **Contact: Move to Company — company notes query not scoped to source company:** `CompanyNotes/query/` was filtered only by `contactID`, pulling notes linked to that contact from any company in the tenant. Query now also filters by `companyID` of the source company. Dry-run note count query had the same missing scope and now uses the same compound filter.
- **Contact: Move to Company — audit note title:** Changed from "Contact Copied" to "Contact Transferred" on both source and destination audit notes.
- **Resource: Transfer Ownership — task secondary resources over-included:** When tasks were being transferred but none matched the configured filters, the secondary-resource filter short-circuited to include all task secondary resources for the source. Filter now correctly returns no rows when `includeTasks` is true but the task query is empty.
- **AI Tools — `dryRun` parameter ignored for move/transfer operations:** `dryRun` was hardcoded to `false` in the tool executor, so AI-supplied `dryRun: true` for `moveConfigurationItem` and `transferOwnership` silently executed the operation instead of returning a preview.
- **AI Tools — `proceedWithoutImpersonationIfDenied` default documented as `false` in create/update schemas:** Schema descriptions now consistently state `Default true`, matching the move and transfer operation schemas.
- **Ticket Change Request Approval — Ticket ID field not enforced in UI:** `ticketID` field was not marked `required: true`; the UI would allow submission without it, deferring the error to runtime.
- **Removed debug `console.log` from Ticket `getMany`** that logged filter details to stdout on every execution.
- **Date/time conversion direction reversed:** `convertValueToUTC` was converting UTC→local instead of local→UTC; outbound dates were offset in the wrong direction.
- **`||` masking `false`/`0` in UDF field mapping:** 10 boolean/numeric defaults in `mapUdfField` used `||` instead of `??`; fields with legitimate `false` or `0` values were silently overwritten.
- **AI Tools — case-insensitive filter operator rejected camelCase:** `mapFilterOp` lowered input but compared against original-case keys; `beginsWith`, `endsWith` etc. were invalid.
- **AI Tools — `exist`/`notExist` filters unusable:** Filter builder required a value for all operators; null-check operators now omit value.
- **AI Tools — count schema missing time parameters:** `recency`, `since`, `until` were absent from count operations; the AI could not count records in a time range.
- **Field validator never detected errors:** `validateFields` was synchronous; `await` on the returned Promise always evaluated truthy.
- **IncludeFields lost base fields:** `filter()` returned a new array, discarding fields pushed to the original reference inside the callback.
- **Webhook HMAC signature timing attack:** Replaced `===` string comparisons with `crypto.timingSafeEqual` at all three verification points.
- **Webhook 500 on mismatched entity/event type:** Threw `NodeOperationError` on non-matching events, causing Autotask retry storms; now returns empty workflow data.
- **Ticket Secondary Resource — missing `ticketID` for create/delete:** Parent endpoint requires ticket ID but the UI did not expose the field.
- **Malformed `continueOnFail` error objects in 9 resources:** `{ error: ..., json: {} }` placed the message outside `json`; n8n silently dropped it.
- **Webhook URL missing `/` separator:** Entity info URLs rendered as `/TicketsentityInformation/fields` instead of `/Tickets/entityInformation/fields`.
- **`REQUIRED_UPDATE_ID_FIELDS` key `'Charge'` matched no entity:** Changed to `'ProjectCharge'` to match the actual entity name.
- **Common operation fell through to resource switch:** Zero-result common ops continued into the resource-specific handler instead of returning.
- **DateTimeWrapper dropped time from zero-millisecond datetimes:** `10:30:00.000` was formatted as date-only; now checks all time components for midnight.
- **`includeInactive=true` sent invalid `eq null` filter:** Webhook resource query now sends an empty filter array when including inactive resources.
- **UDF flatten overwrote standard properties:** UDFs named `id`, `status` etc. now get a `udf_` prefix to avoid collisions.
- **GetManyAdvanced overwrote user IncludeFields:** `execute()` unconditionally reset IncludeFields already set by the user's advanced filter JSON.
- **Missing `await` on `processResponseDates` in create/update:** Response dates were never converted; the variable held a Promise instead of the result.
- **Contracts default operation was `create`:** Changed to `get`, consistent with all other resources.


## [2.0.0] - 2026-02-15

### Added

- **Autotask AI Tools**: Exposed `autotask_<resource>_describeFields` and `autotask_<resource>_listPicklistValues` tools in the main toolkit. The AI Agent can now find field names and picklist values without switching nodes.
- **Company: Search by Domain**: New operation to find companies by website or domain, available on both the main node and AI Tools. Accepts a domain or URL (normalises input), operator (eq, contains, beginsWith, endsWith), limit, and an option to search contact email addresses if no company is matched. Returns the most common company from matched contacts.
- **Ticket Category**: New resource with Get, Get Many, Update, and Count for managing ticket categories (defines groupings, display colours, default field values). Available in AI Tools.
- **Ticket Category Field Default**: New read-only child resource of Ticket Category supporting Get, Get Many, and Count to query default field values linked to categories. In AI Tools.
- **Ticket Change Request Approval**: New resource for ticket change request approvals. Supports root and ticket-child endpoints for Get, Get Many, Count, Create, and Delete. Available in AI Tools.
- **Ticket Secondary Resource**: New Ticket child resource with Get, Get Many, Count, Create, and Delete for managing secondary resource assignments. Available in AI Tools.
- **Project Task Secondary Resources**: New Task child resource with Get, Get Many, Count, Create, and Delete for managing secondary resource assignments on project tasks. Available in AI Tools.
- **Service Level Agreement Result**: New read-only resource for SLA results. Supports root and Service Level Agreement child scopes with Get, Get Many, and Count. In AI Tools.
- **Contact: Move to Company**: New operation to clone a contact to another company (all writable fields and UDFs), optionally copy CompanyNotes (with attachments) and ContactGroup memberships, leave configurable audit notes (links to source/destination contacts), and deactivate the source contact.
- **Ticket: SLA Health Check**: New operation combining Ticket and SLA Result data. Accepts ticket ID or number, returns milestone timings and hour-based health fields for first response, resolution plan, and resolution. Supports "Add Picklist Labels" and "Add Reference Labels". Available in AI Tools.
- **Configuration Item: Move Configuration Item**: New operation to clone a configuration item to another company, with options to copy UDFs, attachments, notes, and note attachments. Detects writable fields from the API. Supports dry runs, masking and oversize policies, partial-failure strategy, custom audit note templates (including deep links), source deactivation checks, and structured migration summary. Available in both the main node and AI Tools.
- **Impersonation for move operations**: Option to set Impersonation Resource ID for Contact Move to Company and Configuration Item Move Configuration Item. Records created during the move (contact, CI, notes, attachments) will be attributed to the specified resource via the `ImpersonationResourceId` header. Supported in both the main node UI and in AI Tools for `configurationItems.moveConfigurationItem`.
- **Appointment**: New resource with Get, Get Many, Count, Create, Update, and Delete for managing appointments (scheduled calendar work assigned to resources). Available in the main Autotask node.
- **Resource: Transfer Ownership**: New operation to transfer ownership and assignments from a source resource to a receiving resource. Supports companies, opportunities, tickets, tasks, projects, task secondary resources, service call ticket/task resource assignments, and appointments. Includes dry run, due-window presets (today through 30 days or custom), status filtering (default: exclude terminal statuses; optional allowlists), optional audit notes with template placeholders, and optional impersonation. Available in both the main node and AI Tools.

### Improved

- **UI performance**: Reduced duplicate node description properties, shrinking payload from 664.5 KB/1,335 properties to 219.9 KB/290 properties (67% smaller). Fixes UI freezes (10–30+ seconds) when editing Autotask nodes (see issue #22).
- **Inactive entity handling**: Centralised temporary activation pattern in `CreateOperation` and `UpdateOperation` base classes. Now, when a create or update fails due to a reference field (such as `contactID` or `createdByPersonID`) pointing to an inactive contact or resource, the node automatically activates the entity, retries, and then deactivates it. Previously, this was only applied to Company Notes; it now covers all entities. The individual `companyNoteInactiveContact` helper has been replaced with the shared `inactive-entity-activation` helper.


## [1.8.3] - 2026-02-14

### Fixed

- **Autotask AI Tools** — Fixed `ERR_INVALID_URL` crash by adding an `execute()` method so n8n 2.8+ no longer falls through to the declarative RoutingNode test path (which has no URL config).


## [1.8.2] - 2026-02-13

### Fixed

- **Autotask AI Tools** — Added URL validation and clearer `ERR_INVALID_URL` diagnostics when used as an AI Agent tool.


## [1.8.1] - 2026-02-13

### Fixed

- **Autotask AI Tools** — Fixed AI Agent crash (`Cannot set properties of undefined (setting 'strict')`) by returning tools via n8n-core's `StructuredToolkit` instead of a custom toolkit class, aligning with n8n's MCP Client Tool pattern.


## [1.8.0] - 2026-02-13

### Added
- **Autotask AI Tools node** — New `AutotaskAiTools` node that exposes Autotask operations as individual AI tools for n8n's AI Agent, following MCP-style patterns with one tool per operation. Each resource can expose multiple focused tools (get, getMany, create, update, delete, count) with resource-specific schemas.


## [1.7.0] - 2026-02-11

### Added
- Per-operation API response caching for Autotask `resource` get/whoAmI/getMany operations with configurable TTL, using versioned keys and centralised helper/registry for easy extension.
- Automatic retry handling for Autotask 429 (Too Many Requests) responses using exponential backoff with jitter and a 5 minute total wait cap, with clear error messaging when the limit is still exceeded after retries.

### Improved
- Rate limit tracking initialisation is now available from the main Autotask node via `initializeRateTracker`, with a cooldown guard to avoid excessive calls to the Autotask `ThresholdInformation` endpoint when many workflows execute concurrently.


## [1.6.2] - 2026-02-06

### Fixed

- **Company Notes (inactive contact)** — Temporary contact activation PATCH now sends `isActive` as integer `1`/`0` instead of boolean `true`/`false`, matching the Autotask Contacts entity field type and fixing 500 "Unexpected character encountered while parsing value: t" errors.

## [1.6.1] - 2026-02-06

### Fixed

- **Company Notes (inactive contact)** — Temporary contact activation/deactivation now PATCHes the Contact collection endpoint `Companies/{companyID}/Contacts/` with the contact id in the body. The Autotask API does not support PATCH on the individual contact URL (`Companies/{id}/Contacts/{contactId}/`), which was causing 405 Method Not Allowed.


## [1.6.0] - 2026-02-06

### Added

- **Company Notes: Automatic inactive contact handling** — When creating or updating a Company Note with a `contactID` that references an inactive contact, the node now automatically activates the contact, performs the operation, then deactivates the contact again. Previously the Autotask API would reject the request with "Reference value on field: contactID of type: Contact does not exist or is invalid". If the contact is already active and the error still occurs, the original error is re-thrown unchanged.


## [1.5.1] - 2026-02-06

### Fixed

- Fixed double trailing slash in child entity API URLs (e.g. `Companies/{id}/Notes//`) caused by `processEndpointPath` being called twice — once in URL builders and again in `autotaskApiRequest`. Made the function idempotent by stripping trailing slashes before processing.
- Fixed `body.id` sent as string `'0'` instead of number `0` for child entity create operations, matching the Autotask API's `long` datatype expectation.


## [1.5.0] - 2026-02-06

### Added

- **Time Entry: Get Posted / Get Unposted** — New operations on the Time Entry resource to list labour entries by posting status. Cross-references TimeEntries with BillingItems (type Labour and Labour Adjustment; Autotask has no posted-status field on TimeEntry). Reuses Get All, Max Records, picklist labels, reference labels, select columns, and flatten UDFs options.
- **Zone: Australia / New Zealand (Sydney — from 11 Mar 2026)** — New zone option (API: webservices29.autotask.net) for the Autotask AUS/NZ datacentre migration (11 March 2026). For this zone: User interface ww29.autotask.net; Data Warehouse reports29.autotask.net; Performance Analytics workbooks workbooks29.autotask.net.


## [1.4.5] - 2026-02-02

### Fixed

- Corrected AI Helper `describeResource` to use Autotask field metadata for `isPickList`, so boolean fields like `isBillableToCompany` are no longer treated as picklists, preventing spurious \"Only picklist fields have selectable values\" errors during create/update operations.


## [1.4.4] - 2026-01-26

### Fixed

- Fixed AI Helper `describeResource` to include all dependent picklist values (e.g., `subIssueType`) with their `parentValue` mappings, regardless of picklist size. Previously, picklists with >50 values were excluded. Also updated `listPicklistValues` and internal picklist helpers to preserve `parentValue` throughout the codebase, enabling proper parent-child relationships like Issue Type to Sub Issue Type.
- Fixed circular dependency causing node loading to hang by using dynamic imports for `FieldProcessor` in `output-mode.ts` and lazy initialisation of `GetManyOperation` in `value-helper.ts`, breaking the dependency cycle between output-mode → field-processor → entity-values → value-helper → get-many → output-mode.


## [1.4.3] - 2026-01-21

### Fixed
- Removed the `Values to Send` resource mapper UI from the Ticket History `getMany` operation, as TicketHistory queries are restricted by the Autotask API to a single `ticketID equals` filter and do not support selecting fields to send.

## [1.4.2] - 2026-01-21

### Fixed
- Restored User Defined Field (UDF) support in resource mapper and \"Select Columns Names or IDs\" for all UDF-capable entities (including Companies, Contacts, Contracts, Opportunities, Projects, Services, Subscriptions and Tasks) by correctly flagging them with `hasUserDefinedFields` in entity metadata, while keeping UDF loading disabled for entities that do not support it (e.g. attachment resources).


## [1.4.1] - 2026-01-10

### Added

- Added Time Entry Attachment resource for managing files attached to time entries.
- Time Entry Attachment resource supports: create, get many, count, download, and delete operations.


## [1.4.0] - 2026-01-10

### Added

- Added Ticket Attachment resource for managing files attached directly to tickets.
- Added Ticket Note Attachment resource for managing files attached to ticket notes.
- Both attachment resources support: create, get many, count, download, and delete operations.
- Shared attachment helper utilities (`helpers/attachment.ts`) for future attachment types.
- File size validation (6MB limit) for attachment uploads.

### Fixed

- Fixed multiple helpers attempting to fetch User Defined Fields (UDFs) for entities that don't support them (e.g. TicketAttachment), causing 404 errors. Affected: resource mapper, filter builder, AI helper, field processor, and body builder. All now check entity metadata before fetching UDF fields.

## [1.3.1] - 2025-12-14

### Fixed

- Fixed dry run option appearing for read operations (get, getMany, getManyAdvanced). Dry run now only appears for write operations (create, update, delete) as intended. Removed dry run handling from read operation classes since the option is not available for these operations.

## [1.3.0] - 2025-12-14

### Added

- Added dry run option for all write operations (create, update, delete). When enabled, returns a preview of the request that would be sent without making any changes to Autotask. Useful for testing and validation.

## [1.2.6] - 2025-11-23

### Fixed

- Fixed double throttling bug in rate limiter that was applying delays twice
- Fixed counter decrement logic in threshold sync to correctly track API usage
- Consolidated counter reset logic to prevent race conditions
- Improved rate limit handling: now waits for rolling 60-minute window to reset instead of just 5 seconds
- Added maximum wait timeout (10 minutes) to prevent infinite blocking when at rate limit
- Added specific error handling for 429 Too Many Requests responses with clear error messages

### Improved

- Enhanced rate limiting with proper wait-until-reset logic when limit is reached
- Added automatic API threshold syncing every 30 seconds during rate limit waits
- Improved documentation for rate limiting, thread limiting, and threshold information bypass


## [1.2.5] - 2025-11-06

### Fixed

- Prevent parent ID lookups failing in auto-map mode by passing parent ID directly from validated payload to URL builder for child entity create/update operations (affects Contact and other child resources). Also enforces strict typing on the override value.

## [1.2.4] - 2025-11-06

### Fixed

- Auto-map mode now uses incoming item data and ignores node mappings
- Includes all schema-matching fields (even if marked removed in UI)
- `bodyJson` still overrides auto-mapped values

## [1.2.3] - 2025-10-16

### Fixed

- Improved error logging to sanitise sensitive information in debug output



## [1.2.2] - 2025-10-04

### Fixed

- **Field mapping expression errors now properly fail the node**: Previously, expression errors (e.g., referencing unexecuted nodes) were silently caught and only logged to console, causing the node to show success in UI while sending empty API requests. Expression errors now correctly propagate to the UI with helpful error messages.

## [1.2.1] - 2025-09-16

### Added
- Added support for ContractExclusionSets entity with Create, Update, Delete, Get, GetMany, GetManyAdvanced, and Count operations for managing reusable sets of roles and work types that are excluded from contracts
- Enhanced field processing for Contract entities by whitelisting contractPeriodType and exclusionContractID fields for create operations despite being marked read-only

## [1.2.0] - 2025-09-16

### Added
- Added support for TicketCharges entity as a child resource of Tickets with Create, Update, Delete, Get, GetMany, GetManyAdvanced, and Count operations, where Update and Delete operations are only allowed when isBilled = false
- Added support for TicketChecklistItems entity as a child resource of Tickets with Create, Update, Delete, Get, GetMany, GetManyAdvanced, and Count operations for managing checklist items on Autotask tickets
- Added support for TicketChecklistLibraries entity as a child resource of Tickets with Create operation only, allowing all items from a checklist library to be added to a ticket (appends to existing checklist items)
- Added support for ChecklistLibraries entity as a standalone resource with Create, Update, Delete, Get, GetMany, GetManyAdvanced, and Count operations for managing modular checklist components that can be applied to tickets or tasks
- Added support for ChecklistLibraryChecklistItems entity as a child resource of ChecklistLibraries with Create, Update, Delete, Get, GetMany, GetManyAdvanced, and Count operations for managing individual checklist items within checklist library templates
- Added support for ClassificationIcons entity as a read-only standalone resource with Get, GetMany, GetManyAdvanced, and Count operations for querying classification icons used in Autotask for categorizing and visually identifying different types of items
- Added support for Tags entity as a standalone resource with Create, Update, Delete, Get, GetMany, GetManyAdvanced, and Count operations for managing ticket and article tags with unique label requirements and system tag protections
- Added support for TagGroups entity as a standalone resource with Create, Update, Delete, Get, GetMany, GetManyAdvanced, and Count operations for organizing tags into categories with unique labels, display colors, and system group protections
- Added support for TagAliases entity as a child resource of Tags with Create, Delete, Get, GetMany, GetManyAdvanced, and Count operations for managing alternative names for tags to improve searchability with unique Tag ID/Alias combinations

## [1.1.0] - 2025-09-03

### Added
- **Enhanced AI Tool Effectiveness**: Major improvements to Tool and AI Helper resources for n8n AI node compatibility
  - **Static Tool Surface**: Added `TOOL_OPERATION_OPTIONS` with all 100+ resource-operation combinations for immediate AI enumeration
  - **Capability Discovery**: New `listCapabilities` operation in AI Helper for comprehensive API introspection
  - **Proactive Validation**: Automatic parameter validation for create/update operations with helpful error guidance
  - **Safety Gates**: Configurable restrictions with `allowWriteOperations`, `allowDryRunForWrites`, and `allowedResourcesJson`
  - **Enhanced Hints**: Proactive parameter hints pointing to appropriate AI Helper functions
  - **AI Resource Discoverability**: Removed `displayOptions.show.resource` gating for Tool and AI Helper resources

### Changed
- **BREAKING: Tool Resource**: Redesigned with simple string/JSON parameters for AI Node compatibility
- **Tool > Execute safety gating**: Centralised enforcement for:
  - `Allow Write Operations` (default false) blocks create/update/delete unless explicitly enabled
  - `Allow Dry Run for Writes` (default true) permits dry-run previews when writes are blocked
  - `Allowed Resources (JSON)` restricts execution to an allow-list (case-insensitive)
  - `Dry Run` returns structured previews without calling the API

### Fixed
- **Delete dry-run behaviour**: 
  - Tool > Execute now returns a structured delete preview when `dryRun` is enabled instead of executing the request
  - Base delete operation respects `dryRun` and no longer issues DELETE requests when enabled
- **AI Helper resource picklists**: Fixed AI Helper resource name fields to display as proper dropdown picklists instead of empty autocomplete inputs by changing field type from 'string' to 'options'
- **AI Helper List Picklist Values**: Enhanced operation with parameter validation, improved UDF field detection, better error handling with helpful messages, and enriched response metadata including pagination info and field details
- **Fixed AI parameter isolation**: Prevented AI-specific `selectColumnsJson` parameter from interfering with regular resource mapper picklist loading
- **Resource Mapper Manual Mode**: Fixed auto-population of fields in "map each column manually" mode across all resources

## [0.9.9] - 2025-09-01

### Added
- Added support for Billing items resources
 - Invoice special endpoints:
   - Get PDF: download invoice as a PDF (`InvoicePDF`)
   - Get Markup (HTML): retrieve invoice markup (`InvoiceMarkupHtml`)
   - Get Markup (XML): retrieve invoice markup (`InvoiceMarkupXML`)
   - Exposed as new operations on the Invoice resource; responses are returned as binary data with `fileName` and `contentType` for downstream use


## [0.9.8] - 2025-08-29

### Added
- Added support for Subscription and Subscription Periods resources


## [0.9.7] - 2025-08-24

### Changed
- Updated AI Helper and Tool resources to better align with AI Agent node operational requirements
- Removed AI centric inputs from all resoruces other than AI Helper and Tool resource


## [0.9.6] - 2025-08-17

### Added
- **AI Agent-Friendly Improvements**: Comprehensive enhancements for AI/tool-calling systems including:
  - **AI Helper Resource**: New `aiHelper` resource with `describeResource`, `listPicklistValues`, and `validateParameters` operations for runtime introspection
  - **JSON Parameter Fallbacks**: `bodyJson` and `selectColumnsJson` parameters to override UI mappings with structured JSON input
  - **Output Modes**: `rawIds`, `idsAndLabels`, `labelsOnly` options for token-efficient responses  
  - **Dry-Run Support**: Request preview functionality across all operations without API execution
  - **Dynamic Dependency Discovery**: Automatic entity relationship mapping and field dependency detection
  - **JSON Schema Validation**: Immediate feedback on malformed JSON parameters
  - **Enhanced Error Hints**: Structured error responses with actionable suggestions for AI self-correction
  - **Agent Playbook Documentation**: Comprehensive guide for AI agent integration and best practices
  - **Label-to-ID Resolution on Writes**: `bodyJson` can now accept picklist/reference labels; values are pre-flight resolved to IDs using introspection and lookups
  - **Reference Alias Tolerance**: Improved reference detection to accept common variants/typos (e.g. `resrouce`, `assignedresource`, `accountManager`, `account_manager`) and map them correctly

### Changed
- **Consistent Output Shaping**: Applied `outputMode` processing to create/update responses for consistency with read operations
- **Agent Hints (Read Ops)**: Expanded agent-friendly hints in read paths (e.g. empty/invalid responses) to aid self-correction

## [0.9.5] - 2025-08-11

### Changed
- Resolved merge conflicts and bumped version to 0.9.5. Preserved all changes from 0.9.3 and 0.9.4.

## [0.9.4] - 2025-08-11

### Fixed
- Fixed a bug where Assets (Configurtion items) Webhook errored with "Invalid entity type. Received InstalledProduct, expected ConfigurationItems."

## [0.9.3] - 2025-08-07

### Added
- Added support for CompanySiteConfigurations endpoint support for:
  - **Update**: Modify site configuration settings and user-defined fields for customer companies
  - **Get**: Retrieve individual site configuration by ID
  - **Get Many**: Query multiple site configurations with filtering support
  - **Count**: Count site configurations matching specific criteria
  - **Entity Info**: Access field definitions and metadata
  - Full User-Defined Fields (UDF) support with Protected Data Permissions (DPP) compliance
  - Parent-child relationship support with Companies entity

## [0.9.2] - 2025-07-31

### Fixed
- Fixed a bug where UDFs selected in the resource mapper for `Get Many` and `Count` operations were not being correctly identified, causing API errors.

## [0.9.1] - 2025-07-23

### Changed
- Increased maximum page count from 50 to 1000
- Refactored pagination to use iterative loops instead of recursion for large data sets.

### Fixed

## [0.9.0] - 2025-07-10

### Fixed
- Enhanced date/time handling in Search Filter's Build and Dynamic Build operation, building on v0.8.9 fix: now thoroughly converts input and output dates consistently between timezones using credentials' configured timezone, ensuring all dates sent to Autotask API are in UTC as required.

## [0.8.9] - 2025-07-10

### Fixed
- Prevented double UTC conversion for date values in the Search Filter's Dynamic Build operation.

## [0.8.8] - 2025-07-05

### Changed
- Performance improvement for getMany operations: reference and picklist enrichment now fetches only required entities, not all.

## [0.8.7] - 2025-07-05
### Fixed
- Resolved an issue where reference fields were exclusively enriched from active records; now supports enrichment from inactive records when required. Additionally, ensured that display fields for inactive reference records are properly retrieved for accurate label generation (e.g., resource names instead of "Resource #ID") by ensuring correct ID type handling during lookup. Picklists continue to be populated from active records only.

## [0.8.5] - 2025-07-01
### Changed
- Performance: Continued UI-performance tuning for large workflows – the "Select Columns" dropdown now renders **only** the fields you pick (`showOnlySelected`) and includes in-dropdown search capabilities.  This further reduces DOM load and improves NDV responsiveness when hundreds of Autotask fields are available.

## [0.8.4] - 2025-06-30
### Changed
- Performance: Introduced provisional in-memory memoisation and pick-list trimming for the "Select Columns" dropdown as part of ongoing UI-performance tuning for larger workflows.

## [0.8.3] - 2025-06-29

### Added
- Added support for `Countries` entity to enable `CountryID` reference field enrichment.

### Changed
- Modified the display name format for several reference fields to provide a cleaner and more consistent UI:
  - **Resource**: Changed from `FirstName LastName [Email] [ID]` to `FirstName LastName`.
  - **Contact**: Changed from `FirstName LastName [Email]` to `FirstName LastName`.
  - **Ticket**: Changed from `TicketNumber - Title` to `Title [TicketNumber]`.

## [0.8.2] - 2025-05-24

### Fixed
- Fixed ID validation for get and delete operations: IDs of 0 are now accepted as valid values

## [0.8.1] - 2025-05-10

### Added
- Added support for ServiceCallTasks, ServiceCallTickets, ServiceCallTaskResources and ServiceCallTicketResources entities

## [0.8.0] - 2025-05-09

### Added
- Added support for Quotes, QuoteItems, QuoteLocations and QuoteTemplates entities

## [0.7.4] - 2025-04-21

### Added
- Added structured metadata to nodes for better categorisation

## [0.7.3] - 2025-04-18

### Fixed
- Fixed issue with custom URL not being used for pagination requests:
  - Modified request handling to use custom URL consistently for all API calls
  - Fixed pagination URLs to work properly with proxy/custom URL configurations
  - Ensures all requests in a paginated sequence use the same base URL

## [0.7.2] - 2025-04-17

### Fixed
- Updated documentation in README:
  - Corrected Advanced Example for Complex Filtering with Get Many Advanced operation

## [0.7.1] - 2025-04-17

### Changed
- Updated "Other (Use Zone Information API)" option in credentials to "Other (Custom URL)":
  - Modified the credential option to better reflect its actual functionality
  - The custom URL is now used directly without any zone lookup

## [0.7.0] - 2025-04-14

### Fixed
- Improved error handling to display specific API error messages in n8n UI:
  - Enhanced error extraction from API responses for all status codes

## [0.6.9] - 2025-04-13

### Added
- Enhanced Search Filter resource with new "Dynamic Build" operation:
  - Added entity-driven field selection workflow distinct from standard "Build" operation
  - Implemented dynamic field loading based on entity selection
  - Added UDF field support with clear type indicators

## [0.6.8] - 2025-04-12

### Fixed
- Improved API error handling:
  - Enhanced error messages to include complete API error context
  - Fixed issue where original API error details weren't displayed to users

## [0.6.7] - 2025-04-12

### Fixed
- Fixed UI field reloading when resource or operation changes:
  - Added loadOptionsDependsOn property to "Select Columns" option
  - Added loadOptionsDependsOn to "Add Picklist Labels" option
  - Added loadOptionsDependsOn to "Add Reference Labels" option
  - Added loadOptionsDependsOn to "Flatten User-Defined Fields" option
  - Added loadOptionsDependsOn to "Get All" (returnAll) option
  - Added loadOptionsDependsOn to "Max Records" option
  - Added loadOptionsDependsOn to Advanced Filter option
  - Ensures all fields properly refresh when resource or operation is changed

## [0.6.5] - 2025-04-11

### Added
- Added support for Roles entity
- Added support for ContractBillingRules entity
- Added support for ContractExclusionBillingCodes entity:
- Added support for ContractRoleCosts entity
- Added support for ContractExclusionRoles entity
- Added support for ContractExclusionSetExcludedRoles entity
- Added support for ContractExclusionSetExcludedWorkTypes entity
- Added support for ContractExclusionSets entity
- Added support for ContractRetainers entity
- Added support for ContractServiceAdjustments entity
- Added support for ContractServiceBundleAdjustments entity
- Added support for ContractServiceBundles entity
- Added support for ContractServiceBundleUnits entity
- Added support for ContractTicketPurchases entity
- Added support for DomainRegistrars entity
- Added support for Invoices entity
- Added support for ProductVendors entity
- Added support for NotificationHistory entity
- Added support for ContactGroups entity
- Added support for ContactGroupContacts entity


### Fixed
- Fixed issue with reference type fields not populating in resource mapper:
  - Modified FieldProcessor to properly handle reference field loading in resource mapper context
  - Ensures reference picklists are populated consistently like regular picklists
  - Improves field selection experience by showing all available reference values
  - Previously, reference fields appeared empty while regular picklists worked fine

## [0.6.4] - 2025-04-11

### Added
- Added support for ResourceRole entity:
  - Enables retrieval of department/role relationships, service desk queues, and service desk roles

## [0.6.3] - 2025-04-09

### Fixed
- Fixed DateTime handling in search filter operations:
  - Fixed issue where DateTime values with time components were being truncated to just date
  - Modified search filter builder to preserve time information when present in input
  - Now correctly formats DateTime values with full time components in filter conditions
  - Ensures DateTime filters with specific times (e.g., 2025-04-08T19:18:19.738-04:00) are processed correctly

## [0.6.2] - 2025-04-06

### Fixed
- Fixed webhook signature verification failing with non-English characters:
  - Enhanced Unicode character handling to properly escape all non-ASCII characters
  - Fixed webhook verification issues when payloads contain accented characters (é, è, etc.)
  - Added proper encoding of all Unicode characters to match Autotask's escaping format
  - Resolved signature validation failures with French and other non-English text content
  - Improved compatibility with international character sets in all webhook operations

## [0.6.1] - 2025-04-02

### Added
- Added support for Autotask API thread limiting with per-endpoint concurrency control
- Added warning notices about API limits in webhook configuration UI
- Improved webhook field and resource selection with API limit warnings

### Fixed
- Fixed thread tracking for API endpoints to respect Autotask's 3-thread limit per endpoint


## [0.5.9] - 2025-04-01

### Added
- Added API Threshold resource for checking API usage limits:
  - Added new 'API Threshold' resource with a single 'Get API Usage' operation
  - Provides information about current API usage, limits, and remaining requests
  - Returns usage statistics including:
    - Current usage count
    - Maximum threshold (limit)
    - Usage percentage
    - Usage level (Normal, Moderate, High, Critical)
    - Remaining available requests
    - Timeframe duration


## [0.5.8] - 2025-04-01

### Fixed
- Improved webhook creation error handling:
  - Added field/resource configuration retries (3 attempts with exponential backoff)
  - Fixed detection of field configuration failures
  - Implemented automatic cleanup of partial webhooks on failure
  - Enhanced error reporting and validation


## [0.5.7] - 2025-03-31

### Fixed
- Added version-aware caching to ensure cache invalidation on node updates


## [0.5.6] - 2025-03-30

### Fixed
- Fixed issue with webhook field configurations:
  - Resolved problem where fields selected in both Subscribed Fields and Always Display Fields were not configured correctly
  - Modified implementation to allow fields to have both isSubscribedField and isDisplayAlwaysField flags set to true
  - Updated field processing logic to handle fields that appear in both selection lists
  - Ensures all selected fields appear in the Autotask webhook configuration as expected
  - Improves consistency between n8n UI configuration and Autotask webhook settings

## [0.5.5] - 2025-03-29

### Fixed
- Fixed entity type handling in webhook processing:
  - Added missing entity type aliases for singular-to-plural mapping
  - Resolved "Invalid entity type. Received Ticket, expected Tickets" error
  - Added support for "Ticket", "Contact", "ConfigurationItem", and "TicketNote" to match their plural counterparts
  - Ensures consistent webhook handling across all entity types
  - Improves reliability for all webhook trigger operations

## [0.5.4] - 2025-03-28

### Added
- Added support for Ticket Webhook operations:
  - Added TicketWebhook entity and related entities to support webhook management
  - Implemented webhook resource operations for tickets:
    - Get webhook by ID
    - Get multiple webhooks
    - Delete webhooks
  - Added support for webhook field configuration and excluded resources
  - Follows the same pattern as other webhook-enabled entities (Company, Contact, etc.)
  - Enables real-time ticket event notifications through the AutotaskTrigger node

### Fixed
- Fixed issue with ticket webhook creation in AutotaskTrigger node
  - Resolved error "Invalid entity type. Received Ticket, expected Tickets"
  - Updated entity type validation to handle plural form correctly
  - Ensures webhook creation works consistently across all supported entities

## [0.5.3] - 2025-03-26

### Fixed
- Fixed issue with "Select Columns Names or IDs" option being ignored in get (get by ID) operations
  - Modified get operations to use query endpoint with ID filter when columns are selected
  - The fix ensures that column selection works properly across all get operations
  - This workaround addresses a limitation in the Autotask API where IncludeFields parameter is ignored in get-by-ID endpoint

## [0.5.2] - 2025-03-26

### Fixed
- Removed client-side filtering from all get operations when using IncludeFields parameter
  - Fixed issue where User Defined Fields (UDF) would not be properly returned in responses
  - Improved operation classes to rely solely on server-side filtering via API IncludeFields parameter
  - Optimised all get operations (Get, GetMany, GetManyAdvanced) for more reliable handling of UDF fields
  - Ensures all selected fields, including UDF fields, are properly included in API responses

### Added
- Added UDF flattening option for get operations
  - New "Flatten User-Defined Fields" toggle for get, getMany, and getManyAdvanced operations
  - When enabled, brings UDF fields up to the top level of each object for easier access
  - Makes UDFs directly accessible as top-level properties instead of being nested in the userDefinedFields array
  - Maintains original userDefinedFields array for backward compatibility

## [0.5.1] - 2025-03-25

### Added
- Added "Who Am I" operation to Resources entity
  - Retrieves the resource details of the API user specified in the node credentials
  - Extracts username from credentials email and queries matching resources
  - Supports standard options: Add Picklist Labels, Add Reference Labels, and Select Columns

## [0.5.0] - 2025-03-25

### Added
- Comprehensive webhook support:
  - Added AutotaskTrigger node for receiving webhook events
  - Added support for webhooks across all supported entities:
    - Company
    - Contact
    - Configuration Item
    - Ticket
    - Ticket Note
  - Added webhook resource operations for the supported entities:
    - Get webhook by ID
    - Get multiple webhooks
    - Delete webhooks
  - Implemented webhook field configuration for controlling payload contents
  - Added resource exclusion capabilities to filter webhook events
  - Added email notifications for webhook delivery failures
- Made resource descriptions more detailed with improved clarity and context

## [0.4.1] - 2025-03-21

### Added
- Added support for:
  - Surveys entity (https://ww1.autotask.net/help/DeveloperHelp/Content/APIs/REST/Entities/SurveysEntity.htm)
  - SurveyResults entity (https://ww1.autotask.net/help/DeveloperHelp/Content/APIs/REST/Entities/SurveyResultsEntity.htm)
  - ConfigurationItems entity (https://ww1.autotask.net/help/DeveloperHelp/Content/APIs/REST/Entities/ConfigurationItemsEntity.htm)
  - ConfigurationItemTypes entity (https://ww1.autotask.net/help/DeveloperHelp/Content/APIs/REST/Entities/ConfigurationItemTypesEntity.htm)
  - ConfigurationItemCategories entity (https://ww1.autotask.net/help/DeveloperHelp/Content/APIs/REST/Entities/ConfigurationItemCategoriesEntity.htm)
  - ConfigurationItemNotes entity (https://ww1.autotask.net/help/DeveloperHelp/Content/APIs/REST/Entities/ConfigurationItemNotesEntity.htm)
  - ConfigurationItemRelatedItems entity (https://ww1.autotask.net/help/DeveloperHelp/Content/APIs/REST/Entities/ConfigurationItemRelatedItemsEntity.htm)
  - ConfigurationItemDnsRecords entity (https://ww1.autotask.net/help/DeveloperHelp/Content/APIs/REST/Entities/ConfigurationItemDnsRecordsEntity.htm)
  - ConfigurationItemBillingProductAssociations entity (https://ww1.autotask.net/help/DeveloperHelp/Content/APIs/REST/Entities/ConfigurationItemBillingProductAssociationsEntity.htm)
  - ConfigurationItemCategoryUdfAssociations (https://ww1.autotask.net/help/DeveloperHelp/Content/APIs/REST/Entities/ConfigurationItemCategoryUdfAssociationsEntity.htm)
  - ConfigurationItemSslSubjectAlternativeName (https://ww1.autotask.net/help/DeveloperHelp/Content/APIs/REST/Entities/ConfigurationItemSslSubjectAlternativeNameEntity.htm)

## [0.4.0] - 2025-03-20

### Added
- Added support for ContractCharges entity (https://ww1.autotask.net/help/DeveloperHelp/Content/APIs/REST/Entities/ContractChargesEntity.htm)
- Added support for ContractMilestones entity (https://ww1.autotask.net/help/DeveloperHelp/Content/APIs/REST/Entities/ContractMilestonesEntity.htm)
- Added support for ContractNotes entity (https://ww1.autotask.net/help/DeveloperHelp/Content/APIs/REST/Entities/ContractNotesEntity.htm)
- Added support for ContractServices entity (https://ww1.autotask.net/help/DeveloperHelp/Content/APIs/REST/Entities/ContractServicesEntity.htm)
- Added support for ContractServiceUnits entity (https://ww1.autotask.net/help/DeveloperHelp/Content/APIs/REST/Entities/ContractServiceUnitsEntity.htm)
- Added support for ContractBlocks entity (https://ww1.autotask.net/help/DeveloperHelp/Content/APIs/REST/Entities/ContractBlocksEntity.htm)
- Added support for ContractBlockHourFactors entity (https://ww1.autotask.net/help/DeveloperHelp/Content/APIs/REST/Entities/ContractBlockHourFactorsEntity.htm)
- Added support for ContractRates entity (https://ww1.autotask.net/help/DeveloperHelp/Content/APIs/REST/Entities/ContractRatesEntity.htm)
- Added support for Services entity (https://ww1.autotask.net/help/DeveloperHelp/Content/APIs/REST/Entities/ServicesEntity.htm)


## [0.3.4] - 2025-03-19

### Changed
- Updated README to include comprehensive documentation for all features
  - Added new section on reference field enrichment
  - Added new section on column selection
  - Added new example for using column selection and reference labels together
  - Added missing resources to the supported resources list
  - Improved documentation for performance optimisation

## [0.3.3] - 2025-03-18

### Added
- Added column selection for get operations
  - New "Select Columns" option for get, getMany, and getManyAdvanced operations
  - Allows selection of specific fields to return in the response
  - Uses the same field definitions as the resource mapper
  - Improves performance by reducing response payload size
- Added reference field enrichment for get operations
  - New "Add Reference Labels" option for get, getMany, and getManyAdvanced operations
  - Automatically adds "_label" fields with human-readable values for all standard picklist fields
  - Works just like picklists but for references to other entities
  - Provides friendly names instead of just IDs for related entities
- Added date value type to search filter resource
  - Enhanced filtering capabilities by allowing date-based queries
  - Compatible with various date formats including ISO 8601
  - Automatically converts date inputs to Autotask API format
  - Added date picker UI for improved user experience

### Fixed
- Fixed issue where "Add Picklist Labels" and "Add Reference Labels" options didn't work when "Select Columns" was used
  - Label fields (_label suffix) are now included when their base field is selected
  - Added additional logging for troubleshooting column selection issues
  - Improved field filtering logic to maintain relationships between fields
- Date values in search filters now properly respect timezone settings from credentials
  - Fixed inconsistency where search filter dates were not being converted from local timezone to UTC
  - All date operations now consistently use the configured timezone
- Fixed date conversion issue in getManyAdvanced operation
  - Resolved a problem where date fields weren't being converted correctly when picklist labels were added
  - Modified both getManyAdvanced and getMany operations to ensure date conversion always happens
