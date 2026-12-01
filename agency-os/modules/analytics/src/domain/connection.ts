import type { Id, TenantId } from '@agency-os/kernel';
import type { LocalDate } from './local-date.js';

export type ConnectionId = Id<'ConnectionId'>;
export type BrandId = Id<'BrandId'>;

export type Provider = 'search_console' | 'ga4' | 'meta_ads';
export const PROVIDERS: readonly Provider[] = ['search_console', 'ga4', 'meta_ads'];

/**
 * - `active`: synced by the schedule
 * - `paused`: kept but not synced (a person chose to)
 * - `needs_attention`: the provider refused our access; a person must fix it, then resume
 * - `revoked`: the client withdrew access for good
 */
export type ConnectionStatus = 'active' | 'paused' | 'needs_attention' | 'revoked';

export interface Connection {
  readonly id: ConnectionId;
  readonly tenantId: TenantId;
  readonly brandId: BrandId;
  readonly provider: Provider;
  readonly externalAccount: string;
  readonly status: ConnectionStatus;
  readonly historyStart: LocalDate;
  readonly syncedThrough: LocalDate | null;
  /**
   * Whether any sync has written rows. Until then an empty window may only mean the provider has
   * not processed the property yet (a newly verified Search Console property is empty for about
   * a day), so the days already synced are checked again (ADR 0028 §2).
   */
  readonly hasData: boolean;
  /** The vault credential the sync uses (Meta's System User token); null for Google sources. */
  readonly credentialId: string | null;
}

export interface ConnectionRef {
  readonly tenantId: TenantId;
  readonly connectionId: ConnectionId;
}

/** Only an active connection is synced; anything else waits for a person. */
export function isSyncable(connection: Pick<Connection, 'status'>): boolean {
  return connection.status === 'active';
}

const URL_PREFIX_PROPERTY = /^https?:\/\/[^\s/]+(\/[^\s]*)?\/$/;
const DOMAIN_PROPERTY =
  /^sc-domain:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

/**
 * A Search Console property as Google names it: a URL-prefix property (`https://example.com/`,
 * with the trailing slash) or a Domain property (`sc-domain:example.com`).
 */
export function isSearchConsoleProperty(value: string): boolean {
  return value.length <= 500 && (URL_PREFIX_PROPERTY.test(value) || DOMAIN_PROPERTY.test(value));
}

const GA4_PROPERTY = /^properties\/\d{1,20}$/;

/** A GA4 property as the Data API names it: `properties/` followed by the numeric id. */
export function isGa4Property(value: string): boolean {
  return GA4_PROPERTY.test(value);
}
