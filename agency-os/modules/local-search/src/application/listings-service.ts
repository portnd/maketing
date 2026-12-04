import { err, ok, type AppError, type Result } from '@agency-os/kernel';
import type { LocationId } from '../domain/ids.js';
import { validateLocation, type Location, type LocationInput } from '../domain/location.js';
import {
  validateRatingSnapshot,
  type RatingSnapshot,
  type RatingSnapshotInput,
} from '../domain/rating.js';
import {
  actorOf,
  audit,
  notFound,
  scopeOf,
  withBrand,
  type Command,
  type LocalSearchDependencies,
} from './context.js';
import type { BrandRef, ConnectorStatus, ListingFacts, ReviewStats } from './ports.js';

/** Snapshots a listing's history shows (newest first): two years of weekly checks. */
export const MAX_SNAPSHOT_HISTORY = 104;

export interface LocationView extends Location {
  /** The newest rating snapshot, or null before the first. */
  readonly latestRating: RatingSnapshot | null;
}

export interface LocalSearchOverview {
  readonly gbp: ConnectorStatus;
  readonly locations: readonly LocationView[];
  readonly reviews: ReviewStats;
  readonly pendingReplies: number;
  readonly pendingRequests: number;
}

export interface ListingsService {
  /** The brand's listings with their latest rating, review numbers and what waits for approval. */
  overview(ref: BrandRef): Promise<Result<LocalSearchOverview, AppError>>;
  recordLocation(
    command: Command<{ location: LocationInput }>,
  ): Promise<Result<Location, AppError>>;
  updateLocation(
    command: Command<{ locationId: LocationId; location: LocationInput }>,
  ): Promise<Result<Location, AppError>>;
  recordRatingSnapshot(
    command: Command<{ locationId: LocationId; snapshot: RatingSnapshotInput }>,
  ): Promise<Result<RatingSnapshot, AppError>>;
  listRatingSnapshots(
    ref: BrandRef,
    locationId: LocationId,
  ): Promise<Result<readonly RatingSnapshot[], AppError>>;
  /** Asks the GBP API to sync: refused until API access (C5), with the reason. */
  syncFromGbp(ref: BrandRef): Promise<Result<never, AppError>>;
  /** For onboarding readiness: how many listings, managed and verified. */
  listingFacts(ref: BrandRef): Promise<ListingFacts>;
}

const target = (id: string) => ({ type: 'local_search_location', id });

export function createListingsService(deps: LocalSearchDependencies): ListingsService {
  return {
    overview: (ref) =>
      withBrand(deps, ref, () =>
        deps.uow.run({ tenantId: ref.tenantId }, async (tx) => {
          // One connection per transaction: the reads run one after the other anyway.
          const locations = await tx.store.listLocations(ref.brandId);
          const latest = await tx.store.latestSnapshots(ref.brandId);
          const reviews = await tx.store.reviewStats(ref.brandId);
          const pending = await tx.store.pendingApprovals(ref.brandId);
          const byLocation = new Map(latest.map((snapshot) => [snapshot.locationId, snapshot]));
          return ok({
            gbp: deps.gbp.status,
            locations: locations.map((location) => ({
              ...location,
              latestRating: byLocation.get(location.id) ?? null,
            })),
            reviews,
            pendingReplies: pending.replies,
            pendingRequests: pending.requests,
          });
        }),
      ),

    async recordLocation(command) {
      const fields = validateLocation(command.location);
      if (!fields.ok) return fields;
      return deps.uow.run(scopeOf(command), async (tx) => {
        const now = deps.clock.now();
        const inserted = await tx.store.insertLocation({
          ...fields.value,
          id: deps.ids.next<'LocationId'>(),
          brandId: command.brandId,
          createdBy: actorOf(command),
        });
        if (!inserted.ok) return inserted;
        await audit(
          tx.effects,
          actorOf(command),
          now,
          'local_search.location_recorded',
          target(inserted.value.id),
          {
            verified: inserted.value.verified,
            managerAccess: inserted.value.managerAccess,
            hasPlaceId: inserted.value.placeId !== null,
          },
        );
        return inserted;
      });
    },

    async updateLocation(command) {
      const fields = validateLocation(command.location);
      if (!fields.ok) return fields;
      return deps.uow.run(scopeOf(command), async (tx) => {
        const current = await tx.store.findLocation(command.brandId, command.locationId, 'update');
        if (current === undefined) return err(notFound('Location'));
        const updated = await tx.store.updateLocation({ ...current, ...fields.value });
        if (!updated.ok) return updated;
        await audit(
          tx.effects,
          actorOf(command),
          deps.clock.now(),
          'local_search.location_updated',
          target(current.id),
          {
            verified: updated.value.verified,
            managerAccess: updated.value.managerAccess,
            wasVerified: current.verified,
            hadManagerAccess: current.managerAccess,
          },
        );
        return updated;
      });
    },

    async recordRatingSnapshot(command) {
      const now = deps.clock.now();
      const fields = validateRatingSnapshot(command.snapshot, now);
      if (!fields.ok) return fields;
      return deps.uow.run(scopeOf(command), async (tx) => {
        const location = await tx.store.findLocation(command.brandId, command.locationId);
        if (location === undefined) return err(notFound('Location'));
        const inserted = await tx.store.insertSnapshot({
          ...fields.value,
          id: deps.ids.next<'RatingSnapshotId'>(),
          brandId: command.brandId,
          locationId: location.id,
          recordedBy: actorOf(command),
        });
        if (!inserted.ok) return inserted;
        await audit(
          tx.effects,
          actorOf(command),
          now,
          'local_search.rating_recorded',
          target(location.id),
          {
            capturedOn: inserted.value.capturedOn,
            ratingX100: inserted.value.ratingX100,
            reviewCount: inserted.value.reviewCount,
          },
        );
        return inserted;
      });
    },

    listRatingSnapshots: (ref, locationId) =>
      withBrand(deps, ref, () =>
        deps.uow.run({ tenantId: ref.tenantId }, async (tx) => {
          const location = await tx.store.findLocation(ref.brandId, locationId);
          if (location === undefined) return err(notFound('Location'));
          return ok(await tx.store.listSnapshots(ref.brandId, locationId, MAX_SNAPSHOT_HISTORY));
        }),
      ),

    syncFromGbp: (ref) => withBrand(deps, ref, () => deps.gbp.sync(ref)),

    listingFacts: (ref) =>
      deps.uow.run({ tenantId: ref.tenantId }, (tx) => tx.store.listingFacts(ref.brandId)),
  };
}
