import {
  ACCOUNT_STATUSES,
  DATA_SOURCES,
  DEAL_STAGES,
  ICP_LIMITS,
  LOST_REASONS,
  MAX_ACCOUNT_NAME_CHARS,
  MAX_BODY_CHARS,
  MAX_CONTACT_NAME_CHARS,
  MAX_CONTACT_ROLE_CHARS,
  MAX_DEAL_TITLE_CHARS,
  MAX_DECISION_NOTE_CHARS,
  MAX_EMAIL_LENGTH,
  MAX_FIT_REASON_CHARS,
  MAX_LABEL_CHARS,
  MAX_LINE_DESCRIPTION_CHARS,
  MAX_LINES,
  MAX_LOST_NOTE_CHARS,
  MAX_MONEY_MINOR,
  MAX_OFFER_NAME_CHARS,
  MAX_OFFER_TEXT_CHARS,
  MAX_PHONE_LENGTH,
  MAX_PROPOSAL_BODY_CHARS,
  MAX_PROPOSAL_TITLE_CHARS,
  MAX_QUANTITY,
  MAX_SOURCE_NOTE_CHARS,
  MAX_SUBJECT_CHARS,
  MAX_URL_LENGTH,
  MAX_VAT_RATE_BP,
  OPEN_STAGES,
  OUTREACH_CHANNELS,
  PROPOSAL_OUTCOMES,
  PROPOSAL_STATUSES,
  REVIEW_STATUSES,
  SIZE_BANDS,
} from '@agency-os/pipeline/contract';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { access, requireTenantScope } from '../http/access.js';
import { decodeIdCursor, encodeIdCursor } from '../http/cursor.js';
import type { IdPage, PipelinePort } from '../ports.js';

const brandParams = z.object({ tenantId: z.uuid(), brandId: z.uuid() });
const accountParams = brandParams.extend({ accountId: z.uuid() });
const contactParams = brandParams.extend({ contactId: z.uuid() });
const dealParams = brandParams.extend({ dealId: z.uuid() });
const draftParams = brandParams.extend({ draftId: z.uuid() });
const proposalParams = brandParams.extend({ proposalId: z.uuid() });

const isoDate = z.iso.date();
const money = z.int().min(0).max(MAX_MONEY_MINOR);
const percent = z.int().min(0).max(100);
const https = z.url({ protocol: /^https$/ }).max(MAX_URL_LENGTH);
const actor = z.object({ type: z.enum(['user', 'agent', 'system']), id: z.string() });
const stageProbabilities = z.strictObject(
  Object.fromEntries(OPEN_STAGES.map((stage) => [stage, percent])) as Record<
    (typeof OPEN_STAGES)[number],
    typeof percent
  >,
);

const settingsView = z.object({
  configured: z.boolean(),
  icp: z.object({
    industries: z.array(z.string()),
    sizeBands: z.array(z.enum(SIZE_BANDS)),
    regions: z.array(z.string()),
    roles: z.array(z.string()),
    notes: z.string().optional(),
  }),
  stageProbabilities,
});

const accountView = z.object({
  id: z.uuid(),
  name: z.string(),
  website: z.string().optional(),
  industry: z.string().optional(),
  sizeBand: z.enum(SIZE_BANDS).optional(),
  region: z.string().optional(),
  fitScore: z.int().optional(),
  fitReason: z.string().optional(),
  status: z.enum(ACCOUNT_STATUSES),
  source: z.enum(DATA_SOURCES),
  sourceNote: z.string().optional(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

const contactView = z.object({
  id: z.uuid(),
  accountId: z.uuid(),
  fullName: z.string(),
  role: z.string().optional(),
  email: z.string().optional(),
  phone: z.string().optional(),
  source: z.enum(DATA_SOURCES),
  sourceNote: z.string().optional(),
  optedOut: z.boolean(),
  optedOutAt: z.iso.datetime().optional(),
  createdAt: z.iso.datetime(),
});

const dealView = z.object({
  id: z.uuid(),
  accountId: z.uuid(),
  title: z.string(),
  offerText: z.string().optional(),
  offerName: z.string().optional(),
  valueMinor: z.int(),
  currency: z.string(),
  stage: z.enum(DEAL_STAGES),
  expectedCloseDate: isoDate.optional(),
  lostReason: z.enum(LOST_REASONS).optional(),
  lostNote: z.string().optional(),
  stageChangedAt: z.iso.datetime(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

const bucket = z.object({ weightedMinor: z.int(), openMinor: z.int(), dealCount: z.int() });
const forecastView = z.object({
  asOf: isoDate,
  currencies: z.array(
    z.object({
      currency: z.string(),
      months: z.array(bucket.extend({ month: z.string() })),
      unscheduled: bucket,
      weightedTotalMinor: z.int(),
      openTotalMinor: z.int(),
      wonToDateMinor: z.int(),
      wonCount: z.int(),
    }),
  ),
});

const reviewFields = {
  approvalId: z.uuid().optional(),
  decidedBy: z.uuid().optional(),
  decidedAt: z.iso.datetime().optional(),
  decisionNote: z.string().optional(),
  sentBy: z.uuid().optional(),
  sentAt: z.iso.datetime().optional(),
  createdBy: actor,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
};

const outreachView = z.object({
  id: z.uuid(),
  accountId: z.uuid(),
  contactId: z.uuid(),
  dealId: z.uuid().optional(),
  channel: z.enum(OUTREACH_CHANNELS),
  subject: z.string().optional(),
  body: z.string(),
  status: z.enum(REVIEW_STATUSES),
  ...reviewFields,
});

const proposalView = z.object({
  id: z.uuid(),
  dealId: z.uuid(),
  title: z.string(),
  currency: z.string(),
  lines: z.array(
    z.object({
      description: z.string(),
      quantity: z.int(),
      unitPriceMinor: z.int(),
      lineTotalMinor: z.int(),
    }),
  ),
  subtotalMinor: z.int(),
  discountMinor: z.int(),
  vatRateBp: z.int(),
  vatMinor: z.int(),
  totalMinor: z.int(),
  validUntil: isoDate,
  bodyMarkdown: z.string(),
  status: z.enum(PROPOSAL_STATUSES),
  outcomeAt: z.iso.datetime().optional(),
  ...reviewFields,
});

const pageQuery = {
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().max(256).optional(),
};

const label = z.string().max(MAX_LABEL_CHARS);
const labels = z.array(label).max(ICP_LIMITS.industries.maxItems);

const decisionBody = z.strictObject({
  decision: z.enum(['approve', 'reject']),
  note: z.string().max(MAX_DECISION_NOTE_CHARS).optional(),
});

const TAGS = ['pipeline'];

/**
 * The B2B pipeline (ADR 0036, ACTION_PLAN §6 W10–W11): ICP, accounts, contacts with their
 * source and opt-out, deals and their stages, the forecast, and outreach drafts and proposals
 * that a person approves (`pipeline.approve`) and a person sends. Nothing here sends anything.
 * Contacts are personal data: the API never logs request or response bodies, and the audit log
 * records ids only.
 */
export const pipelineRoutes: FastifyPluginCallbackZod<{ pipeline: PipelinePort }> = (
  app,
  options,
  done,
) => {
  const pipeline = options.pipeline;
  const base = '/v1/tenants/:tenantId/brands/:brandId/pipeline';
  const unwrap = <T>(result: { ok: true; value: T } | { ok: false; error: Error }): T => {
    if (!result.ok) throw result.error;
    return result.value;
  };
  const pageOf = (query: { limit: number; cursor?: string | undefined }) => {
    if (query.cursor === undefined) return { limit: query.limit };
    const after = decodeIdCursor(query.cursor);
    if (!after.ok) throw after.error;
    return { limit: query.limit, after: after.value };
  };
  const listOf = <T>(page: IdPage<T>) => ({
    items: [...page.items],
    ...(page.nextAfter !== undefined && { nextCursor: encodeIdCursor(page.nextAfter) }),
  });

  // ICP and pipeline settings.

  app.get(
    `${base}/icp`,
    {
      config: { access: access.tenant('pipeline.read') },
      schema: {
        summary: "A brand's ICP and the win probability of each open deal stage",
        description:
          '`configured: false` with an empty ICP and the default probabilities until saved.',
        tags: TAGS,
        params: brandParams,
        response: { 200: settingsView },
      },
    },
    async (request) => {
      const scope = requireTenantScope(request.principal);
      return unwrap(await pipeline.getSettings(scope, request.params.brandId));
    },
  );

  app.put(
    `${base}/icp`,
    {
      config: { access: access.tenant('pipeline.write') },
      schema: {
        summary: "Replace a brand's ICP and stage probabilities",
        description:
          'Labels are trimmed and deduplicated. Probabilities are whole percents that never fall ' +
          'from one stage to the next; left out, they are the defaults (10/20/50/70).',
        tags: TAGS,
        params: brandParams,
        body: z.strictObject({
          industries: labels,
          sizeBands: z.array(z.enum(SIZE_BANDS)).max(SIZE_BANDS.length),
          regions: labels,
          roles: labels,
          notes: z.string().max(ICP_LIMITS.notesChars).optional(),
          stageProbabilities: stageProbabilities.optional(),
        }),
        response: { 200: settingsView },
      },
    },
    async (request) => {
      const scope = requireTenantScope(request.principal);
      return unwrap(await pipeline.saveSettings(scope, request.params.brandId, request.body));
    },
  );

  // Accounts.

  app.get(
    `${base}/accounts`,
    {
      config: { access: access.tenant('pipeline.read') },
      schema: {
        summary: "A brand's accounts, oldest first",
        tags: TAGS,
        params: brandParams,
        querystring: z.object({ ...pageQuery, status: z.enum(ACCOUNT_STATUSES).optional() }),
        response: {
          200: z.object({ items: z.array(accountView), nextCursor: z.string().optional() }),
        },
      },
    },
    async (request) => {
      const scope = requireTenantScope(request.principal);
      const { status } = request.query;
      return listOf(
        unwrap(
          await pipeline.listAccounts(
            scope,
            request.params.brandId,
            { status },
            pageOf(request.query),
          ),
        ),
      );
    },
  );

  app.post(
    `${base}/accounts`,
    {
      config: { access: access.tenant('pipeline.write') },
      schema: {
        summary: 'Add an account (organisation), with where the record came from',
        description:
          "source is required: referral, inbound, event, public_website (the organisation's own " +
          'pages), linkedin_manual (looked up by a person, never scraped) or other (with a ' +
          'sourceNote). A fit score needs a reason. One account per name per brand (409).',
        tags: TAGS,
        params: brandParams,
        body: z.strictObject({
          name: z.string().max(MAX_ACCOUNT_NAME_CHARS),
          website: https.optional(),
          industry: label.optional(),
          sizeBand: z.enum(SIZE_BANDS).optional(),
          region: label.optional(),
          fitScore: percent.optional(),
          fitReason: z.string().max(MAX_FIT_REASON_CHARS).optional(),
          source: z.enum(DATA_SOURCES),
          sourceNote: z.string().max(MAX_SOURCE_NOTE_CHARS).optional(),
        }),
        response: { 201: accountView },
      },
    },
    async (request, reply) => {
      const scope = requireTenantScope(request.principal);
      const account = unwrap(
        await pipeline.createAccount(scope, request.params.brandId, request.body),
      );
      return reply.code(201).send(account);
    },
  );

  app.get(
    `${base}/accounts/:accountId`,
    {
      config: { access: access.tenant('pipeline.read') },
      schema: {
        summary: 'One account',
        tags: TAGS,
        params: accountParams,
        response: { 200: accountView },
      },
    },
    async (request) => {
      const scope = requireTenantScope(request.principal);
      return unwrap(
        await pipeline.getAccount(scope, request.params.brandId, request.params.accountId),
      );
    },
  );

  app.patch(
    `${base}/accounts/:accountId`,
    {
      config: { access: access.tenant('pipeline.write') },
      schema: {
        summary: "Change an account's details, fit or status",
        description:
          'A field left out stays; null clears an optional one. fit sets score and reason together. ' +
          'Audited with the changed field names only.',
        tags: TAGS,
        params: accountParams,
        body: z.strictObject({
          name: z.string().max(MAX_ACCOUNT_NAME_CHARS).optional(),
          website: https.nullable().optional(),
          industry: label.nullable().optional(),
          sizeBand: z.enum(SIZE_BANDS).nullable().optional(),
          region: label.nullable().optional(),
          fit: z
            .strictObject({
              score: percent.nullable(),
              reason: z.string().max(MAX_FIT_REASON_CHARS).nullable(),
            })
            .optional(),
          status: z.enum(ACCOUNT_STATUSES).optional(),
        }),
        response: { 200: accountView },
      },
    },
    async (request) => {
      const scope = requireTenantScope(request.principal);
      return unwrap(
        await pipeline.updateAccount(
          scope,
          request.params.brandId,
          request.params.accountId,
          request.body,
        ),
      );
    },
  );

  // Contacts.

  app.get(
    `${base}/accounts/:accountId/contacts`,
    {
      config: { access: access.tenant('pipeline.read') },
      schema: {
        summary: 'The contacts at an account (personal data)',
        tags: TAGS,
        params: accountParams,
        response: { 200: z.object({ items: z.array(contactView) }) },
      },
    },
    async (request) => {
      const scope = requireTenantScope(request.principal);
      const items = unwrap(
        await pipeline.listContacts(scope, request.params.brandId, request.params.accountId),
      );
      return { items: [...items] };
    },
  );

  app.post(
    `${base}/accounts/:accountId/contacts`,
    {
      config: { access: access.tenant('pipeline.write') },
      schema: {
        summary: 'Add a contact at an account, with where the record came from',
        description:
          'Business email and phone only. The audit log records the contact id and source, never ' +
          'the name, email or phone. The same email twice at one account is refused (409).',
        tags: TAGS,
        params: accountParams,
        body: z.strictObject({
          fullName: z.string().max(MAX_CONTACT_NAME_CHARS),
          role: z.string().max(MAX_CONTACT_ROLE_CHARS).optional(),
          email: z.string().max(MAX_EMAIL_LENGTH).optional(),
          phone: z.string().max(MAX_PHONE_LENGTH).optional(),
          source: z.enum(DATA_SOURCES),
          sourceNote: z.string().max(MAX_SOURCE_NOTE_CHARS).optional(),
        }),
        response: { 201: contactView },
      },
    },
    async (request, reply) => {
      const scope = requireTenantScope(request.principal);
      const contact = unwrap(
        await pipeline.addContact(
          scope,
          request.params.brandId,
          request.params.accountId,
          request.body,
        ),
      );
      return reply.code(201).send(contact);
    },
  );

  app.post(
    `${base}/contacts/:contactId/opt-out`,
    {
      config: { access: access.tenant('pipeline.write') },
      schema: {
        summary: 'Record that a contact asked not to be contacted (one-way)',
        description:
          'From then on no outreach can be drafted, submitted, approved or marked sent for them. ' +
          'Repeating it keeps the first time. Opting back in needs recorded consent (not in v1).',
        tags: TAGS,
        params: contactParams,
        response: { 200: contactView },
      },
    },
    async (request) => {
      const scope = requireTenantScope(request.principal);
      return unwrap(
        await pipeline.optOutContact(scope, request.params.brandId, request.params.contactId),
      );
    },
  );

  // Deals and the forecast.

  app.get(
    `${base}/deals`,
    {
      config: { access: access.tenant('pipeline.read') },
      schema: {
        summary: "A brand's deals, oldest first, optionally by stage or account",
        tags: TAGS,
        params: brandParams,
        querystring: z.object({
          ...pageQuery,
          stage: z.enum(DEAL_STAGES).optional(),
          accountId: z.uuid().optional(),
        }),
        response: {
          200: z.object({ items: z.array(dealView), nextCursor: z.string().optional() }),
        },
      },
    },
    async (request) => {
      const scope = requireTenantScope(request.principal);
      const { stage, accountId } = request.query;
      return listOf(
        unwrap(
          await pipeline.listDeals(
            scope,
            request.params.brandId,
            { stage, accountId },
            pageOf(request.query),
          ),
        ),
      );
    },
  );

  app.post(
    `${base}/deals`,
    {
      config: { access: access.tenant('pipeline.write') },
      schema: {
        summary: 'Open a deal with an account; it starts as a lead',
        description:
          'valueMinor is in minor units (satang). offerName, when given, must be an offer of the ' +
          "brand's approved profile. Currency defaults to THB and never changes afterwards.",
        tags: TAGS,
        params: brandParams,
        body: z.strictObject({
          accountId: z.uuid(),
          title: z.string().max(MAX_DEAL_TITLE_CHARS),
          offerText: z.string().max(MAX_OFFER_TEXT_CHARS).optional(),
          offerName: z.string().max(MAX_OFFER_NAME_CHARS).optional(),
          valueMinor: money,
          currency: z
            .string()
            .regex(/^[A-Z]{3}$/)
            .optional(),
          expectedCloseDate: isoDate.optional(),
        }),
        response: { 201: dealView },
      },
    },
    async (request, reply) => {
      const scope = requireTenantScope(request.principal);
      const deal = unwrap(await pipeline.createDeal(scope, request.params.brandId, request.body));
      return reply.code(201).send(deal);
    },
  );

  app.get(
    `${base}/deals/:dealId`,
    {
      config: { access: access.tenant('pipeline.read') },
      schema: { summary: 'One deal', tags: TAGS, params: dealParams, response: { 200: dealView } },
    },
    async (request) => {
      const scope = requireTenantScope(request.principal);
      return unwrap(await pipeline.getDeal(scope, request.params.brandId, request.params.dealId));
    },
  );

  app.patch(
    `${base}/deals/:dealId`,
    {
      config: { access: access.tenant('pipeline.write') },
      schema: {
        summary: "Change an open deal's title, offer, value or expected close date",
        description: 'A won or lost deal no longer changes (409). null clears an optional field.',
        tags: TAGS,
        params: dealParams,
        body: z.strictObject({
          title: z.string().max(MAX_DEAL_TITLE_CHARS).optional(),
          offerText: z.string().max(MAX_OFFER_TEXT_CHARS).nullable().optional(),
          offerName: z.string().max(MAX_OFFER_NAME_CHARS).nullable().optional(),
          valueMinor: money.optional(),
          expectedCloseDate: isoDate.nullable().optional(),
        }),
        response: { 200: dealView },
      },
    },
    async (request) => {
      const scope = requireTenantScope(request.principal);
      return unwrap(
        await pipeline.updateDeal(
          scope,
          request.params.brandId,
          request.params.dealId,
          request.body,
        ),
      );
    },
  );

  app.post(
    `${base}/deals/:dealId/stage`,
    {
      config: { access: access.tenant('pipeline.write') },
      schema: {
        summary: 'Move a deal to another stage',
        description:
          'Allowed: lead → contacted; contacted → proposal_sent or back to lead; proposal_sent → ' +
          'negotiating or won; negotiating → won or back to proposal_sent; any open stage → lost ' +
          '(with lostReason). won and lost are final. Other moves are 409. Audited and published ' +
          'as `pipeline.deal_stage_changed` (ids and stages only).',
        tags: TAGS,
        params: dealParams,
        body: z.strictObject({
          stage: z.enum(DEAL_STAGES),
          lostReason: z.enum(LOST_REASONS).optional(),
          lostNote: z.string().max(MAX_LOST_NOTE_CHARS).optional(),
        }),
        response: { 200: dealView },
      },
    },
    async (request) => {
      const scope = requireTenantScope(request.principal);
      return unwrap(
        await pipeline.moveDealStage(
          scope,
          request.params.brandId,
          request.params.dealId,
          request.body,
        ),
      );
    },
  );

  app.get(
    `${base}/forecast`,
    {
      config: { access: access.tenant('pipeline.read') },
      schema: {
        summary: 'Weighted pipeline per month and won this year, per currency',
        description:
          'An open deal counts at value × its stage probability in the month of its expected close ' +
          'date (past dates count in the current month); without a date it is unscheduled. Each ' +
          'bucket is Σ(value × probability) / 100 rounded down. Won to date: deals won since 1 ' +
          'January (Bangkok) at full value. Amounts in minor units.',
        tags: TAGS,
        params: brandParams,
        response: { 200: forecastView },
      },
    },
    async (request) => {
      const scope = requireTenantScope(request.principal);
      return unwrap(await pipeline.forecast(scope, request.params.brandId));
    },
  );

  // Outreach drafts.

  app.get(
    `${base}/outreach`,
    {
      config: { access: access.tenant('pipeline.read') },
      schema: {
        summary: 'Outreach drafts, oldest first, optionally by status or account',
        tags: TAGS,
        params: brandParams,
        querystring: z.object({
          ...pageQuery,
          status: z.enum(REVIEW_STATUSES).optional(),
          accountId: z.uuid().optional(),
        }),
        response: {
          200: z.object({ items: z.array(outreachView), nextCursor: z.string().optional() }),
        },
      },
    },
    async (request) => {
      const scope = requireTenantScope(request.principal);
      const { status, accountId } = request.query;
      return listOf(
        unwrap(
          await pipeline.listOutreach(
            scope,
            request.params.brandId,
            { status, accountId },
            pageOf(request.query),
          ),
        ),
      );
    },
  );

  app.post(
    `${base}/outreach`,
    {
      config: { access: access.tenant('pipeline.write') },
      schema: {
        summary: 'Save an outreach draft for one contact',
        description:
          'Refused (409) when the contact opted out. An email needs a subject; LinkedIn bodies stop ' +
          'at 1,900 characters, email and call scripts at 5,000. The deal, when given, must be ' +
          'with the same account. Nothing is sent: submit it for approval next.',
        tags: TAGS,
        params: brandParams,
        body: z.strictObject({
          contactId: z.uuid(),
          dealId: z.uuid().optional(),
          channel: z.enum(OUTREACH_CHANNELS),
          subject: z.string().max(MAX_SUBJECT_CHARS).optional(),
          body: z.string().max(Math.max(...Object.values(MAX_BODY_CHARS))),
        }),
        response: { 201: outreachView },
      },
    },
    async (request, reply) => {
      const scope = requireTenantScope(request.principal);
      const draft = unwrap(
        await pipeline.draftOutreach(scope, request.params.brandId, request.body),
      );
      return reply.code(201).send(draft);
    },
  );

  app.get(
    `${base}/outreach/:draftId`,
    {
      config: { access: access.tenant('pipeline.read') },
      schema: {
        summary: 'One outreach draft',
        tags: TAGS,
        params: draftParams,
        response: { 200: outreachView },
      },
    },
    async (request) => {
      const scope = requireTenantScope(request.principal);
      return unwrap(
        await pipeline.getOutreach(scope, request.params.brandId, request.params.draftId),
      );
    },
  );

  app.post(
    `${base}/outreach/:draftId/submission`,
    {
      config: { access: access.tenant('pipeline.write') },
      schema: {
        summary: 'Submit a draft for approval',
        description:
          'Opens a `pipeline.outreach` approval request in the same transaction. Decided only ' +
          'through the decision route below (the generic approvals route refuses it).',
        tags: TAGS,
        params: draftParams,
        response: { 200: outreachView },
      },
    },
    async (request) => {
      const scope = requireTenantScope(request.principal);
      return unwrap(
        await pipeline.submitOutreach(scope, request.params.brandId, request.params.draftId),
      );
    },
  );

  app.post(
    `${base}/outreach/:draftId/decision`,
    {
      config: { access: access.tenant('pipeline.approve') },
      schema: {
        summary: 'Approve or reject a submitted draft (exactly once)',
        description: 'Approval is refused (409) once the contact opted out; rejection is not.',
        tags: TAGS,
        params: draftParams,
        body: decisionBody,
        response: { 200: outreachView },
      },
    },
    async (request) => {
      const scope = requireTenantScope(request.principal);
      return unwrap(
        await pipeline.decideOutreach(
          scope,
          request.params.brandId,
          request.params.draftId,
          request.body,
        ),
      );
    },
  );

  app.post(
    `${base}/outreach/:draftId/sent`,
    {
      config: { access: access.tenant('pipeline.write') },
      schema: {
        summary: 'Record that a person sent an approved draft',
        description: 'The system sends nothing; this records who sent it and when.',
        tags: TAGS,
        params: draftParams,
        response: { 200: outreachView },
      },
    },
    async (request) => {
      const scope = requireTenantScope(request.principal);
      return unwrap(
        await pipeline.markOutreachSent(scope, request.params.brandId, request.params.draftId),
      );
    },
  );

  // Proposals.

  app.get(
    `${base}/proposals`,
    {
      config: { access: access.tenant('pipeline.read') },
      schema: {
        summary: 'Proposals, oldest first, optionally by status or deal',
        tags: TAGS,
        params: brandParams,
        querystring: z.object({
          ...pageQuery,
          status: z.enum(PROPOSAL_STATUSES).optional(),
          dealId: z.uuid().optional(),
        }),
        response: {
          200: z.object({ items: z.array(proposalView), nextCursor: z.string().optional() }),
        },
      },
    },
    async (request) => {
      const scope = requireTenantScope(request.principal);
      const { status, dealId } = request.query;
      return listOf(
        unwrap(
          await pipeline.listProposals(
            scope,
            request.params.brandId,
            { status, dealId },
            pageOf(request.query),
          ),
        ),
      );
    },
  );

  app.post(
    `${base}/proposals`,
    {
      config: { access: access.tenant('pipeline.write') },
      schema: {
        summary: 'Save a proposal for an open deal; the system computes the totals',
        description:
          'Line totals, subtotal, discount (before VAT), VAT (rate in basis points, Thai 7% = 700 ' +
          'when left out, rounded half up to the satang on the taxable amount) and total are ' +
          "computed here in integer minor units. Currency is the deal's. Valid from today to a " +
          'year ahead (Bangkok).',
        tags: TAGS,
        params: brandParams,
        body: z.strictObject({
          dealId: z.uuid(),
          title: z.string().max(MAX_PROPOSAL_TITLE_CHARS),
          lines: z
            .array(
              z.strictObject({
                description: z.string().max(MAX_LINE_DESCRIPTION_CHARS),
                quantity: z.int().min(1).max(MAX_QUANTITY),
                unitPriceMinor: money,
              }),
            )
            .min(1)
            .max(MAX_LINES),
          discountMinor: money.optional(),
          vatRateBp: z.int().min(0).max(MAX_VAT_RATE_BP).optional(),
          validUntil: isoDate,
          bodyMarkdown: z.string().max(MAX_PROPOSAL_BODY_CHARS),
        }),
        response: { 201: proposalView },
      },
    },
    async (request, reply) => {
      const scope = requireTenantScope(request.principal);
      const proposal = unwrap(
        await pipeline.draftProposal(scope, request.params.brandId, request.body),
      );
      return reply.code(201).send(proposal);
    },
  );

  app.get(
    `${base}/proposals/:proposalId`,
    {
      config: { access: access.tenant('pipeline.read') },
      schema: {
        summary: 'One proposal',
        tags: TAGS,
        params: proposalParams,
        response: { 200: proposalView },
      },
    },
    async (request) => {
      const scope = requireTenantScope(request.principal);
      return unwrap(
        await pipeline.getProposal(scope, request.params.brandId, request.params.proposalId),
      );
    },
  );

  app.post(
    `${base}/proposals/:proposalId/submission`,
    {
      config: { access: access.tenant('pipeline.write') },
      schema: {
        summary: 'Submit a proposal for approval',
        description: 'Opens a `pipeline.proposal` approval request; refused (409) once expired.',
        tags: TAGS,
        params: proposalParams,
        response: { 200: proposalView },
      },
    },
    async (request) => {
      const scope = requireTenantScope(request.principal);
      return unwrap(
        await pipeline.submitProposal(scope, request.params.brandId, request.params.proposalId),
      );
    },
  );

  app.post(
    `${base}/proposals/:proposalId/decision`,
    {
      config: { access: access.tenant('pipeline.approve') },
      schema: {
        summary: 'Approve or reject a submitted proposal (exactly once)',
        description: 'Approval of a proposal past its validity date is refused (409).',
        tags: TAGS,
        params: proposalParams,
        body: decisionBody,
        response: { 200: proposalView },
      },
    },
    async (request) => {
      const scope = requireTenantScope(request.principal);
      return unwrap(
        await pipeline.decideProposal(
          scope,
          request.params.brandId,
          request.params.proposalId,
          request.body,
        ),
      );
    },
  );

  app.post(
    `${base}/proposals/:proposalId/sent`,
    {
      config: { access: access.tenant('pipeline.write') },
      schema: {
        summary: 'Record that a person sent an approved proposal',
        tags: TAGS,
        params: proposalParams,
        response: { 200: proposalView },
      },
    },
    async (request) => {
      const scope = requireTenantScope(request.principal);
      return unwrap(
        await pipeline.markProposalSent(scope, request.params.brandId, request.params.proposalId),
      );
    },
  );

  app.post(
    `${base}/proposals/:proposalId/outcome`,
    {
      config: { access: access.tenant('pipeline.write') },
      schema: {
        summary: "Record the client's answer to a sent proposal",
        tags: TAGS,
        params: proposalParams,
        body: z.strictObject({ outcome: z.enum(PROPOSAL_OUTCOMES) }),
        response: { 200: proposalView },
      },
    },
    async (request) => {
      const scope = requireTenantScope(request.principal);
      return unwrap(
        await pipeline.recordProposalOutcome(
          scope,
          request.params.brandId,
          request.params.proposalId,
          request.body.outcome,
        ),
      );
    },
  );

  done();
};
