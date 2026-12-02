import {
  AppError,
  err,
  expectOk,
  ok,
  type Clock,
  type IdGenerator,
  type Result,
  type UserId,
} from '@agency-os/kernel';
import {
  validateAccountChanges,
  validateNewAccount,
  type Account,
  type AccountChangesInput,
  type NewAccountInput,
} from '../domain/account.js';
import {
  optOut,
  validateNewContact,
  type Contact,
  type NewContactInput,
} from '../domain/contact.js';
import {
  applyDealChanges,
  moveDealStage,
  validateDealChanges,
  validateNewDeal,
  type Deal,
  type DealChangesInput,
  type NewDealInput,
  type StageMoveInput,
} from '../domain/deal.js';
import { buildForecast, type Forecast } from '../domain/forecast.js';
import {
  DEFAULT_SETTINGS,
  validatePipelineSettings,
  type PipelineSettings,
  type PipelineSettingsInput,
} from '../domain/icp.js';
import type { AccountId, ContactId, DealId } from '../domain/ids.js';
import { bangkokDate } from '../domain/validation.js';
import type {
  AccountFilter,
  Actor,
  BrandDirectory,
  BrandRef,
  DealFilter,
  OfferCatalog,
  Page,
  PageOf,
  PipelineEffects,
  PipelineScope,
  PipelineUnitOfWork,
} from './ports.js';

export interface PipelineServiceDependencies {
  readonly uow: PipelineUnitOfWork;
  readonly brands: BrandDirectory;
  readonly offers: OfferCatalog;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}

/**
 * Who acts and in which brand. Every pipeline change is made by a person, in the Ops Console
 * or through a chat holding that person's token (ADR 0030): there is no agent acting alone.
 */
export type Command<T = unknown> = BrandRef & { readonly userId: UserId } & T;

export const actorOf = (command: Command): Actor => ({ type: 'user', id: command.userId });

export const BRAND_NOT_FOUND = (): AppError => new AppError('NOT_FOUND', 'Brand not found');
export const notFound = (what: string): AppError => new AppError('NOT_FOUND', `${what} not found`);

/** The tenant and the acting person, as RLS and the approvals module see them. */
export function scopeOf(command: Command): PipelineScope {
  return { tenantId: command.tenantId, userId: command.userId };
}

/** Audits inside the transaction; a failure rolls the whole change back. */
export async function audit(
  effects: PipelineEffects,
  actor: Actor,
  now: Date,
  action: string,
  target: { readonly type: string; readonly id: string },
  metadata: Record<string, string | number | boolean | null | readonly string[]>,
): Promise<void> {
  expectOk(await effects.audit({ occurredAt: now, actor, action, target, metadata }));
}

/** Changed field names only: values may be personal data or free text. */
const changedFields = (changes: object): readonly string[] => Object.keys(changes).sort();

export interface RecordsService {
  getSettings(ref: BrandRef): Promise<Result<PipelineSettings & { configured: boolean }, AppError>>;
  saveSettings(
    command: Command<{ settings: PipelineSettingsInput }>,
  ): Promise<Result<PipelineSettings, AppError>>;

  createAccount(command: Command<{ account: NewAccountInput }>): Promise<Result<Account, AppError>>;
  getAccount(ref: BrandRef, accountId: AccountId): Promise<Result<Account, AppError>>;
  updateAccount(
    command: Command<{ accountId: AccountId; changes: AccountChangesInput }>,
  ): Promise<Result<Account, AppError>>;
  listAccounts(
    ref: BrandRef,
    filter: AccountFilter,
    page: Page,
  ): Promise<Result<PageOf<Account>, AppError>>;

  addContact(
    command: Command<{ accountId: AccountId; contact: NewContactInput }>,
  ): Promise<Result<Contact, AppError>>;
  listContacts(ref: BrandRef, accountId: AccountId): Promise<Result<readonly Contact[], AppError>>;
  /** Idempotent: opting out twice keeps the first time and audits once. */
  optOutContact(command: Command<{ contactId: ContactId }>): Promise<Result<Contact, AppError>>;

  createDeal(command: Command<{ deal: NewDealInput }>): Promise<Result<Deal, AppError>>;
  getDeal(ref: BrandRef, dealId: DealId): Promise<Result<Deal, AppError>>;
  updateDeal(
    command: Command<{ dealId: DealId; changes: DealChangesInput }>,
  ): Promise<Result<Deal, AppError>>;
  moveDealStage(
    command: Command<{ dealId: DealId; move: StageMoveInput }>,
  ): Promise<Result<Deal, AppError>>;
  listDeals(ref: BrandRef, filter: DealFilter, page: Page): Promise<Result<PageOf<Deal>, AppError>>;

  forecast(ref: BrandRef): Promise<Result<Forecast, AppError>>;
}

export function createRecordsService(deps: PipelineServiceDependencies): RecordsService {
  /** Reads answer NOT_FOUND for a brand the tenant does not have, like every brand route. */
  async function withBrand<T>(ref: BrandRef, read: () => Promise<T>): Promise<Result<T, AppError>> {
    if (!(await deps.brands.exists(ref))) return err(BRAND_NOT_FOUND());
    return ok(await read());
  }

  /** An offer name must name an offer of the approved profile (read outside the transaction). */
  async function checkOfferName(
    ref: BrandRef,
    offerName: string | null | undefined,
  ): Promise<Result<void, AppError>> {
    if (offerName === null || offerName === undefined) return ok(undefined);
    const names = await deps.offers.offerNames(ref);
    if (names?.includes(offerName) === true) return ok(undefined);
    return err(
      new AppError(
        'VALIDATION_FAILED',
        names === null
          ? 'Invalid deal: the brand has no approved profile to take an offer name from'
          : 'Invalid deal: offerName must be an offer of the approved brand profile',
        { details: { field: 'offerName' } },
      ),
    );
  }

  return {
    getSettings: (ref) =>
      withBrand(ref, () =>
        deps.uow.run({ tenantId: ref.tenantId }, async (tx) => {
          const stored = await tx.store.getSettings(ref.brandId);
          return stored === undefined
            ? { ...DEFAULT_SETTINGS, configured: false }
            : { ...stored, configured: true };
        }),
      ),

    async saveSettings(command) {
      const settings = validatePipelineSettings(command.settings);
      if (!settings.ok) return settings;
      return deps.uow.run(scopeOf(command), async (tx) => {
        const saved = await tx.store.saveSettings(
          command.brandId,
          settings.value,
          actorOf(command),
        );
        if (!saved.ok) return saved;
        await audit(
          tx.effects,
          actorOf(command),
          deps.clock.now(),
          'pipeline.settings_updated',
          { type: 'brand', id: command.brandId },
          {},
        );
        return ok(settings.value);
      });
    },

    async createAccount(command) {
      const valid = validateNewAccount(command.account);
      if (!valid.ok) return valid;
      return deps.uow.run(scopeOf(command), async (tx) => {
        const now = deps.clock.now();
        const account: Account = {
          ...valid.value,
          id: deps.ids.next<'AccountId'>(),
          brandId: command.brandId,
          status: 'prospect',
          createdAt: now,
          updatedAt: now,
        };
        const inserted = await tx.store.insertAccount({ ...account, createdBy: actorOf(command) });
        if (!inserted.ok) return inserted;
        await audit(
          tx.effects,
          actorOf(command),
          now,
          'pipeline.account_created',
          { type: 'pipeline_account', id: account.id },
          { brandId: command.brandId, source: account.source },
        );
        return ok(account);
      });
    },

    getAccount: (ref, accountId) =>
      deps.uow.run({ tenantId: ref.tenantId }, async (tx) => {
        const account = await tx.store.findAccount(ref.brandId, accountId);
        return account === undefined ? err(notFound('Account')) : ok(account);
      }),

    async updateAccount(command) {
      const changes = validateAccountChanges(command.changes);
      if (!changes.ok) return changes;
      return deps.uow.run(scopeOf(command), async (tx) => {
        const current = await tx.store.findAccount(command.brandId, command.accountId, 'update');
        if (current === undefined) return err(notFound('Account'));
        const now = deps.clock.now();
        const updated = await tx.store.updateAccount({
          ...current,
          ...changes.value,
          updatedAt: now,
        });
        await audit(
          tx.effects,
          actorOf(command),
          now,
          'pipeline.account_updated',
          { type: 'pipeline_account', id: updated.id },
          { fields: changedFields(changes.value) },
        );
        return ok(updated);
      });
    },

    listAccounts: (ref, filter, page) =>
      withBrand(ref, () =>
        deps.uow.run({ tenantId: ref.tenantId }, (tx) =>
          tx.store.listAccounts(ref.brandId, filter, page),
        ),
      ),

    async addContact(command) {
      const valid = validateNewContact(command.contact);
      if (!valid.ok) return valid;
      return deps.uow.run(scopeOf(command), async (tx) => {
        const now = deps.clock.now();
        const contact: Contact = {
          ...valid.value,
          id: deps.ids.next<'ContactId'>(),
          brandId: command.brandId,
          accountId: command.accountId,
          optedOut: false,
          optedOutAt: null,
          createdAt: now,
          updatedAt: now,
        };
        const inserted = await tx.store.insertContact({ ...contact, createdBy: actorOf(command) });
        if (!inserted.ok) return inserted;
        // Ids and the source only: the name, email and phone are personal data.
        await audit(
          tx.effects,
          actorOf(command),
          now,
          'pipeline.contact_added',
          { type: 'pipeline_contact', id: contact.id },
          { accountId: contact.accountId, source: contact.source },
        );
        return ok(contact);
      });
    },

    listContacts: (ref, accountId) =>
      deps.uow.run({ tenantId: ref.tenantId }, async (tx) => {
        const account = await tx.store.findAccount(ref.brandId, accountId);
        if (account === undefined) return err(notFound('Account'));
        return ok(await tx.store.listContacts(ref.brandId, accountId));
      }),

    optOutContact: (command) =>
      deps.uow.run(scopeOf(command), async (tx) => {
        const current = await tx.store.findContact(command.brandId, command.contactId, 'update');
        if (current === undefined) return err(notFound('Contact'));
        if (current.optedOut) return ok(current);
        const now = deps.clock.now();
        const updated = await tx.store.updateContact(optOut(current, now));
        await audit(
          tx.effects,
          actorOf(command),
          now,
          'pipeline.contact_opted_out',
          { type: 'pipeline_contact', id: updated.id },
          { accountId: updated.accountId },
        );
        return ok(updated);
      }),

    async createDeal(command) {
      const valid = validateNewDeal(command.deal);
      if (!valid.ok) return valid;
      const offer = await checkOfferName(command, valid.value.offerName);
      if (!offer.ok) return offer;
      return deps.uow.run(scopeOf(command), async (tx) => {
        const now = deps.clock.now();
        const deal: Deal = {
          ...valid.value,
          id: deps.ids.next<'DealId'>(),
          brandId: command.brandId,
          stage: 'lead',
          lostReason: null,
          lostNote: null,
          stageChangedAt: now,
          createdAt: now,
          updatedAt: now,
        };
        const inserted = await tx.store.insertDeal({ ...deal, createdBy: actorOf(command) });
        if (!inserted.ok) return inserted;
        await audit(
          tx.effects,
          actorOf(command),
          now,
          'pipeline.deal_created',
          { type: 'pipeline_deal', id: deal.id },
          { accountId: deal.accountId, stage: deal.stage },
        );
        return ok(deal);
      });
    },

    getDeal: (ref, dealId) =>
      deps.uow.run({ tenantId: ref.tenantId }, async (tx) => {
        const deal = await tx.store.findDeal(ref.brandId, dealId);
        return deal === undefined ? err(notFound('Deal')) : ok(deal);
      }),

    async updateDeal(command) {
      const changes = validateDealChanges(command.changes);
      if (!changes.ok) return changes;
      const offer = await checkOfferName(command, changes.value.offerName);
      if (!offer.ok) return offer;
      return deps.uow.run(scopeOf(command), async (tx) => {
        const current = await tx.store.findDeal(command.brandId, command.dealId, 'update');
        if (current === undefined) return err(notFound('Deal'));
        const now = deps.clock.now();
        const changed = applyDealChanges(current, changes.value, now);
        if (!changed.ok) return changed;
        const updated = await tx.store.updateDeal(changed.value);
        await audit(
          tx.effects,
          actorOf(command),
          now,
          'pipeline.deal_updated',
          { type: 'pipeline_deal', id: current.id },
          { fields: changedFields(changes.value) },
        );
        return ok(updated);
      });
    },

    moveDealStage: (command) =>
      deps.uow.run(scopeOf(command), async (tx) => {
        const current = await tx.store.findDeal(command.brandId, command.dealId, 'update');
        if (current === undefined) return err(notFound('Deal'));
        const now = deps.clock.now();
        const next = moveDealStage(current, command.move, now);
        if (!next.ok) return next;
        const moved = await tx.store.updateDeal(next.value);
        const change = { from: current.stage, to: moved.stage };
        await audit(
          tx.effects,
          actorOf(command),
          now,
          'pipeline.deal_stage_changed',
          { type: 'pipeline_deal', id: current.id },
          { ...change, lostReason: moved.lostReason },
        );
        // Ids and stages only: subscribers read the rest through the API.
        expectOk(
          await tx.effects.publish({
            aggregateType: 'pipeline_deal',
            aggregateId: current.id,
            eventType: 'pipeline.deal_stage_changed',
            payload: {
              dealId: current.id,
              brandId: command.brandId,
              accountId: current.accountId,
              ...change,
            },
            occurredAt: now,
          }),
        );
        return ok(moved);
      }),

    listDeals: (ref, filter, page) =>
      withBrand(ref, () =>
        deps.uow.run({ tenantId: ref.tenantId }, (tx) =>
          tx.store.listDeals(ref.brandId, filter, page),
        ),
      ),

    forecast: (ref) =>
      withBrand(ref, () =>
        deps.uow.run({ tenantId: ref.tenantId }, async (tx) => {
          const now = deps.clock.now();
          // 1 January of the current year, 00:00 in Bangkok (UTC+7, no daylight saving).
          const yearStart = new Date(`${bangkokDate(now).slice(0, 4)}-01-01T00:00:00+07:00`);
          // One connection per transaction: the reads run one after the other anyway.
          const settings = await tx.store.getSettings(ref.brandId);
          const deals = await tx.store.forecastDeals(ref.brandId, yearStart);
          return buildForecast(deals, (settings ?? DEFAULT_SETTINGS).stageProbabilities, now);
        }),
      ),
  };
}
