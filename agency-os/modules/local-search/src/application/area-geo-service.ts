import { err, ok, type AppError, type Result } from '@agency-os/kernel';
import { resolvePlaybook } from '@agency-os/onboarding/contract';
import { planAreaPages, type AreaPage, type AreaSkipReason } from '../domain/area-page.js';
import {
  resolveFactCheck,
  validateGeoFactCheck,
  type FactCheckStatus,
  type GeoFactCheck,
  type GeoFactCheckInput,
} from '../domain/geo-fact-check.js';
import type { GeoFactCheckId } from '../domain/ids.js';
import { conflict } from '../domain/validation.js';
import {
  actorOf,
  audit,
  notFound,
  scopeOf,
  withBrand,
  type Command,
  type LocalSearchDependencies,
} from './context.js';
import type { BrandRef, GeoResearch, Page, PageOf } from './ports.js';

/** Fact checks the GEO view lists, newest first. */
export const GEO_VIEW_FACT_CHECKS = 100;

export interface AreaPageRun {
  readonly created: readonly AreaPage[];
  readonly skipped: readonly { readonly area: string; readonly reason: AreaSkipReason }[];
}

export interface GeoView {
  readonly research: GeoResearch;
  readonly factChecks: readonly GeoFactCheck[];
  /** Open fact checks: wrong answers whose source is not fixed yet. */
  readonly open: number;
}

export interface AreaGeoService {
  /**
   * Sends one page idea per searched-for service area to the Content Engine; areas already
   * planned, without a research keyword or over the per-run limit are listed as skipped.
   */
  generateAreaPages(command: Command): Promise<Result<AreaPageRun, AppError>>;
  listAreaPages(ref: BrandRef): Promise<Result<readonly AreaPage[], AppError>>;
  /** The research GEO baseline with the brand's fact checks. */
  geo(ref: BrandRef): Promise<Result<GeoView, AppError>>;
  recordFactCheck(
    command: Command<{ check: GeoFactCheckInput }>,
  ): Promise<Result<GeoFactCheck, AppError>>;
  listFactChecks(
    ref: BrandRef,
    filter: { readonly status?: FactCheckStatus | undefined },
    page: Page,
  ): Promise<Result<PageOf<GeoFactCheck>, AppError>>;
  resolveFactCheck(
    command: Command<{ factCheckId: GeoFactCheckId; note: string }>,
  ): Promise<Result<GeoFactCheck, AppError>>;
}

const factTarget = (id: string) => ({ type: 'local_search_geo_fact_check', id });

export function createAreaGeoService(deps: LocalSearchDependencies): AreaGeoService {
  return {
    async generateAreaPages(command) {
      const model = await deps.brands.brandModel(command);
      if (model === null) return err(notFound('Brand'));
      const profile = await deps.brands.approvedProfile(command);
      if (profile === null) {
        return err(
          conflict('Approve the Brand Profile first: area pages come from its service areas', {
            reason: 'profile_not_approved',
          }),
        );
      }
      const queries = await deps.research.keywordQueries(command);
      const planned = await deps.uow.run(scopeOf(command), (tx) =>
        tx.store.listAreaPages(command.brandId),
      );
      const plan = planAreaPages({
        serviceAreas: profile.serviceAreas,
        keywordQueries: queries,
        plannedKeys: new Set(planned.map((page) => page.areaKey)),
        playbook: resolvePlaybook(model),
      });
      const created: AreaPage[] = [];
      // One idea at a time: each is recorded right after the Content Engine accepts it, so a
      // refusal midway keeps what was already sent and the next run skips it.
      for (const idea of plan.ideas) {
        const item = await deps.content.createIdea(
          command,
          { title: idea.title, audience: idea.audience, goal: idea.goal, notes: idea.notes },
          actorOf(command),
        );
        if (!item.ok) return item;
        const recorded = await deps.uow.run(scopeOf(command), async (tx) => {
          const inserted = await tx.store.insertAreaPage({
            id: deps.ids.next<'AreaPageId'>(),
            brandId: command.brandId,
            area: idea.area,
            areaKey: idea.areaKey,
            keywords: idea.keywords,
            contentItemId: item.value.itemId,
            createdBy: actorOf(command),
          });
          if (!inserted.ok) return inserted;
          await audit(
            tx.effects,
            actorOf(command),
            deps.clock.now(),
            'local_search.area_page_planned',
            { type: 'local_search_area_page', id: inserted.value.id },
            { contentItemId: item.value.itemId, keywords: inserted.value.keywords.length },
          );
          return inserted;
        });
        if (!recorded.ok) return recorded;
        created.push(recorded.value);
      }
      return ok({ created, skipped: plan.skipped });
    },

    listAreaPages: (ref) =>
      withBrand(deps, ref, async () =>
        ok(
          await deps.uow.run({ tenantId: ref.tenantId }, (tx) =>
            tx.store.listAreaPages(ref.brandId),
          ),
        ),
      ),

    geo: (ref) =>
      withBrand(deps, ref, async () => {
        const research = await deps.research.geo(ref);
        const checks = await deps.uow.run({ tenantId: ref.tenantId }, (tx) =>
          tx.store.recentFactChecks(ref.brandId, GEO_VIEW_FACT_CHECKS),
        );
        return ok({ research, factChecks: checks.recent, open: checks.open });
      }),

    async recordFactCheck(command) {
      const now = deps.clock.now();
      const fields = validateGeoFactCheck(command.check, now);
      if (!fields.ok) return fields;
      if (fields.value.observationId !== null) {
        const research = await deps.research.geo(command);
        if (!research.observations.some((row) => row.id === fields.value.observationId)) {
          return err(notFound('GEO observation'));
        }
      }
      return deps.uow.run(scopeOf(command), async (tx) => {
        const inserted = await tx.store.insertFactCheck({
          ...fields.value,
          id: deps.ids.next<'GeoFactCheckId'>(),
          brandId: command.brandId,
          resolvedBy: null,
          resolvedAt: null,
          resolutionNote: null,
          createdBy: actorOf(command),
        });
        if (!inserted.ok) return inserted;
        await audit(
          tx.effects,
          actorOf(command),
          now,
          'local_search.geo_fact_checked',
          factTarget(inserted.value.id),
          {
            assistant: inserted.value.assistant,
            topic: inserted.value.topic,
            verdict: inserted.value.verdict,
            fixTarget: inserted.value.fixTarget,
          },
        );
        return inserted;
      });
    },

    listFactChecks: (ref, filter, page) =>
      withBrand(deps, ref, async () =>
        ok(
          await deps.uow.run({ tenantId: ref.tenantId }, (tx) =>
            tx.store.listFactChecks(ref.brandId, filter, page),
          ),
        ),
      ),

    resolveFactCheck: (command) =>
      deps.uow.run(scopeOf(command), async (tx) => {
        const check = await tx.store.findFactCheck(command.brandId, command.factCheckId, 'update');
        if (check === undefined) return err(notFound('GEO fact check'));
        const note = resolveFactCheck(check, command.note);
        if (!note.ok) return note;
        const now = deps.clock.now();
        const fixed = await tx.store.updateFactCheck({
          ...check,
          status: 'fixed',
          resolvedBy: command.userId,
          resolvedAt: now,
          resolutionNote: note.value,
        });
        await audit(
          tx.effects,
          actorOf(command),
          now,
          'local_search.geo_fact_fixed',
          factTarget(fixed.id),
          {
            fixTarget: fixed.fixTarget,
          },
        );
        return ok(fixed);
      }),
  };
}
