import { z } from 'zod';
import { toMinorUnits } from './ga4.js';
import { parseLocalDate, type LocalDate } from './local-date.js';
import type { SyncPolicy } from './sync-plan.js';

/**
 * Meta Ads insights (Marketing API `GET /act_{id}/insights`, level=campaign, time_increment=1).
 * Meta revises results for its 28-day attribution window, so the last 28 settled days are
 * re-pulled on every sync (ADR 0028 §2).
 */
export const META_ADS_POLICY: SyncPolicy = {
  timeZone: 'UTC',
  settleLagDays: 1,
  repullDays: 28,
  chunkDays: 7,
  historyMonths: 13,
};

/** The Graph API version the client calls; Meta supports each version for about two years. */
export const META_GRAPH_VERSION = 'v23.0';

export const META_INSIGHT_FIELDS = [
  'campaign_id',
  'campaign_name',
  'impressions',
  'clicks',
  'spend',
  'account_currency',
  'actions',
  'action_values',
] as const;

/** Rows per page; the API pages with cursors. */
export const META_PAGE_SIZE = 500;

/** The aggregate action types (pixel, app and on-Facebook counted once). */
const LEAD = 'lead';
const PURCHASE = 'purchase';

/** An ad account as the Marketing API names it: `act_` and the numeric id. */
export function isMetaAdAccount(value: string): boolean {
  return /^act_\d{1,20}$/.test(value);
}

/** One row of `analytics.meta_ads_daily`. */
export interface MetaAdsFact {
  readonly date: LocalDate;
  readonly campaignId: string;
  readonly campaignName: string;
  readonly impressions: number;
  readonly clicks: number;
  readonly spendMinor: number;
  readonly currency: string;
  readonly leads: number;
  readonly purchases: number;
  readonly purchaseValueMinor: number;
}

const wholeNumber = z
  .string()
  .regex(/^\d{1,15}$/)
  .transform(Number);
const actionList = z
  .array(z.object({ action_type: z.string().max(200), value: z.string().max(40) }))
  .max(200)
  .optional();

const rowSchema = z.object({
  date_start: z.string(),
  date_stop: z.string(),
  campaign_id: z.string().regex(/^\d{1,30}$/),
  campaign_name: z.string().min(1).max(400),
  impressions: wholeNumber,
  clicks: wholeNumber.optional(),
  spend: z.string().max(40),
  account_currency: z.string().regex(/^[A-Z]{3}$/),
  actions: actionList,
  action_values: actionList,
});

const pageSchema = z.object({
  data: z.array(z.unknown()).max(5_000),
  paging: z
    .object({
      cursors: z.object({ after: z.string().max(2_000).optional() }).optional(),
      next: z.string().optional(),
    })
    .optional(),
});

export interface MetaAdsPage {
  readonly facts: readonly MetaAdsFact[];
  /** The cursor for the next page, or undefined on the last page. */
  readonly after: string | undefined;
}

export type MetaAdsParse =
  | { readonly ok: true; readonly page: MetaAdsPage }
  | { readonly ok: false; readonly reason: string };

function actionValue(list: z.output<typeof actionList>, type: string): string | undefined {
  return list?.find((action) => action.action_type === type)?.value;
}

/** Validates one insights page and turns it into facts; any row outside the contract rejects it. */
export function parseMetaAdsPage(body: unknown): MetaAdsParse {
  const page = pageSchema.safeParse(body);
  if (!page.success) return { ok: false, reason: 'body is outside the contract' };
  const facts: MetaAdsFact[] = [];
  for (const [index, raw] of page.data.data.entries()) {
    const row = rowSchema.safeParse(raw);
    if (!row.success) return { ok: false, reason: `row ${String(index)} is outside the contract` };
    const value = row.data;
    const date = parseLocalDate(value.date_start);
    if (date === undefined || value.date_stop !== value.date_start) {
      return { ok: false, reason: `row ${String(index)} is not one day` };
    }
    const currency = value.account_currency;
    const spendMinor = toMinorUnits(value.spend, currency);
    const leads = Number(actionValue(value.actions, LEAD) ?? '0');
    const purchases = Number(actionValue(value.actions, PURCHASE) ?? '0');
    const purchaseValueMinor = toMinorUnits(
      actionValue(value.action_values, PURCHASE) ?? '0',
      currency,
    );
    if (
      spendMinor === undefined ||
      spendMinor < 0 ||
      purchaseValueMinor === undefined ||
      purchaseValueMinor < 0 ||
      !Number.isSafeInteger(leads) ||
      leads < 0 ||
      !Number.isSafeInteger(purchases) ||
      purchases < 0
    ) {
      return { ok: false, reason: `row ${String(index)} has an unreadable amount` };
    }
    facts.push({
      date,
      campaignId: value.campaign_id,
      campaignName: value.campaign_name,
      impressions: value.impressions,
      clicks: value.clicks ?? 0,
      spendMinor,
      currency,
      leads,
      purchases,
      purchaseValueMinor,
    });
  }
  const after = page.data.paging?.next === undefined ? undefined : page.data.paging.cursors?.after;
  return { ok: true, page: { facts, after } };
}
