import type { Secret } from '@agency-os/config';
import type { AppError, Result, TenantId } from '@agency-os/kernel';
import type { Connection, ConnectionRef } from '../domain/connection.js';
import type { Ga4Fact } from '../domain/ga4.js';
import type { MetaAdsFact } from '../domain/meta-ads.js';
import type {
  SearchConsoleDimension,
  SearchConsoleFact,
  SearchConsoleSiteTotal,
} from '../domain/search-console.js';
import type { DateWindow } from '../domain/sync-plan.js';

export interface SearchConsoleQuery {
  /** `https://example.com/` or `sc-domain:example.com`. */
  readonly property: string;
  readonly window: DateWindow;
  /** What the rows are grouped by, in the order of each row's `keys`. */
  readonly dimensions: readonly SearchConsoleDimension[];
  readonly startRow: number;
  readonly rowLimit: number;
}

/**
 * Google Search Console's Search Analytics API. Errors use the kernel codes:
 * - `RATE_LIMITED`, `DEPENDENCY_UNAVAILABLE`: try again later
 * - `FORBIDDEN`: our service account has no access to the property (a person must fix it)
 * - `CONFIG_INVALID`: our own credentials are missing or wrong
 * - `INTERNAL`: we sent a request Google rejects (a bug)
 */
export interface SearchConsoleSource {
  query(request: SearchConsoleQuery): Promise<Result<readonly unknown[], AppError>>;
}

export interface Ga4ReportRequest {
  /** `properties/123456789`. */
  readonly property: string;
  readonly window: DateWindow;
  readonly offset: number;
  readonly limit: number;
}

/**
 * Google Analytics 4's Data API (`runReport`): one page of the report, as returned. The same
 * error codes as {@link SearchConsoleSource}.
 */
export interface Ga4Source {
  runReport(request: Ga4ReportRequest): Promise<Result<unknown, AppError>>;
}

export interface MetaAdsInsightsRequest {
  /** `act_123`. */
  readonly adAccount: string;
  readonly window: DateWindow;
  /** The System User token, revealed from the vault for this sync only. */
  readonly token: Secret;
  /** The cursor of the next page; undefined for the first. */
  readonly after: string | undefined;
}

/**
 * Meta's Marketing API (`GET /act_{id}/insights`): one page, as returned. Errors use the kernel
 * codes as for the Google sources; an expired or revoked token is `UNAUTHENTICATED`.
 */
export interface MetaAdsSource {
  insights(request: MetaAdsInsightsRequest): Promise<Result<unknown, AppError>>;
}

/** Reveals a connection's vault credential for one sync, and audits it (ADR 0028 §4). */
export interface CredentialReader {
  reveal(
    ref: { readonly tenantId: TenantId; readonly credentialId: string },
    use: { readonly connectionId: string; readonly workflowId: string },
  ): Promise<Result<Secret, AppError>>;
}

export interface WindowOutcome {
  readonly window: DateWindow;
  readonly workflowId: string;
  readonly startedAt: Date;
  readonly finishedAt: Date;
}

export interface AnalyticsStore {
  loadConnection(ref: ConnectionRef): Promise<Connection | undefined>;
  /**
   * In one transaction: replace the window's facts and site totals, record a succeeded run, move `synced_through`
   * forward to the window's end (never backwards: re-pulled windows are older), clear the last
   * error and, the first time the window has rows, mark the connection as having data.
   */
  commitSearchConsoleWindow(
    ref: ConnectionRef,
    outcome: WindowOutcome & {
      readonly facts: readonly SearchConsoleFact[];
      readonly totals: readonly SearchConsoleSiteTotal[];
    },
  ): Promise<void>;
  /** The same, for a GA4 window. */
  commitGa4Window(
    ref: ConnectionRef,
    outcome: WindowOutcome & { readonly facts: readonly Ga4Fact[] },
  ): Promise<void>;
  /**
   * Starts a connection's backfill again from its history start (`synced_through` back to NULL),
   * but only while it has never had data; returns whether it did. For a property whose history
   * the provider filled in after we had synced it as empty.
   */
  restartBackfill(ref: ConnectionRef): Promise<boolean>;
  /** The same, for a Meta Ads window. */
  commitMetaAdsWindow(
    ref: ConnectionRef,
    outcome: WindowOutcome & { readonly facts: readonly MetaAdsFact[] },
  ): Promise<void>;
  /** Records a failed run; with `needsAttention` the connection stops syncing until fixed. */
  recordFailedRun(
    ref: ConnectionRef,
    outcome: WindowOutcome & { readonly error: string; readonly needsAttention: boolean },
  ): Promise<void>;
  /** Active connections not synced since `syncedBefore`, least recently synced first. */
  listDueConnections(input: {
    readonly syncedBefore: Date;
    readonly limit: number;
  }): Promise<readonly ConnectionRef[]>;
}

export type { Result };
