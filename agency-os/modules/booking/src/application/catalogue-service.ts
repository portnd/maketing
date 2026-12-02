import {
  AppError,
  err,
  ok,
  type Clock,
  type IdGenerator,
  type JsonObject,
  type Result,
} from '@agency-os/kernel';
import {
  DEFAULT_LATE_CANCELLATION_HOURS,
  validateArea,
  validateLateCancellationHours,
  validateProvider,
  validateService,
  validateTimeOff,
  validateWeeklyHours,
  type AreaInput,
  type ProviderInput,
  type ServiceInput,
  type TimeOffInput,
  type WeeklyWindow,
} from '../domain/catalogue.js';
import type { Actor, AreaId, ProviderId, ServiceId, TimeOffId } from '../domain/ids.js';
import type {
  AreaView,
  BookingScope,
  BookingTransaction,
  BookingUnitOfWork,
  ProviderView,
  ServiceView,
  SettingsView,
  TimeOffView,
} from './ports.js';
import { transact } from './transaction.js';

/**
 * A brand's bookable catalogue and its providers' schedules (people with `booking.manage`).
 * Every change is audited in the same transaction. Rows are deactivated, never deleted, because
 * bookings keep pointing at them.
 */
export interface CatalogueService {
  listServices(scope: BookingScope): Promise<readonly ServiceView[]>;
  createService(
    scope: BookingScope,
    input: ServiceInput,
    actor: Actor,
  ): Promise<Result<ServiceView, AppError>>;
  updateService(
    scope: BookingScope,
    id: ServiceId,
    input: ServiceInput,
    actor: Actor,
  ): Promise<Result<ServiceView, AppError>>;
  listProviders(scope: BookingScope): Promise<readonly ProviderView[]>;
  createProvider(
    scope: BookingScope,
    input: ProviderInput,
    actor: Actor,
  ): Promise<Result<ProviderView, AppError>>;
  updateProvider(
    scope: BookingScope,
    id: ProviderId,
    input: ProviderInput,
    actor: Actor,
  ): Promise<Result<ProviderView, AppError>>;
  listAreas(scope: BookingScope): Promise<readonly AreaView[]>;
  createArea(
    scope: BookingScope,
    input: AreaInput,
    actor: Actor,
  ): Promise<Result<AreaView, AppError>>;
  updateArea(
    scope: BookingScope,
    id: AreaId,
    input: AreaInput,
    actor: Actor,
  ): Promise<Result<AreaView, AppError>>;
  getWeeklyHours(
    scope: BookingScope,
    providerId: ProviderId,
  ): Promise<Result<readonly WeeklyWindow[], AppError>>;
  /** Replaces the provider's whole week (an empty list means no recurring hours). */
  replaceWeeklyHours(
    scope: BookingScope,
    providerId: ProviderId,
    windows: readonly WeeklyWindow[],
    actor: Actor,
  ): Promise<Result<readonly WeeklyWindow[], AppError>>;
  /** Absences that have not ended yet, earliest first. */
  listTimeOff(
    scope: BookingScope,
    providerId: ProviderId,
  ): Promise<Result<readonly TimeOffView[], AppError>>;
  addTimeOff(
    scope: BookingScope,
    providerId: ProviderId,
    input: TimeOffInput,
    actor: Actor,
  ): Promise<Result<TimeOffView, AppError>>;
  removeTimeOff(
    scope: BookingScope,
    providerId: ProviderId,
    timeOffId: TimeOffId,
    actor: Actor,
  ): Promise<Result<void, AppError>>;
  getSettings(scope: BookingScope): Promise<SettingsView>;
  updateSettings(
    scope: BookingScope,
    settings: SettingsView,
    actor: Actor,
  ): Promise<Result<SettingsView, AppError>>;
}

const notFound = (what: string) => new AppError('NOT_FOUND', `${what} not found`);

/** Far enough ahead to list every absence that has not ended. */
const FOREVER = new Date('9999-12-31T00:00:00Z');

export function createCatalogueService(deps: {
  readonly uow: BookingUnitOfWork;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}): CatalogueService {
  const audit = (
    tx: BookingTransaction,
    actor: Actor,
    action: string,
    target: { readonly type: string; readonly id: string },
    metadata: JsonObject,
  ) =>
    tx.effects.audit({
      occurredAt: deps.clock.now(),
      actor,
      action: `booking.${action}`,
      target,
      metadata,
    });

  const read = <T>(scope: BookingScope, work: (tx: BookingTransaction) => Promise<T>) =>
    deps.uow.run(scope.tenantId, work);

  async function requireProvider(tx: BookingTransaction, scope: BookingScope, id: ProviderId) {
    return (await tx.catalogue.getProvider(scope, id)) !== undefined;
  }

  return {
    listServices: (scope) => read(scope, (tx) => tx.catalogue.listServices(scope)),

    async createService(scope, input, actor) {
      const valid = validateService(input);
      if (!valid.ok) return valid;
      return transact(deps.uow, scope.tenantId, async (tx) => {
        const view = await tx.catalogue.insertService(
          scope,
          deps.ids.next<'ServiceId'>(),
          valid.value,
          deps.clock.now(),
        );
        await audit(
          tx,
          actor,
          'service_created',
          { type: 'booking_service', id: view.id },
          {
            brand_id: scope.brandId,
          },
        );
        return ok(view);
      });
    },

    async updateService(scope, id, input, actor) {
      const valid = validateService(input);
      if (!valid.ok) return valid;
      return transact(deps.uow, scope.tenantId, async (tx) => {
        const view = await tx.catalogue.updateService(scope, id, valid.value);
        if (view === undefined) return err(notFound('Service'));
        await audit(
          tx,
          actor,
          'service_updated',
          { type: 'booking_service', id },
          {
            brand_id: scope.brandId,
            active: view.active,
          },
        );
        return ok(view);
      });
    },

    listProviders: (scope) => read(scope, (tx) => tx.catalogue.listProviders(scope)),

    async createProvider(scope, input, actor) {
      const valid = validateProvider(input);
      if (!valid.ok) return valid;
      return transact(deps.uow, scope.tenantId, async (tx) => {
        const view = await tx.catalogue.insertProvider(
          scope,
          deps.ids.next<'ProviderId'>(),
          valid.value,
          deps.clock.now(),
        );
        await audit(
          tx,
          actor,
          'provider_created',
          { type: 'booking_provider', id: view.id },
          {
            brand_id: scope.brandId,
            services: view.serviceIds.length,
          },
        );
        return ok(view);
      });
    },

    async updateProvider(scope, id, input, actor) {
      const valid = validateProvider(input);
      if (!valid.ok) return valid;
      return transact(deps.uow, scope.tenantId, async (tx) => {
        const view = await tx.catalogue.updateProvider(scope, id, valid.value);
        if (view === undefined) return err(notFound('Provider'));
        await audit(
          tx,
          actor,
          'provider_updated',
          { type: 'booking_provider', id },
          {
            brand_id: scope.brandId,
            active: view.active,
            services: view.serviceIds.length,
          },
        );
        return ok(view);
      });
    },

    listAreas: (scope) => read(scope, (tx) => tx.catalogue.listAreas(scope)),

    async createArea(scope, input, actor) {
      const valid = validateArea(input);
      if (!valid.ok) return valid;
      return transact(deps.uow, scope.tenantId, async (tx) => {
        const view = await tx.catalogue.insertArea(
          scope,
          deps.ids.next<'AreaId'>(),
          valid.value,
          deps.clock.now(),
        );
        await audit(
          tx,
          actor,
          'area_created',
          { type: 'booking_area', id: view.id },
          {
            brand_id: scope.brandId,
          },
        );
        return ok(view);
      });
    },

    async updateArea(scope, id, input, actor) {
      const valid = validateArea(input);
      if (!valid.ok) return valid;
      return transact(deps.uow, scope.tenantId, async (tx) => {
        const view = await tx.catalogue.updateArea(scope, id, valid.value);
        if (view === undefined) return err(notFound('Area'));
        await audit(
          tx,
          actor,
          'area_updated',
          { type: 'booking_area', id },
          {
            brand_id: scope.brandId,
            active: view.active,
          },
        );
        return ok(view);
      });
    },

    async getWeeklyHours(scope, providerId) {
      return transact(deps.uow, scope.tenantId, async (tx) => {
        if (!(await requireProvider(tx, scope, providerId))) return err(notFound('Provider'));
        const windows = await tx.schedules.listWeeklyHours(scope, [providerId]);
        return ok(
          windows.map(({ weekday, startMinute, endMinute }) => ({
            weekday,
            startMinute,
            endMinute,
          })),
        );
      });
    },

    async replaceWeeklyHours(scope, providerId, windows, actor) {
      const valid = validateWeeklyHours(windows);
      if (!valid.ok) return valid;
      return transact(deps.uow, scope.tenantId, async (tx) => {
        if (!(await requireProvider(tx, scope, providerId))) return err(notFound('Provider'));
        await tx.schedules.replaceWeeklyHours(
          scope,
          providerId,
          valid.value.map((window) => ({ ...window, id: deps.ids.next() })),
        );
        await audit(
          tx,
          actor,
          'weekly_hours_replaced',
          { type: 'booking_provider', id: providerId },
          {
            brand_id: scope.brandId,
            windows: valid.value.length,
          },
        );
        return ok(valid.value);
      });
    },

    async listTimeOff(scope, providerId) {
      return transact(deps.uow, scope.tenantId, async (tx) => {
        if (!(await requireProvider(tx, scope, providerId))) return err(notFound('Provider'));
        return ok(
          await tx.schedules.listTimeOff(scope, [providerId], {
            start: deps.clock.now(),
            end: FOREVER,
          }),
        );
      });
    },

    async addTimeOff(scope, providerId, input, actor) {
      const valid = validateTimeOff(input);
      if (!valid.ok) return valid;
      return transact(deps.uow, scope.tenantId, async (tx) => {
        if (!(await requireProvider(tx, scope, providerId))) return err(notFound('Provider'));
        const view = await tx.schedules.insertTimeOff(
          scope,
          deps.ids.next<'TimeOffId'>(),
          providerId,
          valid.value,
        );
        await audit(
          tx,
          actor,
          'time_off_added',
          { type: 'booking_provider', id: providerId },
          {
            brand_id: scope.brandId,
            time_off_id: view.id,
          },
        );
        return ok(view);
      });
    },

    async removeTimeOff(scope, providerId, timeOffId, actor) {
      return transact(deps.uow, scope.tenantId, async (tx) => {
        if (!(await tx.schedules.deleteTimeOff(scope, providerId, timeOffId))) {
          return err(notFound('Time off'));
        }
        await audit(
          tx,
          actor,
          'time_off_removed',
          { type: 'booking_provider', id: providerId },
          {
            brand_id: scope.brandId,
            time_off_id: timeOffId,
          },
        );
        return ok(undefined);
      });
    },

    async getSettings(scope) {
      const stored = await read(scope, (tx) => tx.catalogue.getSettings(scope));
      return stored ?? { lateCancellationHours: DEFAULT_LATE_CANCELLATION_HOURS };
    },

    async updateSettings(scope, settings, actor) {
      const hours = validateLateCancellationHours(settings.lateCancellationHours);
      if (!hours.ok) return hours;
      return transact(deps.uow, scope.tenantId, async (tx) => {
        const saved = await tx.catalogue.saveSettings(scope, deps.ids.next(), {
          lateCancellationHours: hours.value,
        });
        await audit(
          tx,
          actor,
          'settings_updated',
          { type: 'booking_settings', id: scope.brandId },
          {
            late_cancellation_hours: saved.lateCancellationHours,
          },
        );
        return ok(saved);
      });
    },
  };
}
