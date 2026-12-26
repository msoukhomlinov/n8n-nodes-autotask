import type { FieldMeta } from '../helpers/aiHelper';
import { autotaskCredentialStore } from '../helpers/credential-store';
import { FilterOperators } from '../constants/filters';
import type { RuntimeZod } from './runtime';
import { IDENTIFIER_PAIR_OPERATIONS } from '../constants/resource-operations';
import { safeKeys, summariseFields, traceSchemaBuild } from './debug-trace';
import { getOperationMetadata, isWriteOperation } from './operation-metadata';
import { TYPED_REFERENCE_STRATEGIES } from '../helpers/typed-reference';
import { RESOURCES_WITH_PRIORITY, RESOURCES_WITH_TERMINAL_STATUS_EXCLUSION } from './resource-language';
import { isOperationImpersonationSupported } from '../helpers/impersonation';
import { READ_PARAM_DESC, fieldsDesc, filtersJsonDesc, returnAllDesc } from './read-param-descriptions';

/** Helper operations always present in the operation enum — not "real" data operations. */
const HELPER_TOOL_OPERATIONS = new Set(['describeFields', 'listPicklistValues', 'describeOperation']);

/** Picklist inlining threshold — at or below this count, inline all values; above, tell LLM to call listPicklistValues. */
const INLINE_PICKLIST_THRESHOLD = 4;

/** Anthropic API requires property keys to match this pattern. */
const VALID_SCHEMA_KEY = /^[a-zA-Z0-9_.-]{1,64}$/;
function isValidSchemaKey(key: string): boolean {
	return VALID_SCHEMA_KEY.test(key);
}

/**
 * Read a field's description across zod versions. v3 stores it in `_def.description`;
 * v4 exposes it via the public `.description` getter and its compatibility `_def` stub
 * only carries `type` — reading only `_def.description` lost delete-note appends on
 * zod v4 hosts (n8n >= 2.50.13, issue #162). Both versions expose the getter, so read
 * it first and keep the v3 internal as fallback.
 */
export function readFieldDescription(field: unknown): string {
	if (!field || typeof field !== 'object') return '';
	const rec = field as { description?: unknown; _def?: { description?: unknown } };
	if (typeof rec.description === 'string') return rec.description;
	if (typeof rec._def?.description === 'string') return rec._def.description;
	return '';
}

const READ_ONLY_SCHEMA_CACHE_MAX = 200;
const readOnlySchemaCache = new Map<string, unknown>();

/**
 * Write operations whose schema blocks insert the impersonationResourceId field
 * (create/update, moveConfigurationItem, moveToCompany, transferOwnership,
 * createIfNotExists). Single source of truth shared with description-builders:
 * the tool description may advertise the parameter ONLY when the unified schema
 * actually contains it (F3b fix — a read-only ops set never gets the field, so a
 * resource-level hint alone used to advertise a parameter the model cannot pass).
 */
export const IMPERSONATION_FIELD_WRITE_OPERATIONS = [
	'create',
	'update',
	'moveConfigurationItem',
	'moveToCompany',
	'transferOwnership',
	'createIfNotExists',
] as const;

export function schemaHasImpersonationField(
	operations: readonly string[],
	resource?: string,
): boolean {
	if (!IMPERSONATION_FIELD_WRITE_OPERATIONS.some((op) => operations.includes(op))) {
		return false;
	}
	// v2.29.0 (X9): the schema must not advertise impersonationResourceId for a
	// resource Autotask does not support impersonation on — the description side is
	// resource-gated (impersonation.ts), and a schema param the executor rejects is a
	// model trap (configurationItemTypes used to advertise it via the ops-only gate).
	// x4 (Codex P2): isOperationImpersonationSupported carries the
	// resource.transferOwnership op-scoped exemption (its reassignment sub-calls are
	// impersonation-capable even though /Resources/ itself is not).
	return isOperationImpersonationSupported(resource, operations);
}

/** Shared impersonationResourceId field description — used at all 5 schema insertion sites. */
const IMPERSONATION_RESOURCE_ID_DESCRIBE =
	'Resource ID, name, or email to impersonate for write attribution (auto-resolved).';

/** Shared proceedWithoutImpersonationIfDenied description — used at all 5 schema insertion sites. */
const IMPERSONATION_PROCEED_DESCRIBE =
	'If impersonation denied, retry without it (default true).';

function getSchemaFieldSignature(fields: FieldMeta[]): string {
	return fields
		.map((field) =>
			[
				field.id,
				field.type ?? '',
				field.required ? '1' : '0',
				field.udf ? '1' : '0',
				field.isPickList ? '1' : '0',
				field.isReference ? '1' : '0',
			].join(':'),
		)
		.sort()
		.join('|');
}

function getReadOnlySchemaCacheKey(resource: string, operations: string[], readFields: FieldMeta[]): string {
	const opSig = [...operations].sort().join(',');
	return `${resource}|${opSig}|${getSchemaFieldSignature(readFields)}`;
}

function setReadOnlySchemaCache(key: string, value: unknown): void {
	if (readOnlySchemaCache.size >= READ_ONLY_SCHEMA_CACHE_MAX) {
		const firstKey = readOnlySchemaCache.keys().next().value as string | undefined;
		if (firstKey) readOnlySchemaCache.delete(firstKey);
	}
	readOnlySchemaCache.set(key, value);
}

/**
 * Build a description string for a field, including picklist value hints when applicable.
 */
function buildFieldDescription(field: FieldMeta, prefix?: string): string {
	const parts: string[] = [];
	if (prefix) {
		parts.push(prefix);
	} else {
		parts.push(field.name);
	}
	if (field.required) {
		parts.push('(required)');
	}
	if (field.isPickList && field.allowedValues?.length) {
		if (field.allowedValues.length <= INLINE_PICKLIST_THRESHOLD) {
			const vals = field.allowedValues.map((v) => `${v.id}=${v.label}`).join(', ');
			parts.push(`[values: ${vals}]`);
		} else {
			parts.push(`[${field.allowedValues.length} values; use listPicklistValues]`);
		}
	}
	if (field.isReference && field.referencesEntity) {
		// Registry keys are lowercase; .toLowerCase() normalises referencesEntity (always lowercase from aiHelper, but defensive).
		const strategy = TYPED_REFERENCE_STRATEGIES[field.referencesEntity.toLowerCase()];
		if (strategy) {
			// Branch on numberPattern presence:
			// - ticket: has numberPattern → "ticketNumber e.g. T20240615.0674"
			// - project: no numberPattern (tenant-configurable) → "project number e.g. P20240615.0010"
			const numberClause = strategy.numberPattern
				? `${strategy.numberField} e.g. ${strategy.exampleValue}`
				: `${strategy.entityType} number e.g. ${strategy.exampleValue}`;
			parts.push(
				`(ref→${field.referencesEntity}: ID/name/${numberClause}; use ${strategy.companionFieldName})`,
			);
		} else {
			parts.push(`(ref→${field.referencesEntity}: ID or name)`);
		}
	}
	// Autotask string dataType maps to type 'string'; picklists map to 'options', so this
	// only fires for plain strings. Surfaces the per-field max length (issue #125) on the
	// schema property itself — the required-fields summary only covers required fields.
	if (field.type === 'string' && field.length) {
		parts.push(`[max ${field.length} chars]`);
	}
	return parts.join(' ');
}

/**
 * Map schema filter_op string to Autotask FilterOperators.
 */
export function mapFilterOp(op: string): string {
	const lower = op?.toLowerCase();
	if (lower === 'like') {
		return FilterOperators.contains;
	}
	// 'and'/'or' are grouping operators, not field-level comparison operators
	if (lower === 'and' || lower === 'or') {
		throw new Error(
			`'${op}' is a grouping operator and cannot be used as a filter_op. Use filter_logic='or' for OR queries between filter pairs.`,
		);
	}
	const validKeys = (Object.keys(FilterOperators) as string[]).filter(
		(k) => k !== 'and' && k !== 'or',
	);
	const matchedKey = validKeys.find((k) => k.toLowerCase() === lower);
	if (!matchedKey) {
		throw new Error(
			`Unsupported filter operator: '${op}'. Valid operators are: ${validKeys.join(', ')}`,
		);
	}
	return (FilterOperators as Record<string, string>)[matchedKey];
}

export function getRuntimeSchemaBuilders(rz: RuntimeZod) {
	// Enum constants using runtime zod (ensures instanceof checks pass in all n8n versions)
	const rFilterOpEnum = rz.enum([
		'eq',
		'noteq',
		'gt',
		'gte',
		'lt',
		'lte',
		'contains',
		'beginsWith',
		'endsWith',
		'exist',
		'notExist',
		'in',
		'notIn',
	]);
	// coerce.string (not plain string) so MCP/Copilot Studio-style clients that emit
	// JSON numbers (e.g. filter_value 0 for `companyID noteq 0`) aren't rejected —
	// matches the repo convention for any field compared against IDs.
	const rFilterValueSchema = rz.coerce.string().describe(READ_PARAM_DESC.filter_value);
	const rRecencySchema = rz.string().nullish().describe(READ_PARAM_DESC.recency);

	function buildUnifiedSchema(
		resource: string,
		operations: string[],
		readFields: FieldMeta[],
		writeFields: FieldMeta[],
	) {
		const operationMetadata = operations
			.map((operation) => getOperationMetadata(operation))
			.filter((metadata): metadata is NonNullable<typeof metadata> => metadata !== undefined);
		const shareSchema = writeFields.length === 0 && !autotaskCredentialStore.getStore();
		if (shareSchema) {
			const cacheKey = getReadOnlySchemaCacheKey(resource, operations, readFields);
			const cachedSchema = readOnlySchemaCache.get(cacheKey);
			if (cachedSchema) {
				traceSchemaBuild({
					phase: 'build-cache-hit',
					resource,
					summary: { cacheKey, strategy: 'read-only' },
				});
				return cachedSchema;
			}
		}

		traceSchemaBuild({
			phase: 'build-start',
			resource,
			summary: {
				operations,
				hasListFamilyOps: operations.some((op) =>
					getOperationMetadata(op)?.supportsFilters === true,
				),
				hasWriteFamilyOps: operations.some((op) => isWriteOperation(op)),
				hasIdentifierPairOps: Boolean(IDENTIFIER_PAIR_OPERATIONS[resource]),
				readFields: summariseFields(readFields),
				writeFields: summariseFields(writeFields),
			},
		});
		const allOps = [
			...new Set([...operations, 'describeFields', 'listPicklistValues', 'describeOperation']),
		] as [string, ...string[]];
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		const shape: Record<string, any> = {};

		const hasGetFamily = operationMetadata.some((metadata) =>
			['item', 'list', 'count'].includes(metadata.responseKind),
		);
		const hasListFamily = operationMetadata.some((metadata) => metadata.supportsFilters);
		const hasGet = operations.includes('get');
		const hasDeleteOp = operations.includes('delete');
		const hasUpdate = operations.includes('update');
		const hasCreate = operations.includes('create');
		const hasSlaHealthCheck = operations.includes('slaHealthCheck');
		const hasSummary = operations.includes('summary');
		const hasGetByCompanyAndStatus = operations.includes('getByCompanyAndStatus');
		const hasGetUnassigned = operations.includes('getUnassigned');
		const idPairConfig = IDENTIFIER_PAIR_OPERATIONS[resource];
		const idPairOps = idPairConfig
			? idPairConfig.operations.filter((op) => operations.includes(op))
			: [];
		const hasIdPairOps = idPairOps.length > 0;
		const hasGetFullDetail = operations.includes('getFullDetail');
		const fullDetailUsesIdPair = hasGetFullDetail
			&& !!idPairConfig
			&& idPairConfig.operations.includes('getFullDetail');
		const hasGetFullDetailIdOnly = hasGetFullDetail && !fullDetailUsesIdPair;

		// operation — required enum
		// NOTE: identifier-pair disambiguation lives on the id/altIdField descriptions,
		// not here. Runtime enforcement is via operation-contracts.ts xorGroups.
		const operationDesc = `Operation to perform. One of: ${allOps.join(', ')}`;
		shape.operation = rz.enum(allOps).describe(operationDesc);
		const hasSearchByIdentity = operations.includes('searchByIdentity');
		const hasSearchByDomain = operations.includes('searchByDomain');
		const hasMoveConfigItem = operations.includes('moveConfigurationItem');
		const hasMoveToCompany = operations.includes('moveToCompany');
		const hasTransferOwnership = operations.includes('transferOwnership');
		const hasApproveOrReject = operations.includes('approve') || operations.includes('reject');
		const hasReject = operations.includes('reject');
		const hasGetByResource = operations.includes('getByResource');
		const hasGetByYear = operations.includes('getByYear');

		// id — used by get, delete, update, identifier-pair ops (e.g. slaHealthCheck, summary), approve, reject, getFullDetail (id-only mode)
		if (hasGet || hasDeleteOp || hasUpdate || hasIdPairOps || hasApproveOrReject || hasGetFullDetailIdOnly) {
			const strictIdOps: string[] = [];
			if (hasGet) strictIdOps.push('get');
			if (hasDeleteOp) strictIdOps.push('delete');
			if (hasUpdate) strictIdOps.push('update');
			if (hasApproveOrReject) strictIdOps.push('approve', 'reject');
			if (hasGetFullDetailIdOnly) strictIdOps.push('getFullDetail');
			let idDesc = 'Numeric entity ID.';
			if (strictIdOps.length > 0) {
				idDesc += ` Required for: ${strictIdOps.join(', ')}.`;
			}
			if (hasIdPairOps && idPairConfig) {
				idDesc += ` Omit if using '${idPairConfig.altIdField}'.`;
			}
			shape.id = rz.coerce.string().nullish().describe(idDesc);
		}

		// resourceID — used by getByResource and getByYear (parent-path operations)
		if (hasGetByResource || hasGetByYear) {
			shape.resourceID = rz
				.coerce.string()
				.nullish()
				.describe(
					'Resource name, email, or numeric ID (auto-resolved). Required for getByResource and getByYear. ' +
					"For ticket.getByResource: searches primary (assignedResourceID) and/or secondary (TicketSecondaryResources) assignments per 'mode'.",
				);
		}

		// ticket.getByResource — mode field + list-family params (operation metadata marks supportsFilters:false so inject manually)
		if (hasGetByResource && resource === 'ticket') {
			if (!shape.mode) {
				shape.mode = rz
					.enum(['primary', 'secondary', 'both'])
					.nullish()
					.describe(
						"ticket.getByResource scope: 'primary' (assignedResourceID only), " +
						"'secondary' (TicketSecondaryResources only), or 'both' (default — deduplicated union, each ticket annotated with _matchedAs).",
					);
			}
			if (!shape.limit) {
				shape.limit = rz
					.number()
					.int()
					.min(1)
					.max(500)
					.nullish()
					.describe('Max records per branch (1-500, default 10). Combined merged result may exceed limit when mode=both.');
			}
			if (!shape.fields) {
				shape.fields = rz
					.string()
					.nullish()
					.describe(`Comma-separated field names to return. Omit for all. Call autotask_${resource} with operation 'describeFields' if unsure.`);
			}
			if (!shape.recency) shape.recency = rRecencySchema;
			if (!shape.since) {
				shape.since = rz.string().nullish().describe(READ_PARAM_DESC.since);
			}
			if (!shape.until) {
				shape.until = rz.string().nullish().describe(READ_PARAM_DESC.until);
			}
			if (!shape.excludeTerminalStatuses) {
				shape.excludeTerminalStatuses = rz
					.coerce.boolean()
					.nullish()
					.describe('Exclude terminal statuses Complete/Cancelled (default true). Set false to include closed tickets.');
			}
			if (!shape.returnAll) {
				shape.returnAll = rz
					.coerce.boolean()
					.nullish()
					.describe('Fetch all matching records per branch. Default false = up to limit.');
			}
		}

		// year — used by getByYear
		if (hasGetByYear) {
			shape.year = rz
				.number()
				.int()
				.nullish()
				.describe('Calendar year (e.g. 2024). Required for getByYear.');
		}

		// rejectReason — used only by reject
		if (hasReject) {
			shape.rejectReason = rz
				.string()
				.nullish()
				.describe(
					"Reason for rejecting the time off request. Required when rejectReasonPolicy='mandatory'.",
				);
			shape.rejectReasonPolicy = rz
				.enum(['optional', 'mandatory'])
				.nullish()
				.describe(
					"Reject-reason policy for reject operation. 'mandatory' requires rejectReason.",
				);
		}

		// globalNotesSearch — virtual resource, custom fields only, skip all standard filter blocks
		if (resource === 'globalNotesSearch') {
			if (operations.includes('searchNotes')) {
				shape['keyword'] = rz.string().nullish().describe(
					'Text to search note titles and bodies (contains match) across all 7 note types. At least one of keyword, since, or until is required.',
				);
				shape['since'] = rz.string().nullish().describe(
					'ISO-8601 datetime — notes with createDateTime >= this. At least one of keyword, since, or until is required.',
				);
				shape['until'] = rz.string().nullish().describe(
					'ISO-8601 datetime — notes with createDateTime <= this. At least one of keyword, since, or until is required.',
				);
				shape['limit'] = rz.number().int().min(1).max(25).nullish().describe(
					'Max results per note entity type (default 10, max 25). Total records = 7 × limit at most.',
				);
			}
			// Helper-op fields — describeFields/listPicklistValues/describeOperation are always
			// in the operation enum, so their supporting params must be in the schema or Zod
			// will strip them and the helpers will fail with missing-required-field errors.
			shape.mode = rz
				.enum(['read', 'write'])
				.nullish()
				.describe(
					"Field mode for describeFields: 'read' for get/getMany, 'write' for create/update.",
				);
			shape.fieldId = rz
				.string()
				.nullish()
				.describe('Field ID. Required for listPicklistValues.');
			shape.query = rz
				.string()
				.nullish()
				.describe(
					"Search term to filter picklist values — used ONLY with operation 'listPicklistValues'. It is NOT a full-text search on records; use filter fields (or filtersJson) on getMany/count instead.",
				);
			shape.page = rz
				.number()
				.nullish()
				.describe('Page for listPicklistValues (default 1).');
			// F3a fix: example is the first NON-helper op of the configured set —
			// a stale literal (e.g. 'create' on a read-only surface) baited models
			// into operations the tool cannot run.
			const exampleOp =
				operations.find((op) => !HELPER_TOOL_OPERATIONS.has(op)) ??
				operations[0] ??
				allOps[0];
			shape.targetOperation = rz
				.string()
				.nullish()
				.describe(
					`For describeOperation: the operation name to document (e.g. '${exampleOp}').`,
				);
			// strictObject (F1 fix): unknown keys must REJECT, not silently strip —
			// a wrong filter key stripped by a non-strict schema makes the call
			// "succeed" with unfiltered data reported as if filtered.
			return rz.strictObject(shape);
		}

		// fields — column selection
		if (hasGetFamily || hasCreate) {
			shape.fields = rz.string().nullish().describe(fieldsDesc());
		}

		// Filter fields for list operations
		const hasSearchByKeywordForListShared = operations.includes('searchByKeyword');
		if (hasListFamily || hasSearchByKeywordForListShared) {
			const fieldNames = readFields.filter((f) => !f.udf && isValidSchemaKey(f.id)).map((f) => f.id);
			const filterFieldPairClause =
				"Field to filter on. Provide filter_value with it (not needed when filter_op is 'exist'/'notExist'). For 'older than'/upper-bound date queries use a date field (createDate, lastActivityDate, dueDateTime) with filter_op='lt'.";
			const filterFieldDesc =
				`${filterFieldPairClause} Use operation 'describeFields' to see valid field names.`;
			shape.filter_field =
				fieldNames.length > 0
					? rz
							.enum(fieldNames as [string, ...string[]])
							.nullish()
							.describe(filterFieldPairClause)
					: rz.string().nullish().describe(filterFieldDesc);
			shape.filter_op = rFilterOpEnum.nullish().describe(READ_PARAM_DESC.filter_op);
			shape.filter_value = rFilterValueSchema.nullish();
			shape.filter_field_2 = rz.string().nullish().describe(READ_PARAM_DESC.filter_field_2);
			shape.filter_op_2 = rFilterOpEnum.nullish().describe(READ_PARAM_DESC.filter_op_2);
			shape.filter_value_2 = rFilterValueSchema.nullish().describe(READ_PARAM_DESC.filter_value_2);
			shape.filter_logic = rz.enum(['and', 'or']).nullish().describe(READ_PARAM_DESC.filter_logic);
			shape.limit = rz.number().int().min(1).max(500).nullish().describe(READ_PARAM_DESC.limit);
			shape.offset = rz.number().int().min(0).nullish().describe(READ_PARAM_DESC.offset);
			shape.recency = rRecencySchema;
			const dateFields = readFields
				.filter((f) => !f.udf && isValidSchemaKey(f.id) && f.type.toLowerCase().includes('date'))
				.map((f) => f.id);
			if (dateFields.length > 0) {
				shape.recency_field = rz
					.enum(dateFields as [string, ...string[]])
					.nullish()
					.describe(
						`Date/time field for recency/since/until. Available: ${dateFields.join(', ')}. Default: first available.`,
					);
			}
			shape.since = rz.string().nullish().describe(READ_PARAM_DESC.since);
			shape.until = rz.string().nullish().describe(READ_PARAM_DESC.until);
			shape.filtersJson = rz.string().nullish().describe(filtersJsonDesc());
			shape.returnAll = rz.coerce.boolean().nullish().describe(returnAllDesc());
			shape.outputMode = rz
				.enum(['idsAndLabels', 'rawIds'])
				.nullish()
				.describe(READ_PARAM_DESC.outputMode);

			// excludeTerminalStatuses — only for resources that have terminal status semantics
			if (
				RESOURCES_WITH_TERMINAL_STATUS_EXCLUSION.has(resource) &&
				['getMany', 'count', 'getPosted', 'getUnposted'].some((op) => operations.includes(op)) &&
				!shape.excludeTerminalStatuses
			) {
				shape.excludeTerminalStatuses = rz
					.preprocess(
						// rz.coerce.boolean() would coerce the string "false" to true (non-empty string);
						// mirror toBool()'s string/number semantics instead of raw JS truthiness.
						(val) => {
							if (typeof val === 'string') return val.toLowerCase() === 'true';
							if (typeof val === 'number') return val !== 0;
							return val;
						},
						rz.boolean(),
					)
					.nullish()
					.describe(
						'Exclude terminal statuses from results (default true). Set false only when user explicitly asks for completed, cancelled, or historical records.',
					);
			}
		}

		// searchByIdentity fields
		if (hasSearchByIdentity) {
			shape.companyName = rz
				.string()
				.nullish()
				.describe('Company name for contains matching and ranking.');
			shape.email = rz
				.string()
				.nullish()
				.describe('Email used to infer domain for matching.');
			shape.website = rz
				.string()
				.nullish()
				.describe('Website/domain used for primary domain matching.');
			shape.limit = rz
				.number()
				.int()
				.min(1)
				.max(100)
				.nullish()
				.describe('Max results (1-100, default 25).');
		}

		// searchByDomain fields
		if (hasSearchByDomain) {
			shape.domain = rz
				.string()
				.min(1)
				.nullish()
				.describe(
					"Domain to search. Prefer extracting domain from email/website first (e.g. email='user@domain.com' -> domain='domain.com'; website='https://www.domain.com/about' -> domain='domain.com'). Accepts bare domains or full URLs.",
				);
			shape.domainOperator = rz
				.enum(['eq', 'beginsWith', 'endsWith', 'contains'])
				.nullish()
				.describe(
					"Domain comparison operator (default 'contains'). When a domain is available, do domain matching first; avoid strict exact-name-only matching.",
				);
			// searchContactEmails intentionally NOT exposed to the AI schema.
			// The contact-email fallback is always on for AI calls (a public-domain
			// guard in the helper prevents over-matching consumer domains). Models
			// previously emitted searchContactEmails=false nondeterministically,
			// silently disabling the only match path for companies with no website
			// field. The manual node retains the toggle for human users.
			shape.limit = rz
				.number()
				.int()
				.min(1)
				.max(100)
				.nullish()
				.describe('Max results (1-100, default 25).');
		}

		// slaHealthCheck fields
		if (hasSlaHealthCheck) {
			shape.ticketFields = rz
				.string()
				.nullish()
				.describe('Comma-separated ticket fields to return.');
		}

		// summary fields
		if (hasSummary) {
			shape.includeRaw = rz
				.coerce.boolean()
				.nullish()
				.describe(
					'Include pre-alias-rename payload: labels/UDFs intact, raw changeInfoField{N} keys, no null filtering. Use _meta.aliasMap for changeInfo mapping.',
				);
			shape.summaryTextLimit = rz
				.number()
				.nullish()
				.describe(
					'Max characters for summary description/resolution fields (default 500; 0 = no limit).',
				);
			shape.includeChildCounts = rz
				.coerce.boolean()
				.nullish()
				.describe(
					'Include childCounts block (notes, time entries, attachments, etc.). Default false — adds parallel API calls.',
				);
		}

		// timeline fields
		const hasTimeline = operations.includes('timeline');
		if (hasTimeline) {
			if (!shape.since) {
				shape.since = rz
					.string()
					.nullish()
					.describe('ISO 8601 date — filter events on or after this date');
			}
			if (!shape.until) {
				shape.until = rz
					.string()
					.nullish()
					.describe('ISO 8601 date — filter events on or before this date');
			}
			shape.resourceId = rz
				.string()
				.nullish()
				.describe('Filter by resource name or numeric ID — applies to note author, time entry resource, history actor');
			shape.includeHistories = rz
				.coerce.boolean()
				.nullish()
				.describe('Include field-change audit history events (default false — can be high volume on active tickets)');
			shape.textLimit = rz
				.number()
				.nullish()
				.describe('Max characters for note/entry text fields (default 500; 0 = no limit)');
			if (!shape.limit) {
				shape.limit = rz
					.number()
					.nullish()
					.describe('Max events per entity type — notes, time entries, histories each capped independently (default 50)');
			}
		}

		// getByCompanyAndStatus / getUnassigned shared fields
		if (hasGetByCompanyAndStatus || hasGetUnassigned) {
			if (!shape.company) {
				shape.company = rz
					.string()
					.nullish()
					.describe(
						hasGetByCompanyAndStatus
							? 'Company name or numeric companyID (auto-resolved). Required for getByCompanyAndStatus; optional for other ops.'
							: 'Company name or numeric companyID (auto-resolved). Omit for all companies.',
					);
			}
			if (RESOURCES_WITH_PRIORITY.has(resource) && !shape.priority) {
				shape.priority = rz
					.string()
					.nullish()
					.describe('Priority picklist label or ID.');
			}
			if (hasGetByCompanyAndStatus && !shape.status) {
				shape.status = rz
					.string()
					.nullish()
					.describe('Status picklist label or ID. Omit for all statuses.');
			}
		}

		// getBySLAStatus fields
		const hasGetBySLAStatus = operations.includes('getBySLAStatus');
		if (hasGetBySLAStatus) {
			if (!shape.slaStatus) {
				shape.slaStatus = rz
					.enum(['breached', 'at_risk', 'compliant'])
					.nullish()
					.describe("Required for getBySLAStatus: 'breached' (SLA missed), 'at_risk' (within atRiskWindowHours of deadline), or 'compliant' (SLA met).");
			}
			if (!shape.atRiskWindowHours) {
				// v2.28.9 r9 (C4) + r10 (C5): numeric strings ('24') must parse on
				// BOTH execution paths (the execute() path safe-parses item.json
				// through this same shape — L2 strip variant — before any handler
				// code runs), but ONLY numeric strings: r9's rz.coerce.number()
				// also coerced other JSON types (true → 1, [24] → 24), silently
				// bypassing INVALID_INPUT. Preprocess converts numeric strings and
				// passes everything else through untouched, so the number schema
				// itself rejects booleans/arrays/objects and non-numeric strings
				// with a clean per-type error on both paths. nullish sits INSIDE
				// the preprocess (rz.preprocess(fn, rz.number().nullish())) so the
				// zts nullable fast-path fires on the plain inner ZodNumber and the
				// published JSON schema property stays byte-identical
				// ({"type":["number","null"]} — a .nullish() OUTSIDE the effect
				// would publish anyOf instead).
				shape.atRiskWindowHours = rz
					.preprocess(
						(v: unknown) =>
							typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v.trim()))
								? Number(v.trim())
								: v,
						rz.number().nullish(),
					)
					.describe('Hours before resolvedDueDateTime to consider a ticket at-risk (default 4, numeric strings accepted). Only applies when slaStatus=at_risk.');
			}
			if (!shape.company) {
				shape.company = rz
					.string()
					.nullish()
					.describe('Company name or numeric companyID (auto-resolved).');
			}
		}

		// countByPeriod fields
		const hasCountByPeriod = operations.includes('countByPeriod');
		if (hasCountByPeriod) {
			if (!shape.period) {
				shape.period = rz
					.enum(['today', 'this_week', 'last_7d', 'this_month', 'last_month', 'this_quarter', 'last_quarter', 'last_30d', 'last_90d'])
					.nullish()
					.describe('Required for countByPeriod: named period preset for createDate range.');
			}
			if (!shape.company) {
				shape.company = rz
					.string()
					.nullish()
					.describe('Company name or numeric companyID (auto-resolved).');
			}
			if (!shape.status) {
				shape.status = rz
					.string()
					.nullish()
					.describe('Status picklist label or ID.');
			}
			if (RESOURCES_WITH_PRIORITY.has(resource) && !shape.priority) {
				shape.priority = rz
					.string()
					.nullish()
					.describe('Priority picklist label or ID.');
			}
		}

		// getByAge fields
		const hasGetByAge = operations.includes('getByAge');
		if (hasGetByAge) {
			if (!shape.olderThanDays) {
				shape.olderThanDays = rz
					.number()
					.int()
					.min(1)
					.nullish()
					.describe('Required for getByAge: return records older than N days (e.g. 30 for records created more than 30 days ago). Positive integer.');
			}
			if (!shape.company) shape.company = rz.string().nullish().describe('Company name or companyID (auto-resolved).');
			if (!shape.status) shape.status = rz.string().nullish().describe('Status picklist label or ID (optional).');
			if (RESOURCES_WITH_PRIORITY.has(resource) && !shape.priority) shape.priority = rz.string().nullish().describe('Priority picklist label or ID (optional).');
		}

		// searchByKeyword fields
		const hasSearchByKeyword = operations.includes('searchByKeyword');
		if (hasSearchByKeyword) {
			if (!shape.keyword) {
				shape.keyword = rz
					.string()
					.min(1)
					.nullish()
					.describe(
						"Required for searchByKeyword: keyword to search. Matches title and description (always); TicketNotes.description if includeNotes=true; TimeEntries.summaryNotes if includeTimeEntries=true. Case-insensitive 'contains' match.",
					);
			}
			if (!shape.includeNotes) {
				shape.includeNotes = rz
					.coerce.boolean()
					.nullish()
					.describe(
						'When true, also search TicketNotes.description. Default false. Adds one parallel API call. Capped at 200 matched notes.',
					);
			}
			if (!shape.includeTimeEntries) {
				shape.includeTimeEntries = rz
					.coerce.boolean()
					.nullish()
					.describe(
						'When true, also search TimeEntries.summaryNotes. Default false. Adds one parallel API call. Capped at 200 matched time entries.',
					);
			}
		}

		// Identifier-pair altIdField (e.g. ticketNumber for slaHealthCheck + summary)
		if (hasIdPairOps && idPairConfig && !shape[idPairConfig.altIdField]) {
			shape[idPairConfig.altIdField] = rz
				.string()
				.nullish()
				.describe(
					`Alt identifier for ${idPairOps.join(', ')}. Format: ${idPairConfig.altIdFormat} (e.g. ${idPairConfig.altIdExample}). Supply EITHER this OR numeric 'id' — never both. Do not send id=null alongside this field.`,
				);
		}

		// create / update fields from metadata
		if (hasCreate || hasUpdate) {
			const hasUdfWriteFields = writeFields.some((f) => f.udf || !isValidSchemaKey(f.id));
			for (const field of writeFields) {
				if (field.id === 'id') continue;
				if (shape[field.id]) continue;
				if (!isValidSchemaKey(field.id)) continue;
				const desc = buildFieldDescription(field);
				// Picklist and reference fields accept string|number so the LLM can pass
				// human-readable labels (e.g. "Will Spence") which the executor auto-resolves to IDs.
				const needsLabelResolution = field.isPickList || field.isReference;
				const base = needsLabelResolution
					? rz.coerce.string()
					: field.type === 'number'
						? rz.number()
						: field.type === 'boolean'
							? rz.coerce.boolean()
							: rz.string();
				shape[field.id] = base.nullish().describe(desc);
			}
			if (hasUdfWriteFields && !shape.userDefinedFields) {
				shape.userDefinedFields = rz
					.string()
					.nullish()
					.describe(
						'JSON object of UDF field name → value pairs. ' +
						'Keys must exactly match UDF field names as returned by describeFields (mode=write). ' +
						'Example: {"Customer Size": "Enterprise", "Region": "APAC"}. ' +
						'For picklist UDFs use the picklist value ID (label resolution not supported for UDFs).',
					);
			}
			if (!shape.impersonationResourceId && schemaHasImpersonationField(operations, resource)) {
				shape.impersonationResourceId = rz
					.coerce.string()
					.nullish()
					.describe(IMPERSONATION_RESOURCE_ID_DESCRIBE);
				shape.proceedWithoutImpersonationIfDenied = rz
					.coerce.boolean()
					.nullish()
					.describe(IMPERSONATION_PROCEED_DESCRIBE);
			}
		}

		// v2.29.0 (Codex P1 on PR #148): the Autotask API exposes contact deletion
		// only via the company-scoped path (DELETE Companies/{companyID}/Contacts/{id});
		// without a companyID parameter DeleteOperation falls back to a flat endpoint
		// the API does not expose. Expose companyID (name or ID, auto-resolved) for
		// the contact delete operation.
		// R2 fix (C2): contact tools with create/update already have companyID from the
		// write-fields loop above, so the if-not-present guard could never fire there —
		// append the delete requirement to the existing field's description instead of
		// shadowing the field.
		if (resource === 'contact' && hasDeleteOp) {
			const contactDeleteRequirement =
				'Required to delete a contact (numeric company ID or company name; auto-resolved).';
			if (shape.companyID) {
				const existing = readFieldDescription(shape.companyID);
				shape.companyID = shape.companyID.describe(
					existing ? `${existing} ${contactDeleteRequirement}` : contactDeleteRequirement,
				);
			} else {
				// Delete-only contact tool: no write fields entered the shape.
				shape.companyID = rz
					.coerce.string()
					.nullish()
					.describe(
						`Company name or numeric companyID (auto-resolved). ${contactDeleteRequirement}`,
					);
			}
		}

		// v2.29.0 (PR #148 R2, C1c): the Autotask API exposes configuration item
		// related item deletion only via the parent-scoped route
		// (DELETE /V1.0/ConfigurationItems/{configurationItemID}/RelatedItems/{id});
		// without configurationItemID DeleteOperation falls back to a flat endpoint
		// the API does not expose. Expose configurationItemID (name or ID,
		// auto-resolved) for the delete operation — guarded by hasDeleteOp so
		// create/update-only tools are unaffected.
		// R2 fix (C1c): CIRI tools with create/update already have
		// configurationItemID from the write-fields loop above, so the
		// if-not-present guard could never fire there — append the delete
		// requirement to the existing field's description instead of shadowing
		// the field (mirrors the contact companyID block above).
		if (resource === 'configurationItemRelatedItem' && hasDeleteOp) {
			const ciriDeleteRequirement =
				'Required to delete a configuration item related item — the Autotask API only exposes deletion via the parent-scoped path (DELETE /V1.0/ConfigurationItems/{configurationItemID}/RelatedItems/{id}).';
			if (shape.configurationItemID) {
				const existing = readFieldDescription(shape.configurationItemID);
				shape.configurationItemID = shape.configurationItemID.describe(
					existing ? `${existing} ${ciriDeleteRequirement}` : ciriDeleteRequirement,
				);
			} else {
				// Delete-only CIRI tool: no write fields entered the shape.
				shape.configurationItemID = rz
					.coerce.string()
					.nullish()
					.describe(
						`Parent configuration item name or numeric configurationItemID (auto-resolved). ${ciriDeleteRequirement}`,
					);
			}
		}

		// moveConfigurationItem fields
		if (hasMoveConfigItem) {
			if (!shape.sourceConfigurationItemId)
				shape.sourceConfigurationItemId = rz
					.number()
					.int()
					.min(1)
					.nullish()
					.describe('Source configuration item ID to clone.');
			if (!shape.destinationCompanyId)
				shape.destinationCompanyId = rz
					.number()
					.int()
					.min(1)
					.nullish()
					.describe('Destination company ID.');
			shape.destinationCompanyLocationId = rz
				.number()
				.int()
				.min(1)
				.nullish()
				.describe('Destination company location ID.');
			shape.destinationContactId = rz
				.number()
				.int()
				.min(1)
				.nullish()
				.describe('Destination contact ID.');
			shape.copyUdfs = rz
				.coerce.boolean()
				.nullish()
				.describe('Copy user-defined fields (default true).');
			shape.copyAttachments = rz
				.coerce.boolean()
				.nullish()
				.describe('Copy CI attachments (default true).');
			shape.copyNotes = rz.coerce.boolean().nullish().describe('Copy notes (default true).');
			shape.copyNoteAttachments = rz
				.coerce.boolean()
				.nullish()
				.describe('Copy note attachments (default true).');
			shape.deactivateSource = rz
				.coerce.boolean()
				.nullish()
				.describe('Deactivate the source CI after safety checks (default true).');
			shape.idempotencyKey = rz.string().nullish().describe('Optional run key for traceability.');
			shape.includeMaskedUdfsPolicy = rz
				.enum(['omit', 'fail'])
				.nullish()
				.describe("How to handle masked UDFs: 'omit' (default) or 'fail'.");
			shape.attachmentOversizePolicy = rz
				.enum(['skip+note', 'fail'])
				.nullish()
				.describe("How to handle oversize attachments: 'skip+note' (default) or 'fail'.");
			shape.partialFailureStrategy = rz
				.enum(['deactivateDestination', 'leaveActiveWithNote'])
				.nullish()
				.describe(
					"How to handle partial failure after destination create: 'deactivateDestination' (default) or 'leaveActiveWithNote'.",
				);
			shape.retryMaxRetries = rz
				.number()
				.int()
				.min(0)
				.max(10)
				.nullish()
				.describe('Retry max attempts for transient errors (default 3).');
			shape.retryBaseDelayMs = rz
				.number()
				.int()
				.min(50)
				.max(60000)
				.nullish()
				.describe('Retry base delay in milliseconds (default 500).');
			shape.retryJitter = rz
				.coerce.boolean()
				.nullish()
				.describe('Use jitter in retry backoff (default true).');
			shape.throttleMaxBytesPer5Min = rz
				.number()
				.int()
				.min(1)
				.nullish()
				.describe('Upload throughput limit in bytes per 5 minutes (default 10000000).');
			shape.throttleMaxSingleFileBytes = rz
				.number()
				.int()
				.min(1)
				.nullish()
				.describe('Maximum attachment size per file in bytes (default 6291456).');
			if (!shape.impersonationResourceId && schemaHasImpersonationField(operations, resource)) {
				shape.impersonationResourceId = rz
					.coerce.string()
					.nullish()
					.describe(IMPERSONATION_RESOURCE_ID_DESCRIBE);
				shape.proceedWithoutImpersonationIfDenied = rz
					.coerce.boolean()
					.nullish()
					.describe(IMPERSONATION_PROCEED_DESCRIBE);
			}
		}

		// moveToCompany fields
		if (hasMoveToCompany) {
			if (!shape.sourceContactId)
				shape.sourceContactId = rz
					.number()
					.int()
					.min(1)
					.nullish()
					.describe('Source contact ID to move.');
			if (!shape.destinationCompanyId)
				shape.destinationCompanyId = rz
					.coerce.string()
					.nullish()
					.describe('Destination company for the cloned contact: numeric company ID, or the company name (auto-resolved to an ID before the move). A name matching multiple active companies is rejected — retry with the numeric company ID. Unresolvable names and inactive destinations fail closed.');
			shape.destinationCompanyLocationId = rz
				.number()
				.int()
				.min(1)
				.nullish()
				.describe('Destination company location ID.');
			shape.skipIfDuplicateEmailFound = rz
				.coerce.boolean()
				.nullish()
				.describe(
					'Skip the move when a duplicate email exists on the destination (default true).',
				);
			shape.copyContactGroups = rz
				.coerce.boolean()
				.nullish()
				.describe('Copy contact group memberships (default true).');
			shape.copyCompanyNotes = rz
				.coerce.boolean()
				.nullish()
				.describe('Copy company notes linked to the contact (default true).');
			shape.copyNoteAttachments = rz
				.coerce.boolean()
				.nullish()
				.describe('Copy attachments for copied notes (default true).');
			shape.sourceAuditNote = rz
				.string()
				.nullish()
				.describe('Audit note written to the source company context.');
			shape.destinationAuditNote = rz
				.string()
				.nullish()
				.describe('Audit note written to the destination company context.');
			if (!shape.impersonationResourceId && schemaHasImpersonationField(operations, resource)) {
				shape.impersonationResourceId = rz
					.coerce.string()
					.nullish()
					.describe(IMPERSONATION_RESOURCE_ID_DESCRIBE);
				shape.proceedWithoutImpersonationIfDenied = rz
					.coerce.boolean()
					.nullish()
					.describe(IMPERSONATION_PROCEED_DESCRIBE);
			}
		}

		// transferOwnership fields
		if (hasTransferOwnership) {
			if (!shape.sourceResourceId)
				shape.sourceResourceId = rz
					.number()
					.int()
					.min(1)
					.nullish()
					.describe('Source resource ID currently assigned to work. Can be inactive.');
			if (!shape.destinationResourceId)
				shape.destinationResourceId = rz
					.number()
					.int()
					.min(1)
					.nullish()
					.describe('Receiving resource ID. Must be active.');
			shape.includeTickets = rz
				.coerce.boolean()
				.nullish()
				.describe('Include tickets (default false).');
			shape.includeProjects = rz
				.coerce.boolean()
				.nullish()
				.describe('Include projects (default false).');
			shape.includeServiceCallAssignments = rz
				.coerce.boolean()
				.nullish()
				.describe('Reassign service call task/ticket resources (default false).');
			shape.includeAppointments = rz
				.coerce.boolean()
				.nullish()
				.describe('Reassign appointments (default false).');
			shape.includeCompanies = rz
				.coerce.boolean()
				.nullish()
				.describe('Transfer companies owned by the source resource (default false).');
			shape.companyIdAllowlist = rz
				.string()
				.nullish()
				.describe(
					'Comma-separated company IDs to scope the transfer. Applies only when includeCompanies=true.',
				);
			shape.includeOpportunities = rz
				.coerce.boolean()
				.nullish()
				.describe(
					'Transfer opportunities owned by the source resource (default false).',
				);
			shape.dueWindowPreset = rz
				.enum([
					'today',
					'tomorrow',
					'plus2Days',
					'plus3Days',
					'plus4Days',
					'plus5Days',
					'plus7Days',
					'plus14Days',
					'plus30Days',
					'custom',
				])
				.nullish()
				.describe("Due window preset. Use 'custom' with dueBeforeCustom.");
			shape.dueBeforeCustom = rz
				.string()
				.nullish()
				.describe(
					"Required when dueWindowPreset is 'custom'. Accepts YYYY-MM-DD or ISO-8601 datetime.",
				);
			shape.onlyOpenActive = rz
				.coerce.boolean()
				.nullish()
				.describe('When true, excludes terminal statuses (default true).');
			shape.includeItemsWithNoDueDate = rz
				.coerce.boolean()
				.nullish()
				.describe(
					'Include items with no due date (default true, unless a due window is set).',
				);
			shape.ticketAssignmentMode = rz
				.enum(['primaryOnly', 'primaryAndSecondary'])
				.nullish()
				.describe('Ticket assignment scope (default primaryOnly).');
			shape.projectReassignMode = rz
				.enum([
					'leadOnly',
					'leadAndTasks',
					'leadTasksAndSecondary',
					'tasksOnly',
					'tasksAndSecondary',
				])
				.nullish()
				.describe('Project reassignment scope (default leadAndTasks).');
			shape.maxItemsPerEntity = rz
				.number()
				.int()
				.min(1)
				.max(10000)
				.nullish()
				.describe('Safety cap per entity type (default 500).');
			shape.maxCompanies = rz
				.number()
				.int()
				.min(1)
				.max(10000)
				.nullish()
				.describe('Safety cap for companies (default 500).');
			shape.statusAllowlistByLabel = rz
				.string()
				.nullish()
				.describe(
					'Comma-separated status labels to allow. Ignored when statusAllowlistByValue is set. Supply only one of the two.',
				);
			shape.statusAllowlistByValue = rz
				.string()
				.nullish()
				.describe(
					'Comma-separated status IDs to allow. Takes precedence — when set, statusAllowlistByLabel is ignored. Supply only one of the two.',
				);
			shape.addAuditNotes = rz
				.coerce.boolean()
				.nullish()
				.describe('Create per-entity audit notes (default false).');
			shape.auditNoteTemplate = rz
				.string()
				.nullish()
				.describe(
					'Audit note template with placeholders: {sourceResourceName}, {sourceResourceId}, {destinationResourceName}, {destinationResourceId}, {date}, {entityType}, {entityId}.',
				);
			if (!shape.impersonationResourceId && schemaHasImpersonationField(operations, resource)) {
				shape.impersonationResourceId = rz
					.coerce.string()
					.nullish()
					.describe(IMPERSONATION_RESOURCE_ID_DESCRIBE);
				shape.proceedWithoutImpersonationIfDenied = rz
					.coerce.boolean()
					.nullish()
					.describe(IMPERSONATION_PROCEED_DESCRIBE);
			}
		}

		// getAvailableRoles fields
		if (operations.includes('getAvailableRoles')) {
			if (!shape.resourceID) {
				shape.resourceID = rz.coerce.string().nullish().describe(
					'Resource (technician) ID or name to find available roles for. Required for getAvailableRoles.'
				);
			}
			if (!shape.ticketID) {
				shape.ticketID = rz.coerce.string().nullish().describe(
					'Ticket ID. If provided, derives queueID and contractID from the ticket automatically.'
				);
			}
			if (!shape.queueID) {
				shape.queueID = rz.coerce.string().nullish().describe(
					'Queue ID to filter roles by. Use when ticketID is not available.'
				);
			}
			if (!shape.contractID) {
				shape.contractID = rz.coerce.string().nullish().describe(
					'Contract ID to apply exclusion rules. If ticketID is provided this is derived automatically.'
				);
			}
		}

		// createIfNotExists — reuse dynamic writeFields + add dedup/error fields
		const hasCreateIfNotExists = operations.includes('createIfNotExists');
		if (hasCreateIfNotExists) {
			// If create/update already ran, writeFields are already in shape.
			// Otherwise, populate them now using the same dynamic loop.
			if (!hasCreate && !hasUpdate) {
				const hasUdfWriteFieldsCIN = writeFields.some((f) => f.udf || !isValidSchemaKey(f.id));
				for (const field of writeFields) {
					if (field.id === 'id') continue;
					if (shape[field.id]) continue;
					if (!isValidSchemaKey(field.id)) continue;
					const desc = buildFieldDescription(field);
					const needsLabelResolution = field.isPickList || field.isReference;
					const base = needsLabelResolution
						? rz.coerce.string()
						: field.type === 'number'
							? rz.number()
							: field.type === 'boolean'
								? rz.coerce.boolean()
								: rz.string();
					shape[field.id] = base.nullish().describe(desc);
				}
				if (hasUdfWriteFieldsCIN && !shape.userDefinedFields) {
					shape.userDefinedFields = rz
						.string()
						.nullish()
						.describe(
							'JSON object of UDF field name → value pairs. ' +
							'Keys must exactly match UDF field names as returned by describeFields (mode=write). ' +
							'Example: {"Customer Size": "Enterprise", "Region": "APAC"}. ' +
							'For picklist UDFs use the picklist value ID (label resolution not supported for UDFs).',
						);
				}
			}
			// createIfNotExists-specific fields
			if (!shape.dedupFields)
				shape.dedupFields = rz
					.array(rz.string())
					.nullish()
					.describe(
						'Field names for duplicate detection (use describeFields to discover). Empty = always create.',
					);
			if (!shape.updateFields)
				shape.updateFields = rz
					.array(rz.string())
					.nullish()
					.describe(
						'Field names to update if a duplicate differs from the target. Empty = skip update. Ignored when errorOnDuplicate is true.',
					);
			if (!shape.errorOnDuplicate)
				shape.errorOnDuplicate = rz
					.coerce.boolean()
					.nullish()
					.describe(
						"If true, error on duplicate instead of returning outcome: skipped. Default false.",
					);
			if (!shape.impersonationResourceId && schemaHasImpersonationField(operations, resource)) {
				shape.impersonationResourceId = rz
					.coerce.string()
					.nullish()
					.describe(IMPERSONATION_RESOURCE_ID_DESCRIBE);
				shape.proceedWithoutImpersonationIfDenied = rz
					.coerce.boolean()
					.nullish()
					.describe(IMPERSONATION_PROCEED_DESCRIBE);
			}
		}

		// describeFields fields
		shape.mode = rz
			.enum(['read', 'write'])
			.nullish()
			.describe(
				"Field mode for describeFields: 'read' for get/getMany, 'write' for create/update.",
			);

		// listPicklistValues fields
		shape.fieldId = rz
			.string()
			.nullish()
			.describe(
				'Field ID. Required for listPicklistValues.',
			);
		shape.query = rz
			.string()
			.nullish()
			.describe(
				"Search term to filter picklist values — used ONLY with operation 'listPicklistValues'. It is NOT a full-text search on records; use filter fields (or filtersJson) on getMany/count instead.",
			);
		if (!shape.limit) {
			shape.limit = rz
				.number()
				.nullish()
				.describe('Max results (used by listPicklistValues for pagination, default 50).');
		}
		shape.page = rz
			.number()
			.nullish()
			.describe('Page for listPicklistValues (default 1).');
		// F3a fix: example is the first NON-helper op of the configured set — a
		// stale literal (e.g. 'create') is never valid on a read-only surface and
		// baited models into operations the tool cannot run.
		const exampleOp =
			operations.find((op) => !HELPER_TOOL_OPERATIONS.has(op)) ??
			operations[0] ??
			allOps[0];
		shape.targetOperation = rz
			.string()
			.nullish()
			.describe(
				`For describeOperation: the operation name to document (e.g. '${exampleOp}').`,
			);

		// Typed-reference companion fields (ticketLookupField, projectLookupField, …).
		// Emitted outside the hasCreate||hasUpdate block so they are available on
		// read-only tools too — the filter path uses them on getMany.
		const allFields = [...writeFields, ...readFields];
		for (const strategy of Object.values(TYPED_REFERENCE_STRATEGIES)) {
			const hasMatchingField = allFields.some(
				(f) =>
					f.isReference &&
					f.referencesEntity?.toLowerCase() === strategy.entityType,
			);
			if (!hasMatchingField) continue;
			if (strategy.companionFieldName in shape) continue; // de-dup guard
			shape[strategy.companionFieldName] = rz
				.enum(strategy.searchableFields)
				.nullish()
				.describe(
					`Search field for ${strategy.entityType} lookup when ${strategy.entityType}ID is a non-numeric label. ` +
					`E.g. set to '${strategy.searchableFields[0]}' to find by name. ` +
					`Not needed when supplying a ${strategy.entityType} number (${strategy.exampleValue}).`,
				);
		}

		traceSchemaBuild({
			phase: 'build-complete',
			resource,
			summary: {
				topLevelSchemaKeys: safeKeys(shape),
				dynamicWriteFieldCount: writeFields.filter(
					(field) =>
						field.id !== 'id' &&
						!Object.prototype.hasOwnProperty.call({ operation: true }, field.id),
				).length,
				readEnumFilterFieldCount: readFields.filter((field) => !field.udf).length,
				exposesFiltersJson: Boolean(shape.filtersJson),
				exposesReturnAll: Boolean(shape.returnAll),
				exposesOutputMode: Boolean(shape.outputMode),
				// AI schema no longer exposes dryRun (UI-node dry-run remains in non-AI paths).
				exposesDryRun: false,
				exposesImpersonationResourceId: Boolean(shape.impersonationResourceId),
			},
		});
		// strictObject (F1 fix): publish additionalProperties:false and reject junk
		// args with a precise zod issue instead of silently stripping them.
		const schema = rz.strictObject(shape);
		if (shareSchema) {
			const cacheKey = getReadOnlySchemaCacheKey(resource, operations, readFields);
			setReadOnlySchemaCache(cacheKey, schema);
		}
		return schema;
	}

	return { buildUnifiedSchema };
}
