import type { Secret } from '@agency-os/config';
import { AppError, err, ok, type Clock, type Result } from '@agency-os/kernel';
import {
  isSyncable,
  type Connection,
  type ConnectionRef,
  type Provider,
} from '../domain/connection.js';
import { GA4_PAGE_SIZE, parseGa4Report, type Ga4Fact } from '../domain/ga4.js';
import { META_ADS_POLICY, parseMetaAdsPage, type MetaAdsFact } from '../domain/meta-ads.js';
import {
  parseSearchConsoleRows,
  parseSearchConsoleTotals,
  SEARCH_CONSOLE_DIMENSIONS,
  SEARCH_CONSOLE_ROW_LIMIT,
  SEARCH_CONSOLE_TOTAL_DIMENSIONS,
  type SearchConsoleFact,
  type SearchConsoleSiteTotal,
} from '../domain/search-console.js';
import {
  GA4_POLICY,
  planWindows,
  SEARCH_CONSOLE_POLICY,
  type DateWindow,
  type SyncPolicy,
} from '../domain/sync-plan.js';
import type {
  AnalyticsStore,
  CredentialReader,
  Ga4Source,
  MetaAdsSource,
  SearchConsoleSource,
  WindowOutcome,
} from './ports.js';

export interface SyncServiceDeps {
  readonly store: AnalyticsStore;
  /** Undefined when the Google service account is not configured: Google syncs fail closed. */
  readonly searchConsole: SearchConsoleSource | undefined;
  readonly ga4: Ga4Source | undefined;
  /** Undefined when the worker has no vault keys or no Meta client: Meta syncs fail closed. */
  readonly metaAds?: MetaAdsSource | undefined;
  readonly credentials?: CredentialReader | undefined;
  readonly clock: Clock;
  /** Windows per run (a backfill continues on the next run). */
  readonly maxWindowsPerRun: number;
  /** A connection is due again this long after its last sync. */
  readonly syncIntervalMs: number;
  /** More pages than this for one window means something is wrong (default 40). */
  readonly maxPagesPerWindow?: number;
  /** Rows per request (defaults: the providers' maximums, 25,000 and 100,000). */
  readonly pageSizes?: { readonly searchConsole?: number; readonly ga4?: number };
}

export interface WindowResult {
  readonly rowsWritten: number;
  /** True when the connection was not active any more, so nothing was fetched. */
  readonly skipped: boolean;
}

export interface SyncService {
  /** The windows the next sync run should fetch; none for paused or broken connections. */
  planSync(ref: ConnectionRef): Promise<Result<readonly DateWindow[], AppError>>;
  /** Fetches one window and stores it atomically, or records why it failed. */
  syncWindow(
    ref: ConnectionRef,
    window: DateWindow,
    workflowId: string,
  ): Promise<Result<WindowResult, AppError>>;
  /** Connections due for their next sync, for the hourly schedule. */
  listDueConnections(limit: number): Promise<readonly ConnectionRef[]>;
}

const DEFAULT_MAX_PAGES = 40;

/** Failures a person must resolve: retrying will not help, and syncing stops until fixed. */
const NEEDS_ATTENTION: readonly AppError['code'][] = ['FORBIDDEN', 'NOT_FOUND', 'UNAUTHENTICATED'];
/** Failures a later attempt can fix on its own: Temporal retries these. */
export const RETRYABLE: readonly AppError['code'][] = ['RATE_LIMITED', 'DEPENDENCY_UNAVAILABLE'];

/** How one provider is synced: when its data settles, how to fetch a window, where it goes. */
interface ProviderSync {
  readonly policy: SyncPolicy;
  /** Fetches and stores one window; returns the number of rows written. */
  run(
    connection: Connection,
    window: DateWindow,
    outcome: Omit<WindowOutcome, 'finishedAt'>,
  ): Promise<Result<number, AppError>>;
  /** Whether the provider has any row in the window: one request for a single row. */
  hasRows(connection: Connection, window: DateWindow): Promise<Result<boolean, AppError>>;
}

const notConfigured = (): AppError =>
  new AppError('CONFIG_INVALID', 'The Google service account is not configured');

const metaNotConfigured = (): AppError =>
  new AppError('CONFIG_INVALID', 'Meta syncs are not configured (vault keys or the Meta client)');

const contractBreak = (provider: string, reason: string): AppError =>
  new AppError('INTERNAL', `${provider} returned data outside the contract (${reason})`);

const tooManyPages = (maxPages: number): AppError =>
  new AppError(
    'INTERNAL',
    `More than ${String(maxPages)} pages for one window; refusing to continue`,
  );

/** Short, non-secret, fits `last_error` and `sync_runs.error`. */
function describe(error: AppError): string {
  return `${error.code}: ${error.message}`.slice(0, 500);
}

/**
 * Syncing one connection (ADR 0028 §2): plan the date windows, then fetch and store each window.
 * Called from Temporal activities; every step is idempotent, so retries and overlapping runs are
 * safe.
 */
export function createSyncService(deps: SyncServiceDeps): SyncService {
  const maxPages = deps.maxPagesPerWindow ?? DEFAULT_MAX_PAGES;
  const searchConsolePageSize = deps.pageSizes?.searchConsole ?? SEARCH_CONSOLE_ROW_LIMIT;
  const ga4PageSize = deps.pageSizes?.ga4 ?? GA4_PAGE_SIZE;

  async function searchConsoleFacts(
    source: SearchConsoleSource,
    connection: Connection,
    window: DateWindow,
  ): Promise<Result<readonly SearchConsoleFact[], AppError>> {
    const facts: SearchConsoleFact[] = [];
    for (let page = 0; page < maxPages; page += 1) {
      const rows = await source.query({
        property: connection.externalAccount,
        window,
        dimensions: SEARCH_CONSOLE_DIMENSIONS,
        startRow: page * searchConsolePageSize,
        rowLimit: searchConsolePageSize,
      });
      if (!rows.ok) return rows;
      const parsed = parseSearchConsoleRows(rows.value);
      const [first] = parsed.rejected;
      if (first !== undefined) {
        return err(
          contractBreak(
            'Search Console',
            `${String(parsed.rejected.length)} row(s); first: ${first.reason}`,
          ),
        );
      }
      facts.push(...parsed.facts);
      if (rows.value.length < searchConsolePageSize) return ok(facts);
    }
    return err(tooManyPages(maxPages));
  }

  /**
   * The property's own total per day (anonymised queries included): one request, since a window
   * has at most `chunkDays` rows.
   */
  async function searchConsoleTotals(
    source: SearchConsoleSource,
    connection: Connection,
    window: DateWindow,
  ): Promise<Result<readonly SearchConsoleSiteTotal[], AppError>> {
    const rows = await source.query({
      property: connection.externalAccount,
      window,
      dimensions: SEARCH_CONSOLE_TOTAL_DIMENSIONS,
      startRow: 0,
      rowLimit: searchConsolePageSize,
    });
    if (!rows.ok) return rows;
    const parsed = parseSearchConsoleTotals(rows.value);
    const [first] = parsed.rejected;
    if (first !== undefined) {
      return err(
        contractBreak(
          'Search Console',
          `${String(parsed.rejected.length)} total row(s); first: ${first.reason}`,
        ),
      );
    }
    return ok(parsed.totals);
  }

  async function ga4Facts(
    source: Ga4Source,
    connection: Connection,
    window: DateWindow,
  ): Promise<Result<readonly Ga4Fact[], AppError>> {
    const facts: Ga4Fact[] = [];
    for (let page = 0; page < maxPages; page += 1) {
      const body = await source.runReport({
        property: connection.externalAccount,
        window,
        offset: page * ga4PageSize,
        limit: ga4PageSize,
      });
      if (!body.ok) return body;
      const parsed = parseGa4Report(body.value);
      if (!parsed.ok) return err(contractBreak('GA4', parsed.reason));
      facts.push(...parsed.page.facts);
      if (parsed.page.pageRows < ga4PageSize || facts.length >= parsed.page.rowCount) {
        return ok(facts);
      }
    }
    return err(tooManyPages(maxPages));
  }

  /** The connection's token for this sync: revealed from the vault, audited, never stored. */
  async function metaToken(
    connection: Connection,
    workflowId: string,
  ): Promise<Result<Secret, AppError>> {
    if (deps.credentials === undefined) return err(metaNotConfigured());
    if (connection.credentialId === null) {
      return err(new AppError('FORBIDDEN', 'The Meta connection has no credential'));
    }
    return deps.credentials.reveal(
      { tenantId: connection.tenantId, credentialId: connection.credentialId },
      { connectionId: connection.id, workflowId },
    );
  }

  async function metaAdsFacts(
    source: MetaAdsSource,
    connection: Connection,
    window: DateWindow,
    token: Secret,
  ): Promise<Result<readonly MetaAdsFact[], AppError>> {
    const facts: MetaAdsFact[] = [];
    let after: string | undefined;
    for (let page = 0; page < maxPages; page += 1) {
      const body = await source.insights({
        adAccount: connection.externalAccount,
        window,
        token,
        after,
      });
      if (!body.ok) return body;
      const parsed = parseMetaAdsPage(body.value);
      if (!parsed.ok) return err(contractBreak('Meta Ads', parsed.reason));
      facts.push(...parsed.page.facts);
      if (parsed.page.after === undefined) return ok(facts);
      after = parsed.page.after;
    }
    return err(tooManyPages(maxPages));
  }

  const providers: Partial<Record<Provider, ProviderSync>> = {
    meta_ads: {
      policy: META_ADS_POLICY,
      async run(connection, window, outcome) {
        if (deps.metaAds === undefined) return err(metaNotConfigured());
        const token = await metaToken(connection, outcome.workflowId);
        if (!token.ok) return token;
        const facts = await metaAdsFacts(deps.metaAds, connection, window, token.value);
        if (!facts.ok) return facts;
        await deps.store.commitMetaAdsWindow(
          { tenantId: connection.tenantId, connectionId: connection.id },
          { ...outcome, finishedAt: deps.clock.now(), facts: facts.value },
        );
        return ok(facts.value.length);
      },
      async hasRows(connection, window) {
        if (deps.metaAds === undefined) return err(metaNotConfigured());
        const token = await metaToken(connection, 'analytics-plan');
        if (!token.ok) return token;
        const body = await deps.metaAds.insights({
          adAccount: connection.externalAccount,
          window,
          token: token.value,
          after: undefined,
        });
        if (!body.ok) return body;
        const parsed = parseMetaAdsPage(body.value);
        return parsed.ok
          ? ok(parsed.page.facts.length > 0)
          : err(contractBreak('Meta Ads', parsed.reason));
      },
    },
    search_console: {
      policy: SEARCH_CONSOLE_POLICY,
      async run(connection, window, outcome) {
        if (deps.searchConsole === undefined) return err(notConfigured());
        const facts = await searchConsoleFacts(deps.searchConsole, connection, window);
        if (!facts.ok) return facts;
        const totals = await searchConsoleTotals(deps.searchConsole, connection, window);
        if (!totals.ok) return totals;
        await deps.store.commitSearchConsoleWindow(
          { tenantId: connection.tenantId, connectionId: connection.id },
          {
            ...outcome,
            finishedAt: deps.clock.now(),
            facts: facts.value,
            totals: totals.value,
          },
        );
        return ok(facts.value.length + totals.value.length);
      },
      async hasRows(connection, window) {
        if (deps.searchConsole === undefined) return err(notConfigured());
        const rows = await deps.searchConsole.query({
          property: connection.externalAccount,
          window,
          dimensions: SEARCH_CONSOLE_TOTAL_DIMENSIONS,
          startRow: 0,
          rowLimit: 1,
        });
        return rows.ok ? ok(rows.value.length > 0) : rows;
      },
    },
    ga4: {
      policy: GA4_POLICY,
      async run(connection, window, outcome) {
        if (deps.ga4 === undefined) return err(notConfigured());
        const facts = await ga4Facts(deps.ga4, connection, window);
        if (!facts.ok) return facts;
        await deps.store.commitGa4Window(
          { tenantId: connection.tenantId, connectionId: connection.id },
          { ...outcome, finishedAt: deps.clock.now(), facts: facts.value },
        );
        return ok(facts.value.length);
      },
      async hasRows(connection, window) {
        if (deps.ga4 === undefined) return err(notConfigured());
        const body = await deps.ga4.runReport({
          property: connection.externalAccount,
          window,
          offset: 0,
          limit: 1,
        });
        if (!body.ok) return body;
        const parsed = parseGa4Report(body.value);
        return parsed.ok
          ? ok(parsed.page.facts.length > 0)
          : err(contractBreak('GA4', parsed.reason));
      },
    },
  };

  function providerFor(connection: Connection): Result<ProviderSync, AppError> {
    const provider = providers[connection.provider];
    return provider === undefined
      ? err(new AppError('CONFIG_INVALID', `Syncing ${connection.provider} is not supported yet`))
      : ok(provider);
  }

  /**
   * A connection that has synced days but never received a row: does the provider have rows for
   * those days now? Then the history was filled in after we synced it (a newly verified Search
   * Console property is empty for about a day), and the backfill starts again from the history
   * start. One single-row request per run, and only until the first row arrives.
   *
   * A failed check changes nothing: the windows themselves report any real problem.
   */
  async function historyFilledIn(connection: Connection, provider: ProviderSync): Promise<boolean> {
    if (connection.hasData || connection.syncedThrough === null) return false;
    if (connection.syncedThrough < connection.historyStart) return false;
    const found = await provider.hasRows(connection, {
      start: connection.historyStart,
      end: connection.syncedThrough,
    });
    if (!found.ok || !found.value) return false;
    return deps.store.restartBackfill({
      tenantId: connection.tenantId,
      connectionId: connection.id,
    });
  }

  return {
    async planSync(ref) {
      const connection = await deps.store.loadConnection(ref);
      if (connection === undefined) return err(new AppError('NOT_FOUND', 'Connection not found'));
      if (!isSyncable(connection)) return ok([]);
      const provider = providerFor(connection);
      if (!provider.ok) return provider;
      const syncedThrough = (await historyFilledIn(connection, provider.value))
        ? null
        : connection.syncedThrough;
      return ok(
        planWindows({
          policy: provider.value.policy,
          now: deps.clock.now(),
          historyStart: connection.historyStart,
          syncedThrough,
          maxWindows: deps.maxWindowsPerRun,
        }),
      );
    },

    async syncWindow(ref, window, workflowId) {
      const startedAt = deps.clock.now();
      const connection = await deps.store.loadConnection(ref);
      if (connection === undefined) return err(new AppError('NOT_FOUND', 'Connection not found'));
      if (!isSyncable(connection)) return ok({ rowsWritten: 0, skipped: true });
      const provider = providerFor(connection);
      if (!provider.ok) return provider;

      const written = await provider.value.run(connection, window, {
        window,
        workflowId,
        startedAt,
      });
      if (written.ok) return ok({ rowsWritten: written.value, skipped: false });

      // Retryable failures are Temporal's to retry; only final ones are recorded here.
      if (!RETRYABLE.includes(written.error.code)) {
        await deps.store.recordFailedRun(ref, {
          window,
          workflowId,
          startedAt,
          finishedAt: deps.clock.now(),
          error: describe(written.error),
          needsAttention: NEEDS_ATTENTION.includes(written.error.code),
        });
      }
      return written;
    },

    async listDueConnections(limit) {
      return deps.store.listDueConnections({
        syncedBefore: new Date(deps.clock.now().getTime() - deps.syncIntervalMs),
        limit,
      });
    },
  };
}
