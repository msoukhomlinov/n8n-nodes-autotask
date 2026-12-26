import type { ILoadOptionsFunctions, IExecuteFunctions, IDataObject, IHookFunctions } from 'n8n-workflow';
import type { IAutotaskEntity, IAutotaskQueryInput } from '../../types';
import type { GetManyOperation } from '../../operations/base/get-many';
// REMOVED to break circular dependency: import { GetManyOperation as GetManyOperationClass } from '../../operations/base/get-many';
import { PICKLIST_REFERENCE_FIELD_MAPPINGS, DEFAULT_PICKLIST_FIELDS } from '../../constants/field.constants';
import { getEntityMetadata } from '../../constants/entities';
import type { IPicklistReferenceFieldMapping } from '../../types/base/picklists';
import { ERROR_TEMPLATES, WARNING_TEMPLATES } from '../../constants/error.constants';
import type { CacheService } from '../cache';
import { autotaskCredentialStore } from '../credential-store';
import { EntityHelper, getFields } from '../entity';
import type { IAutotaskField } from '../../types/base/entities';
import { QUERY_LIMITS } from '../../constants/operations';

/** Memoises per-entity isActive field support. Keyed by lowercased entity type. */
const entitySupportsIsActiveCache = new Map<string, boolean>();

// v2.29.1 (x3-V6): short-TTL memo for DEGRADED capability reads (empty or
// throwing getFields responses). The durable verdict cache above must never
// hold a degraded answer (a transient failure must not permanently suppress
// isActive filtering), but returning `true` uncached on every call re-probes
// the metadata endpoint on EVERY value lookup — a re-fetch storm during a
// degraded window. The memo holds the degraded (safe-direction) verdict for
// a short TTL only: it stops the storm, then expires and re-probes so a
// recovered metadata endpoint is picked up promptly.
const entitySupportsIsActiveDegradedMemo = new Map<string, number>(); // key -> degradedAt (epoch ms)
const DEGRADED_CAPABILITY_MEMO_TTL_MS = 60_000;

// v2.29.0 (X10) / B5: usable-name-field capability cache — stores the matched
// NAME_FIELD_HINTS field list (null = entity has no usable name field).
// See resolveUsableNameFields() / getUsableReferenceNameFields().
const entityUsableNameFieldsCache = new Map<string, string[] | null>();

/** Field names (lowercase) that can serve as a human label for reference resolution. */
const NAME_FIELD_HINTS = new Set([
	'name', 'referencetitle', 'title', 'displayname', 'firstname', 'lastname',
	'label', 'companyname', 'contractname', 'projectname', 'username', 'email',
]);

interface IFallbackConfig {
	enabled: boolean;
	defaultValue?: string | number;
	useId?: boolean;
	customLabel?: string;
}

interface IDisplayNameOptions {
	useMapping?: boolean;
	fallback?: IFallbackConfig;
}

/**
 * Helper class for retrieving entity values
 */
export class EntityValueHelper<T extends IAutotaskEntity> {
	// LAZY INITIALIZATION: To break circular dependency, GetManyOperation is loaded on first use
	private _getManyOperation: GetManyOperation<T> | null = null;
	private readonly entityHelper: EntityHelper;
	// v2.29.0: the canonical (metadata-cased) entity name. Reference metadata can
	// arrive lowercase (e.g. referencesEntity 'configurationitem'); API paths are
	// built from the entity name, so query construction must use the canonical
	// casing from the entity registry (case-insensitive lookup).
	private readonly canonicalEntityType: string;
	private readonly maxReferenceDepth = 3;
	private currentDepth = 0;
	private readonly fallbackConfig: IFallbackConfig;
	private readonly cacheService?: CacheService;

	constructor(
		public readonly context: ILoadOptionsFunctions | IExecuteFunctions | IHookFunctions,
		private readonly entityType: string,
		options?: {
			fallback?: IFallbackConfig;
			cacheService?: CacheService;
		}
	) {
		// NOTE: GetManyOperation is now lazily initialized to break circular dependency
		this.entityHelper = new EntityHelper(entityType, context);
		this.canonicalEntityType = getEntityMetadata(entityType)?.name ?? entityType;

		// Set fallback configuration
		this.fallbackConfig = {
			enabled: true,
			useId: true,
			...options?.fallback,
		};

		// Set cache service from options
		this.cacheService = options?.cacheService;
	}

	/**
	 * v2.29.0: whether the referenced entity publishes an `isActive` field, so
	 * callers know whether an `activeOnly` filter can safely be applied.
	 *
	 * 3-state cache semantics (mirrors resolveUsableNameFields' poison guard):
	 *   - cached true   entity HAS isActive  (evidence: non-empty standard fields)
	 *   - cached false  entity LACKS isActive (evidence: non-empty standard fields)
	 *   - not cached    capability unknown for this call — a getFields throw, or a
	 *                   non-throwing EMPTY fields response (a degraded metadata read).
	 *                   Degraded reads are NEVER cached, so they cannot disable
	 *                   isActive filtering for the module lifetime; the next call
	 *                   re-probes. On such a read we fail safe by assuming the field
	 *                   IS supported, so the active filter is KEPT (an over-filter
	 *                   surfaces as an API error; an under-filter silently admits
	 *                   inactive rows on the write path).
	 */
	private async entitySupportsIsActiveField(): Promise<boolean> {
		const key = this.entityType.toLowerCase();
		// Entity-only keys cannot distinguish injected callers' metadata.
		const injected = autotaskCredentialStore.getStore();
		const cache = injected ? undefined : entitySupportsIsActiveCache;
		const memo = injected ? undefined : entitySupportsIsActiveDegradedMemo;
		const cached = cache?.get(key);
		if (cached !== undefined) return cached;
		// v2.29.1 (x3-V6): a fresh (within-TTL) degraded memo skips the
		// re-probe — same safe-direction verdict as the uncached degraded path.
		const memoedAt = memo?.get(key);
		if (memoedAt !== undefined && Date.now() - memoedAt < DEGRADED_CAPABILITY_MEMO_TTL_MS) {
			return true;
		}
		try {
			const fields = (await getFields(this.canonicalEntityType, this.context, {
				fieldType: 'standard',
			})) as IAutotaskField[];
			// Poison guard: an empty (non-throwing) fields response is a degraded
			// metadata read, not evidence that the entity lacks isActive. Do NOT
			// cache it (the next call re-probes); fail safe by assuming support
			// so the active filter is kept rather than silently dropped.
			if (fields.length === 0) {
				// Degraded read — memo the safe-direction verdict briefly (x3-V6).
				memo?.set(key, Date.now());
				return true;
			}
			const has = fields.some((f) => f.name === 'isActive');
			cache?.set(key, has);
			// A healthy probe supersedes any stale degraded memo.
			memo?.delete(key);
			return has;
		} catch (err) {
			console.warn(
				`[EntityValueHelper] Could not check isActive support for ${this.entityType}: ${
					err instanceof Error ? err.message : 'unknown error'
				}. Keeping isActive filter (safe direction).`,
			);
			// Do NOT write to entitySupportsIsActiveCache here — a transient failure
			// must not permanently suppress isActive filtering for this entity type.
			// Memo the degraded verdict briefly instead (x3-V6) so the storm stops
			// while the memo expires and the next call re-probes.
			memo?.set(key, Date.now());
			// Fail safe: assume the entity supports isActive so the active filter
			// is kept (matches the empty-read direction above).
			return true;
		}
	}

	/**
	 * v2.29.0 (X10) / B5: name-field capability gate. Returns the MATCHED usable
	 * name fields (mapping entry first, then a standard-field metadata scan
	 * against NAME_FIELD_HINTS) so callers probe exactly the display fields the
	 * entity publishes:
	 *   - string[]   entity has usable name fields (cached)
	 *   - null       entity has NO usable name field (cached)
	 *   - undefined  capability unknown for this call — a transient getFields
	 *                failure, or a non-throwing EMPTY fields response (poison
	 *                guard: a degraded metadata read must NOT be cached, so it
	 *                cannot disable name resolution for the module lifetime —
	 *                the next call re-probes)
	 */
	private async resolveUsableNameFields(): Promise<string[] | null | undefined> {
		const key = this.entityType.toLowerCase();
		const cache = autotaskCredentialStore.getStore() ? undefined : entityUsableNameFieldsCache;
		const cached = cache?.get(key);
		if (cached !== undefined) return cached;
		// A mapping entry means the entity has known-good display fields.
		const mapping = this.getEntityFieldMapping();
		if (mapping) {
			const mapped = mapping.nameFields;
			cache?.set(key, mapped);
			return mapped;
		}
		try {
			const fields = (await getFields(this.canonicalEntityType, this.context, {
				fieldType: 'standard',
			})) as IAutotaskField[];
			// Poison guard: an empty (non-throwing) fields response is a degraded
			// metadata read, not evidence of a missing name field — treat as unknown
			// and do NOT cache, so name resolution is not disabled for the module
			// lifetime (the next call re-probes).
			if (fields.length === 0) {
				return undefined;
			}
			const usable = fields
				.filter((f) => NAME_FIELD_HINTS.has(String(f.name).toLowerCase()))
				.map((f) => String(f.name));
			const result = usable.length > 0 ? usable : null;
			cache?.set(key, result);
			return result;
		} catch (err) {
			console.warn(
				`[EntityValueHelper] Could not check name-field support for ${this.entityType}: ${
					err instanceof Error ? err.message : 'unknown error'
				}. Falling back to the fetch attempt.`,
			);
			// Transient failure — do NOT cache; fall back to the previous behaviour.
			return undefined;
		}
	}

	/**
	 * B5 public gate: the matched usable reference-name fields for this entity,
	 * or null when the entity has no usable name field (an unknown capability
	 * also collapses to null — callers keep their `['name']` fallback / pre-gate
	 * behaviour for that call).
	 */
	public async getUsableReferenceNameFields(): Promise<string[] | null> {
		const resolved = await this.resolveUsableNameFields();
		return resolved === undefined ? null : resolved;
	}

	private getEntityFieldMapping(): IPicklistReferenceFieldMapping | undefined {
		const directMapping = PICKLIST_REFERENCE_FIELD_MAPPINGS[this.entityType];
		if (directMapping) {
			return directMapping;
		}

		const lowerEntityType = this.entityType.toLowerCase();
		const matchingKey = Object.keys(PICKLIST_REFERENCE_FIELD_MAPPINGS).find(
			(key) => key.toLowerCase() === lowerEntityType,
		);

		return matchingKey
			? PICKLIST_REFERENCE_FIELD_MAPPINGS[matchingKey]
			: undefined;
	}

	/**
	 * Lazily get or create the GetManyOperation instance
	 * This breaks the circular dependency by deferring the import until first use
	 * @private
	 */
	private async getGetManyOperation(): Promise<GetManyOperation<T>> {
		if (!this._getManyOperation) {
			// LAZY IMPORT: Import GetManyOperation only when needed to break circular dependency
			const { GetManyOperation: GetManyOperationClass } = await import('../../operations/base/get-many');
			this._getManyOperation = new GetManyOperationClass(
				this.canonicalEntityType,
				this.context as IExecuteFunctions,
				{
					isPicklistQuery: true,
					skipEnrichment: true,
				}
			);
		}
		return this._getManyOperation;
	}

	/**
	 * Get picklist values for a field
	 */
	public async getPicklistValues(fieldName: string): Promise<Array<{
		value: string;
		label: string;
		isDefaultValue: boolean;
		sortOrder: number;
		isActive: boolean;
		parentValue?: string;
	}>> {
		// Try to get values from cache first
		let values: Array<{
			value: string;
			label: string;
			isDefaultValue: boolean;
			sortOrder: number;
			isActive: boolean;
			parentValue?: string;
		}> | undefined;

		// Only use cache if the service exists and is enabled
		const cacheEnabled = this.cacheService?.isPicklistEnabled() ?? false;

		if (this.cacheService && cacheEnabled) {
			const cacheKey = this.cacheService.getPicklistKey(this.entityType, fieldName);
			values = await this.cacheService.get<Array<{
				value: string;
				label: string;
				isDefaultValue: boolean;
				sortOrder: number;
				isActive: boolean;
				parentValue?: string;
			}>>(cacheKey);
		}

		// If not in cache or cache disabled, fetch from API
		if (!values) {
			values = await this.entityHelper.getPicklistValues(fieldName);

			// Cache the results if caching is enabled
			if (cacheEnabled && this.cacheService) {
				const cacheKey = this.cacheService.getPicklistKey(this.entityType, fieldName);
				await this.cacheService.set(
					cacheKey,
					values,
					this.cacheService.getPicklistTTL(),
				);
			}
		}

		return values;
	}

	/**
	 * Retrieve entities for pick-list / reference purposes.
	 *
	 * @param activeOnly When true adds an `isActive=true` filter if the
	 *                   entity supports it. Defaults to `false` for reference-label enrichment
	 *                   so labels can still be generated for IDs that point to inactive (historical) records.
	 */
	public async getValues(activeOnly = false): Promise<T[]> {
		// v2.29.0 (X10): fail fast when the entity has no usable name field — the
		// DEFAULT_PICKLIST_FIELDS fallback would make the API reject the fetch
		// ('Unable to find name in the X Entity') or burn minutes scanning an
		// unmatchable field, hanging the tool call past the protocol timeout
		// (observed: filtering a ConfigurationItem reference by its referenceTitle
		// label scanned all active CIs).
		const usableNameFields = await this.resolveUsableNameFields();
		if (usableNameFields === null) {
			console.warn(
				`[EntityValueHelper] ${this.entityType} has no name-like field — no reference labels can match; skipping value fetch.`,
			);
			return [];
		}
		// undefined = unknown capability (transient / degraded metadata, not cached):
		// keep the pre-gate behaviour — attempt the fetch for this call.
		try {
			// Apply any configured filters from PICKLIST_REFERENCE_FIELD_MAPPINGS
			const mapping = this.getEntityFieldMapping();
			const filters: Record<string, unknown> = {
				...(mapping?.filters || {}),
			};

			if (activeOnly && !('isActive' in filters)) {
				const supports = await this.entitySupportsIsActiveField();
				if (supports) {
					filters.isActive = true;
				} else {
					console.debug(
						`[EntityValueHelper] Skipping isActive filter — ${this.entityType} has no isActive field`,
					);
				}
			}

			// Create query with filters
			const query: IAutotaskQueryInput<T> = {
				filter: Object.entries(filters).map(([field, value]) => ({
					field,
					op: 'eq',
					value: String(value),
				})),
			};

			// Debug: log the full query body for deeper troubleshooting, especially for Country look-ups
			if (this.entityType.toLowerCase() === 'country') {
				console.debug('[CountryLookup] Query filters:', JSON.stringify(filters));
			}

			console.debug(`Loading reference values for ${this.entityType} with filters:`, filters);

			// Get entities with filters applied
			const getManyOp = await this.getGetManyOperation();
			const results = await getManyOp.execute(query);

			// Extra debug for Country reference resolution
			if (this.entityType.toLowerCase() === 'country') {
				const sample = results.slice(0, 5).map(c => {
					const obj = c as unknown as IDataObject;
					return { id: obj.id, code: obj.countryCode, name: obj.displayName };
				});
				console.debug(`[CountryLookup] Retrieved ${results.length} rows. Sample:`, sample);
			}

			return results;
		} catch (error) {
			// eslint-disable-next-line @n8n/community-nodes/require-node-api-error
			throw new Error(
				ERROR_TEMPLATES.reference
					.replace('{type}', 'GetValuesError')
					.replace('{entity}', this.entityType)
					.replace('{details}', error instanceof Error ? error.message : 'Unknown error')
			);
		}
	}

	/**
	 * Retrieve entities by their IDs.
	 *
	 * @param ids An array of entity IDs to retrieve.
	 * @param includeFields Optional list of fields to restrict the API response to.
	 *                     When provided, the resulting `IncludeFields` is the union of these
	 *                     fields, the entity's required display fields, and `id`. This lets
	 *                     callers (e.g. response enrichment) minimise bandwidth while still
	 *                     guaranteeing the fields they need are returned by the API.
	 */
	/**
	 * v2.29.0 (X16): targeted candidate fetch for reference-label resolution.
	 * Replaces the full-entity scan (getValues) which, on large reference
	 * populations (e.g. ~24k ConfigurationItems), takes minutes and hangs the
	 * tool call past the MCP protocol timeout. Filters the referenced entity on
	 * a display-name field (eq or contains) so resolution costs 1-3 small
	 * API calls regardless of entity size.
	 */
	public async getValuesByDisplay(
		nameField: string,
		value: string,
		activeOnly: boolean,
		op: 'eq' | 'contains' = 'eq',
		limit = 50,
	): Promise<T[]> {
		const mapping = this.getEntityFieldMapping();
		const filters: Record<string, unknown> = { ...(mapping?.filters || {}) };
		filters[nameField] = value;
		if (activeOnly && !('isActive' in filters)) {
			const supports = await this.entitySupportsIsActiveField();
			if (supports) filters.isActive = activeOnly;
		}
		const query: IAutotaskQueryInput<T> = {
			filter: Object.entries(filters).map(([field, val]) => ({
				field,
				op: field === nameField ? op : 'eq',
				value: String(val),
			})),
			MaxRecords: limit,
		};
		const getManyOp = await this.getGetManyOperation();
		return getManyOp.execute(query);
	}

	public async getValuesByIds(ids: (string | number)[], includeFields?: string[]): Promise<T[]> {
		if (!ids || ids.length === 0) {
			return [];
		}

		try {
			// Deduplicate by string representation — prevents the same entity appearing
			// multiple times when duplicates span batch boundaries.
			const uniqueIds = Array.from(new Map(ids.map(id => [String(id), id])).values());

			// Build the merged IncludeFields set once — used by every batch
			const mergedIncludeFields = new Set<string>();
			if (includeFields && includeFields.length > 0) {
				mergedIncludeFields.add('id');
				for (const field of this.getRequiredDisplayFields()) {
					mergedIncludeFields.add(field);
				}
				for (const field of includeFields) {
					if (field) mergedIncludeFields.add(field);
				}
			}

			const batchCount = Math.ceil(uniqueIds.length / QUERY_LIMITS.MAX_OR_CONDITIONS);
			console.debug(
				`Loading ${uniqueIds.length} reference entities for ${this.entityType} by ID${batchCount > 1 ? ` (in ${batchCount} batches)` : ''}`,
			);

			const getManyOp = await this.getGetManyOperation();

			if (uniqueIds.length <= QUERY_LIMITS.MAX_OR_CONDITIONS) {
				// Single batch — identical behaviour to original
				const query: IAutotaskQueryInput<T> = {
					filter: [{ field: 'id', op: 'in', value: uniqueIds }],
					...(mergedIncludeFields.size > 0 ? { IncludeFields: Array.from(mergedIncludeFields) } : {}),
				};
				return await getManyOp.execute(query);
			}

			// Multiple batches — run sequentially and concatenate results
			const results: T[] = [];
			for (let start = 0; start < uniqueIds.length; start += QUERY_LIMITS.MAX_OR_CONDITIONS) {
				const batchIds = uniqueIds.slice(start, start + QUERY_LIMITS.MAX_OR_CONDITIONS);
				const query: IAutotaskQueryInput<T> = {
					filter: [{ field: 'id', op: 'in', value: batchIds }],
					...(mergedIncludeFields.size > 0 ? { IncludeFields: Array.from(mergedIncludeFields) } : {}),
				};
				const batchResults = await getManyOp.execute(query);
				results.push(...batchResults);
			}
			return results;
		} catch (error) {
			// eslint-disable-next-line @n8n/community-nodes/require-node-api-error
			throw new Error(
				ERROR_TEMPLATES.reference
					.replace('{type}', 'GetValuesByIdsError')
					.replace('{entity}', this.entityType)
					.replace('{details}', error instanceof Error ? error.message : 'Unknown error')
			);
		}
	}

	/**
	 * Get entity values with optional filtering and sorting
	 */
	async getValuesWithFilters(
		filters: Record<string, unknown> = {},
		sortField?: string,
		maxResults = 20000,
		options?: {
			includeFields?: string[];
		}
	): Promise<T[]> {
		// Check reference depth to prevent infinite recursion
		if (this.currentDepth >= this.maxReferenceDepth) {
			const error = ERROR_TEMPLATES.reference
				.replace('{type}', 'MaxDepthError')
				.replace('{entity}', this.entityType)
				.replace('{details}', `Maximum reference depth of ${this.maxReferenceDepth} exceeded`);

			if (this.fallbackConfig.enabled) {
				console.warn(WARNING_TEMPLATES.reference
					.replace('{entity}', this.entityType)
					.replace('{details}', error));
				return this.getFallbackValues();
			}
			 
			throw new Error(error);
		}

		try {
			return await this.fetchValues(filters, sortField, maxResults, options);
		} catch (error) {
			const errorMessage = ERROR_TEMPLATES.reference
				.replace('{type}', 'FetchError')
				.replace('{entity}', this.entityType)
				.replace('{details}', error instanceof Error ? error.message : 'Failed to fetch values');

			if (this.fallbackConfig.enabled) {
				console.warn(WARNING_TEMPLATES.reference
					.replace('{entity}', this.entityType)
					.replace('{details}', errorMessage));
				return this.getFallbackValues();
			}
			// eslint-disable-next-line @n8n/community-nodes/require-node-api-error
			throw new Error(errorMessage);
		}
	}

	/**
	 * Get fallback values when normal retrieval fails
	 * @private
	 */
	private getFallbackValues(): T[] {
		if (!this.fallbackConfig.enabled) {
			 
			throw new Error('Fallback is not enabled');
		}

		const fallbackValue = this.fallbackConfig.defaultValue || 'Unknown';
		const fallbackLabel = this.fallbackConfig.customLabel || 'Unknown Entity';

		return [{
			id: typeof fallbackValue === 'number' ? fallbackValue : -1,
			[this.entityType]: typeof fallbackValue === 'string' ? fallbackValue : fallbackLabel,
		}] as unknown as T[];
	}

	/**
	 * Fetch values from the API
	 * @private
	 */
	private async fetchValues(
		filters: Record<string, unknown> = {},
		sortField?: string,
		maxResults = 20000,
		options?: {
			includeFields?: string[];
		}
	): Promise<T[]> {
		// Add isActive=true to default filters
		const defaultFilters = {
			...filters, // Allow overriding default filters if needed
		};
		const query = await this.prepareQuery(defaultFilters, sortField, options?.includeFields);
		const getManyOp = await this.getGetManyOperation();
		return await getManyOp.execute(query, maxResults);
	}

	/**
	 * Get required fields for display name formatting based on entity type mapping
	 *
	 * This method is a critical part of the fix for the reference field enrichment issue.
	 * It ensures that when fetching reference entities for label generation, we always include
	 * the fields needed to construct display labels (like firstName, lastName for Resources),
	 * regardless of what columns the user has selected in their main query via IncludeFields.
	 *
	 * Note: We avoid including fields with certain patterns (like *ResourceID or *ID)
	 * that might cause API errors.
	 *
	 * Without these fields, reference labels cannot be properly formatted when column filtering is used.
	 *
	 * @private
	 * @returns Array of field names that must be included in API requests
	 */
	private getRequiredDisplayFields(): string[] {
		// Always include id field
		const requiredFields = new Set<string>(['id']);

		// Get mapping for this entity type
		const mapping = this.getEntityFieldMapping();

		if (mapping) {
			// Add name fields from mapping, filtering out potentially problematic fields
			for (const field of mapping.nameFields) {
				if (!field.endsWith('ID') && !field.endsWith('ResourceID')) {
					requiredFields.add(field);
				}
			}

			// Add bracket fields if any, filtering out potentially problematic fields
			if (mapping.bracketField) {
				for (const field of mapping.bracketField) {
					if (!field.endsWith('ID') && !field.endsWith('ResourceID')) {
						requiredFields.add(field);
					}
				}
			}
		} else {
			// No mapping, use default fields, but still filter out problematic fields
			for (const field of DEFAULT_PICKLIST_FIELDS) {
				if (field === 'id' || (!field.endsWith('ID') && !field.endsWith('ResourceID'))) {
					requiredFields.add(field);
				}
			}
		}

		// Log which fields we're including
		const fieldArray = Array.from(requiredFields);
		console.debug(`[EntityValueHelper] Required display fields for ${this.entityType}: ${fieldArray.join(', ')}`);

		return fieldArray;
	}

	/**
	 * Prepare query input for API request
	 *
	 * This method handles two distinct use cases:
	 * 1. Regular entity queries - These might use column filtering via IncludeFields to optimize response size
	 * 2. Reference field lookups - When we're looking up entities for reference field enrichment
	 *
	 * For reference field lookups, we deliberately DO NOT filter fields (no IncludeFields parameter).
	 * This is essential because:
	 * - We need all fields to properly generate labels that might use various field combinations
	 * - Filtering could cause missing fields needed for label generation
	 * - Some field names might be invalid and cause API errors (500 status codes)
	 * - Reference lookups typically fetch a small number of entities, so bandwidth impact is minimal
	 *
	 * Regular queries can still use field filtering for optimization.
	 *
	 * @private
	 */
	private async prepareQuery(
		userFilters: Record<string, unknown>,
		sortField?: string,
		additionalFields?: string[]
	): Promise<IAutotaskQueryInput<T>> {
		const query: IAutotaskQueryInput<T> = {
			filter: [],
			IncludeFields: [],
		};

		// Add user filters
		for (const [field, value] of Object.entries(userFilters)) {
			if (value !== undefined && value !== null) {
				if (field === 'id' && typeof value === 'object' && value !== null && '$in' in value) {
					// Handle $in operator for id field
					query.filter.push({
						field,
						op: 'in',
						value: String((value as { $in: string | string[] }).$in),
					});
				} else {
					query.filter.push({
						field,
						op: 'eq',
						value: String(value),
					});
				}
			}
		}

		// For reference field lookups, we should not filter fields
		// We need to return all fields to ensure proper label construction
		// Only apply IncludeFields when this is not a reference field lookup
		const isReferenceFieldLookup = userFilters.id && typeof userFilters.id === 'object' &&
			userFilters.id !== null && '$in' in userFilters.id;

		if (!isReferenceFieldLookup) {
			// Initialize IncludeFields
			const includeFields = new Set<string>();

			// Add sort field if specified
			if (sortField) {
				includeFields.add(sortField);
			}

			// Add fields required for display name formatting
			for (const field of this.getRequiredDisplayFields()) {
				includeFields.add(field);
			}

			// Add any additional fields
			if (additionalFields && additionalFields.length > 0) {
				for (const field of additionalFields) {
					includeFields.add(field);
				}
			}

			// Set IncludeFields in query
			if (includeFields.size > 0) {
				query.IncludeFields = Array.from(includeFields);
				// console.debug(`[EntityValueHelper] Including ${query.IncludeFields.length} fields for ${this.entityType} query`);
			}
		} else {
			// When doing reference field lookups, we need to return all fields for proper label construction.
			// We'll explicitly add the required display fields to ensure they are returned.
			const requiredReferenceFields = new Set<string>();

			for (const field of this.getRequiredDisplayFields()) {
				requiredReferenceFields.add(field);
			}

			if (requiredReferenceFields.size > 0) {
				query.IncludeFields = Array.from(requiredReferenceFields);
				// console.debug(`[EntityValueHelper] Reference field lookup detected for ${this.entityType} - including ${query.IncludeFields.length} fields for label construction: ${query.IncludeFields.join(', ')}`);
			} else {
				// If no specific display fields are required, ensure no IncludeFields is sent
				query.IncludeFields = undefined;
			}
		}

		// console.debug(`[EntityValueHelper] Final query for ${this.entityType}:`, JSON.stringify(query));

		return query;
	}

	/**
	 * Get display name for an entity
	 */
	getEntityDisplayName(entity: IDataObject, options: IDisplayNameOptions = {}): string {
		try {
			return this.formatDisplayName(entity, options);
		} catch (error) {
			const errorMessage = ERROR_TEMPLATES.reference
				.replace('{type}', 'DisplayNameError')
				.replace('{entity}', this.entityType)
				.replace('{details}', error instanceof Error ? error.message : 'Failed to format display name');

			if (options.fallback?.enabled ?? this.fallbackConfig.enabled) {
				console.warn(WARNING_TEMPLATES.reference
					.replace('{entity}', this.entityType)
					.replace('{details}', errorMessage));
				return String(entity.id || 'Unknown');
			}
			// eslint-disable-next-line @n8n/community-nodes/require-node-api-error
			throw new Error(errorMessage);
		}
	}

	/**
	 * Format name parts using a mapping configuration from PICKLIST_REFERENCE_FIELD_MAPPINGS
	 * @private
	 * @param entity - The entity object containing field values
	 * @param mapping - The mapping configuration defining how to format the name
	 * @returns Formatted name string or null if required fields are missing
	 * @example
	 */
	private formatMappedName(entity: IDataObject, mapping: IPicklistReferenceFieldMapping): string | null {
		// Get all name parts
		const nameParts = mapping.nameFields.map((field: string) => {
			const value = entity[field];
			return value !== undefined && value !== null ? String(value) : '';
		}).filter(Boolean);

		if (nameParts.length === 0) return null;

		// Join name parts with separator
		const name = nameParts.join(mapping.separator || ' ');
		const bracketValue = this.getBracketValue(entity, mapping.bracketField);

		return bracketValue ? `${name} (${bracketValue})` : name;
	}

	/**
	 * Extract and format bracket values from an entity
	 * @private
	 * @param entity - The entity object containing field values
	 * @param bracketField - Single field name or array of field names to use in brackets
	 * @returns Formatted bracket value string or null if no valid values found
	 * @example
	 * // Single field
	 * // bracketField: 'email' -> "(john@example.com)"
	 * // Multiple fields
	 * // bracketField: ['email', 'phone'] -> "(john@example.com, 555-0123)"
	 */
	private getBracketValue(entity: IDataObject, bracketField?: string | string[]): string | null {
		if (!bracketField) return null;

		if (Array.isArray(bracketField)) {
			const bracketParts = bracketField.map(field => {
				const value = entity[field];
				return value !== undefined && value !== null ? String(value) : '';
			}).filter(Boolean);
			return bracketParts.length > 0 ? bracketParts.join(', ') : null;
		}

		const value = entity[bracketField];
		return value !== undefined && value !== null ? String(value) : null;
	}

	/**
	 * Try to format entity using the default pattern of name + id
	 * This is the standard format used when no specific mapping exists
	 * @private
	 * @param entity - The entity object containing name and id fields
	 * @returns Formatted string "name (id)" or null if either field is missing
	 * @example
	 * // Entity: { name: "Project X", id: 123 }
	 * // Returns: "Project X (123)"
	 */
	private formatDefaultName(entity: IDataObject): string | null {
		const name = entity.name;
		const id = entity.id;
		if (name !== undefined && name !== null && id !== undefined && id !== null) {
			return `${name} (${id})`;
		}
		return null;
	}

	/**
	 * Try to format using the entity type field value + id pattern
	 * Used as fallback when name field is not available
	 * @private
	 * @param entity - The entity object
	 * @returns Formatted string "entityTypeValue (id)" or null if either value is missing
	 * @example
	 * // For entityType "BillingCode":
	 * // Entity: { BillingCode: "Standard Rate", id: 456 }
	 * // Returns: "Standard Rate (456)"
	 */
	private formatEntityTypeName(entity: IDataObject): string | null {
		const displayValue = entity[this.entityType];
		const id = entity.id;
		if (displayValue !== undefined && displayValue !== null && id !== undefined && id !== null) {
			return `${displayValue} (${id})`;
		}
		return null;
	}

	/**
	 * Generate a fallback display name when no other format is possible
	 * Uses the fallback configuration to determine the format
	 * @private
	 * @param entity - The entity object
	 * @param fallbackConfig - Configuration for fallback behavior
	 * @returns A fallback display name string
	 * @example
	 * // With customLabel: { customLabel: "Custom Entity" } -> "Custom Entity"
	 * // With useId: { useId: true } -> "EntityType #123"
	 * // Default: "Unknown"
	 */
	private getFallbackName(entity: IDataObject, fallbackConfig: IFallbackConfig): string {
		if (fallbackConfig.customLabel) {
			return fallbackConfig.customLabel;
		}
		if (fallbackConfig.useId && entity.id !== undefined) {
			return `${this.entityType} #${entity.id}`;
		}
		return String(fallbackConfig.defaultValue || 'Unknown');
	}

	/**
	 * Format an entity's display name using a hierarchical approach:
	 * 1. Try configured mapping from PICKLIST_REFERENCE_FIELD_MAPPINGS
	 * 2. Try default name + id format
	 * 3. Try entityType + id format
	 * 4. Use fallback configuration
	 * @private
	 * @param entity - The entity object to format
	 * @param options - Display name formatting options
	 * @returns Formatted display name string
	 * @throws Error if no display name can be generated
	 */
	private formatDisplayName(entity: IDataObject, options: IDisplayNameOptions): string {
		const useMapping = options.useMapping ?? true;
		const fallbackConfig = {
			...this.fallbackConfig,
			...options.fallback,
		};

		// 1. Try to use field mapping if enabled and exists
		const mapping = this.getEntityFieldMapping();
		if (useMapping && mapping) {
			const mappedName = this.formatMappedName(entity, mapping);
			if (mappedName) return mappedName;
		}

		// 2. Try default name + id format
		const defaultName = this.formatDefaultName(entity);
		if (defaultName) return defaultName;

		// 3. Try entityType + id format
		const entityTypeName = this.formatEntityTypeName(entity);
		if (entityTypeName) return entityTypeName;

		// 4. Use fallback if enabled
		if (fallbackConfig.enabled) {
			return this.getFallbackName(entity, fallbackConfig);
		}

		 

		throw new Error(`No display name found for ${this.entityType}`);
	}

	/**
	 * Reset helper state
	 */
	reset(): void {
		this.currentDepth = 0;
	}

	/**
	 * Get entity by ID
	 */
	public async getEntityById(id: string): Promise<T | undefined> {
		const results = await this.getValues();
		return results.find(entity => String(entity.id) === id);
	}
}
