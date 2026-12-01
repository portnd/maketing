import { AppError, err, ok, type Clock, type Result, type TenantId } from '@agency-os/kernel';
import {
  isGa4Property,
  isSearchConsoleProperty,
  type BrandId,
  type ConnectionId,
  type ConnectionStatus,
  type Provider,
} from '../domain/connection.js';
import type { LocalDate } from '../domain/local-date.js';
import { defaultHistoryStart, GA4_POLICY, SEARCH_CONSOLE_POLICY } from '../domain/sync-plan.js';
import { isMetaAdAccount, META_ADS_POLICY } from '../domain/meta-ads.js';
import type { Secret } from '@agency-os/config';

/** What people see about a connection. Never a credential, never raw provider data. */
export interface ConnectionView {
  readonly id: ConnectionId;
  readonly brandId: BrandId;
  readonly provider: Provider;
  readonly externalAccount: string;
  readonly status: ConnectionStatus;
  readonly historyStart: LocalDate;
  readonly syncedThrough: LocalDate | null;
  readonly lastSyncedAt: Date | null;
  readonly lastError: string | null;
  readonly createdAt: Date;
}

export interface Actor {
  readonly type: 'user' | 'agent' | 'system';
  readonly id: string;
}

export interface BrandRef {
  readonly tenantId: TenantId;
  readonly brandId: BrandId;
}

export interface NewConnection extends BrandRef {
  readonly provider: Provider;
  readonly externalAccount: string;
  readonly historyStart: LocalDate;
  readonly actor: Actor;
  /** Meta's System User token: sealed into the vault with the connection, never stored plain. */
  readonly credential?: { readonly secret: Secret; readonly label: string };
}

/**
 * Connection records, in the tenant's scope. Every change is audited in the same transaction.
 * - `create`: `NOT_FOUND` for an unknown brand, `CONFLICT` if the account is already connected
 * - `setStatus`: `NOT_FOUND` for an unknown connection of that brand
 */
export interface ConnectionsStore {
  list(ref: BrandRef): Promise<readonly ConnectionView[]>;
  create(input: NewConnection): Promise<Result<ConnectionView, AppError>>;
  get(ref: BrandRef & { readonly connectionId: ConnectionId }): Promise<ConnectionView | undefined>;
  setStatus(
    ref: BrandRef & { readonly connectionId: ConnectionId },
    change: {
      readonly status: ConnectionStatus;
      readonly clearError: boolean;
      readonly actor: Actor;
    },
  ): Promise<ConnectionView>;
}

/** Statuses a person may set from the console; `needs_attention` and `revoked` come from syncs. */
export type SettableStatus = 'active' | 'paused';

/** Who may move a connection from which status to which. */
const TRANSITIONS: Readonly<Record<ConnectionStatus, readonly SettableStatus[]>> = {
  active: ['paused'],
  paused: ['active'],
  // Resuming after someone fixed the access (e.g. re-added the service account).
  needs_attention: ['active', 'paused'],
  revoked: [],
};

/**
 * Normalises what people paste: a URL-prefix property needs its trailing slash, a Domain
 * property is lower case, surrounding spaces go.
 */
export function normaliseSearchConsoleProperty(value: string): string {
  const trimmed = value.trim();
  if (trimmed.toLowerCase().startsWith('sc-domain:')) {
    return `sc-domain:${trimmed.slice('sc-domain:'.length).trim().toLowerCase()}`;
  }
  return /^https?:\/\//i.test(trimmed) && !trimmed.endsWith('/') ? `${trimmed}/` : trimmed;
}

/** A GA4 property id as people paste it (`123456789` or `properties/123456789`). */
export function normaliseGa4Property(value: string): string {
  const trimmed = value.trim();
  return /^\d+$/.test(trimmed) ? `properties/${trimmed}` : trimmed;
}

/** Providers people can connect from the console today (Meta needs a vault credential). */
export type ConnectableProvider = 'search_console' | 'ga4' | 'meta_ads';

const CONNECTABLE: Readonly<
  Record<
    ConnectableProvider,
    {
      readonly normalise: (value: string) => string;
      readonly valid: (value: string) => boolean;
      readonly policy: typeof SEARCH_CONSOLE_POLICY;
      readonly hint: string;
    }
  >
> = {
  search_console: {
    normalise: normaliseSearchConsoleProperty,
    valid: isSearchConsoleProperty,
    policy: SEARCH_CONSOLE_POLICY,
    hint: 'Not a Search Console property: use https://example.com/ or sc-domain:example.com',
  },
  ga4: {
    normalise: normaliseGa4Property,
    valid: isGa4Property,
    policy: GA4_POLICY,
    hint: 'Not a GA4 property: use the numeric property id, e.g. 123456789',
  },
  meta_ads: {
    normalise: normaliseMetaAdAccount,
    valid: isMetaAdAccount,
    policy: META_ADS_POLICY,
    hint: 'Not a Meta ad account: use act_ and the number, e.g. act_1234567890',
  },
};

/** `act_123`, also accepting the bare number Ads Manager shows. */
export function normaliseMetaAdAccount(value: string): string {
  const trimmed = value.trim();
  return /^\d+$/.test(trimmed) ? `act_${trimmed}` : trimmed;
}

/** A Graph API access token: one run of URL-safe characters, of a plausible length. */
const META_TOKEN = /^[A-Za-z0-9_\-|.]{20,1024}$/;

export interface ConnectionsService {
  listConnections(ref: BrandRef): Promise<readonly ConnectionView[]>;
  /** Connects a provider account; its backfill starts on the next hourly run. */
  addConnection(
    input: BrandRef & {
      readonly provider: ConnectableProvider;
      readonly externalAccount: string;
      readonly actor: Actor;
      /** Required for Meta (its System User token), refused for Google sources. */
      readonly accessToken?: Secret;
    },
  ): Promise<Result<ConnectionView, AppError>>;
  setStatus(
    input: BrandRef & {
      readonly connectionId: ConnectionId;
      readonly status: SettableStatus;
      readonly actor: Actor;
    },
  ): Promise<Result<ConnectionView, AppError>>;
}

export function createConnectionsService(deps: {
  readonly store: ConnectionsStore;
  readonly clock: Clock;
}): ConnectionsService {
  return {
    listConnections: (ref) => deps.store.list(ref),

    async addConnection(input) {
      const rules = CONNECTABLE[input.provider];
      const account = rules.normalise(input.externalAccount);
      if (!rules.valid(account)) {
        return err(
          new AppError('VALIDATION_FAILED', rules.hint, { details: { field: 'externalAccount' } }),
        );
      }
      const needsToken = input.provider === 'meta_ads';
      if (needsToken !== (input.accessToken !== undefined)) {
        return err(
          new AppError(
            'VALIDATION_FAILED',
            needsToken
              ? 'Meta needs a System User access token'
              : 'Google sources use the agency service account, not a token',
            { details: { field: 'accessToken' } },
          ),
        );
      }
      if (input.accessToken !== undefined && !META_TOKEN.test(input.accessToken.reveal())) {
        return err(
          new AppError('VALIDATION_FAILED', 'That does not look like a Meta access token', {
            details: { field: 'accessToken' },
          }),
        );
      }
      return deps.store.create({
        tenantId: input.tenantId,
        brandId: input.brandId,
        provider: input.provider,
        externalAccount: account,
        historyStart: defaultHistoryStart(rules.policy, deps.clock.now()),
        actor: input.actor,
        ...(input.accessToken !== undefined && {
          credential: { secret: input.accessToken, label: `Meta ${account} (read)` },
        }),
      });
    },

    async setStatus(input) {
      const current = await deps.store.get(input);
      if (current === undefined) return err(new AppError('NOT_FOUND', 'Connection not found'));
      if (current.status === input.status) return ok(current);
      if (!TRANSITIONS[current.status].includes(input.status)) {
        return err(
          new AppError('CONFLICT', `A ${current.status} connection cannot become ${input.status}`),
        );
      }
      return ok(
        await deps.store.setStatus(input, {
          status: input.status,
          clearError: input.status === 'active',
          actor: input.actor,
        }),
      );
    },
  };
}
