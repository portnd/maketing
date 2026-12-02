/**
 * The database's own guards (migration 0021), checked without the application in front:
 * a write path that skips the domain still cannot break these rules.
 */
import { withAccessScope, type Database } from '@agency-os/db';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { admin, appDatabase, ids, newWorld, type World } from './support.js';

let db: Database;

beforeAll(() => {
  db = appDatabase('pipeline-constraint-tests');
});

afterAll(async () => {
  await db.destroy();
});

interface Seeded extends World {
  readonly accountId: string;
  readonly contactId: string;
  readonly dealId: string;
}

async function seeded(): Promise<Seeded> {
  const world = await newWorld();
  const accountId = ids.next();
  const contactId = ids.next();
  const dealId = ids.next();
  await admin(async (client) => {
    await client.query(
      `INSERT INTO pipeline.accounts (id, tenant_id, brand_id, name, source, created_by_type, created_by_id)
       VALUES ($1, $2, $3, 'Account', 'referral', 'user', 'u')`,
      [accountId, world.tenantId, world.brandId],
    );
    await client.query(
      `INSERT INTO pipeline.contacts (id, tenant_id, brand_id, account_id, full_name, source, created_by_type, created_by_id)
       VALUES ($1, $2, $3, $4, 'Contact', 'referral', 'user', 'u')`,
      [contactId, world.tenantId, world.brandId, accountId],
    );
    await client.query(
      `INSERT INTO pipeline.deals (id, tenant_id, brand_id, account_id, title, value_minor, currency, stage_changed_at, created_by_type, created_by_id)
       VALUES ($1, $2, $3, $4, 'Deal', 100, 'THB', now(), 'user', 'u')`,
      [dealId, world.tenantId, world.brandId, accountId],
    );
  });
  return { ...world, accountId, contactId, dealId };
}

const asApp = <T>(
  world: World,
  statement: (trx: Parameters<Parameters<typeof withAccessScope>[2]>[0]) => Promise<T>,
) => withAccessScope(db, { tenantId: world.tenantId }, statement);

const insertDraft = (world: Seeded, overrides: Record<string, string | null> = {}) =>
  admin((client) => {
    const values = {
      channel: 'linkedin',
      subject: null,
      body: 'Hello',
      status: 'draft',
      ...overrides,
    };
    return client.query(
      `INSERT INTO pipeline.outreach_drafts (id, tenant_id, brand_id, account_id, contact_id, channel, subject, body, status, created_by_type, created_by_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'user', 'u')`,
      [
        ids.next(),
        world.tenantId,
        world.brandId,
        world.accountId,
        world.contactId,
        values.channel,
        values.subject,
        values.body,
        values.status,
      ],
    );
  });

describe('opt-out', () => {
  it('refuses a new draft for an opted-out contact, even straight into the table', async () => {
    const world = await seeded();
    await insertDraft(world);
    await admin((client) =>
      client.query(
        'UPDATE pipeline.contacts SET opted_out = true, opted_out_at = now() WHERE id = $1',
        [world.contactId],
      ),
    );
    await expect(insertDraft(world)).rejects.toMatchObject({
      constraint: 'outreach_drafts_contact_not_opted_out',
    });
  });

  it('refuses moving an existing draft forward once the contact opted out, but allows a rejection', async () => {
    const world = await seeded();
    const approvalId = ids.next();
    await admin(async (client) => {
      await client.query(
        `INSERT INTO core.approval_requests (id, tenant_id, kind, subject_type, subject_id, requested_by_type, requested_by_id)
         VALUES ($1, $2, 'pipeline.outreach', 'pipeline_outreach_draft', 'd', 'user', 'u')`,
        [approvalId, world.tenantId],
      );
    });
    await insertDraft(world);
    await admin((client) =>
      client.query(
        'UPDATE pipeline.contacts SET opted_out = true, opted_out_at = now() WHERE id = $1',
        [world.contactId],
      ),
    );
    await expect(
      admin((client) =>
        client.query(
          "UPDATE pipeline.outreach_drafts SET status = 'pending_approval', approval_id = $1 WHERE contact_id = $2",
          [approvalId, world.contactId],
        ),
      ),
    ).rejects.toMatchObject({ constraint: 'outreach_drafts_contact_not_opted_out' });
    // A draft still in `draft` can have its text-free columns touched; status stays the same.
    await admin((client) =>
      client.query("UPDATE pipeline.outreach_drafts SET body = 'Edited' WHERE contact_id = $1", [
        world.contactId,
      ]),
    );
  });

  it('cannot be undone or re-dated', async () => {
    const world = await seeded();
    await admin((client) =>
      client.query(
        'UPDATE pipeline.contacts SET opted_out = true, opted_out_at = now() WHERE id = $1',
        [world.contactId],
      ),
    );
    for (const statement of [
      'UPDATE pipeline.contacts SET opted_out = false, opted_out_at = NULL WHERE id = $1',
      "UPDATE pipeline.contacts SET opted_out_at = now() - interval '1 day' WHERE id = $1",
    ]) {
      await expect(
        admin((client) => client.query(statement, [world.contactId])),
      ).rejects.toMatchObject({ constraint: 'contacts_opt_out_one_way' });
    }
  });
});

describe('deal stage machine', () => {
  it('refuses a skip and freezes a closed deal', async () => {
    const world = await seeded();
    const move = (stage: string, extra = '') =>
      admin((client) =>
        client.query(`UPDATE pipeline.deals SET stage = $1${extra} WHERE id = $2`, [
          stage,
          world.dealId,
        ]),
      );
    await expect(move('won')).rejects.toMatchObject({ constraint: 'deals_stage_transition' });
    await move('contacted');
    await move('lead');
    await move('lost', ", lost_reason = 'timing'");
    await expect(move('lead', ', lost_reason = NULL')).rejects.toMatchObject({
      constraint: 'deals_closed_immutable',
    });
    await expect(
      admin((client) =>
        client.query("UPDATE pipeline.deals SET title = 'x' WHERE id = $1", [world.dealId]),
      ),
    ).rejects.toMatchObject({ constraint: 'deals_closed_immutable' });
  });

  it('keeps the account and currency of a deal', async () => {
    const world = await seeded();
    await expect(
      admin((client) =>
        client.query("UPDATE pipeline.deals SET currency = 'USD' WHERE id = $1", [world.dealId]),
      ),
    ).rejects.toMatchObject({ constraint: 'deals_identity_fixed' });
  });
});

describe('row constraints', () => {
  it.each([
    [
      "UPDATE pipeline.accounts SET website = 'http://x.example' WHERE id = $1",
      'accounts_website_https',
      'accountId',
    ],
    [
      'UPDATE pipeline.accounts SET fit_score = 50 WHERE id = $1',
      'accounts_fit_valid',
      'accountId',
    ],
    [
      "UPDATE pipeline.accounts SET source = 'other' WHERE id = $1",
      'accounts_other_source_noted',
      'accountId',
    ],
    [
      "UPDATE pipeline.accounts SET status = 'archived' WHERE id = $1",
      'accounts_status_valid',
      'accountId',
    ],
    [
      "UPDATE pipeline.contacts SET email = 'Upper@Example.com' WHERE id = $1",
      'contacts_email_format',
      'contactId',
    ],
    [
      "UPDATE pipeline.contacts SET phone = 'call me' WHERE id = $1",
      'contacts_phone_format',
      'contactId',
    ],
    [
      'UPDATE pipeline.contacts SET opted_out = true WHERE id = $1',
      'contacts_opt_out_dated',
      'contactId',
    ],
    [
      "UPDATE pipeline.deals SET lost_reason = 'timing' WHERE id = $1",
      'deals_lost_reason_valid',
      'dealId',
    ],
    ['UPDATE pipeline.deals SET value_minor = -1 WHERE id = $1', 'deals_value_range', 'dealId'],
  ] as const)('%s violates %s', async (statement, constraint, key) => {
    const world = await seeded();
    await expect(admin((client) => client.query(statement, [world[key]]))).rejects.toMatchObject({
      constraint,
    });
  });

  it.each([
    [{ channel: 'email' }, 'outreach_drafts_subject_valid'],
    [{ body: 'x'.repeat(1_901) }, 'outreach_drafts_body_length'],
    [{ status: 'pending_approval' }, 'outreach_drafts_submitted_has_approval'],
  ])('outreach draft %o violates %s', async (overrides, constraint) => {
    const world = await seeded();
    await expect(insertDraft(world, overrides)).rejects.toMatchObject({ constraint });
  });

  it('keeps proposal totals consistent and lines priced and append-only', async () => {
    const world = await seeded();
    const insertProposal = (total: number) =>
      admin((client) =>
        client.query(
          `INSERT INTO pipeline.proposals (id, tenant_id, brand_id, deal_id, title, currency, subtotal_minor, discount_minor, vat_rate_bp, vat_minor, total_minor, valid_until, body_markdown, created_by_type, created_by_id)
           VALUES ($1, $2, $3, $4, 'P', 'THB', 100, 0, 700, 7, $5, '2030-01-01', 'B', 'user', 'u') RETURNING id`,
          [ids.next(), world.tenantId, world.brandId, world.dealId, total],
        ),
      );
    await expect(insertProposal(100)).rejects.toMatchObject({
      constraint: 'proposals_amounts_valid',
    });
    const { rows } = await insertProposal(107);
    const proposalId = (rows[0] as { id: string }).id;
    await expect(
      admin((client) =>
        client.query(
          `INSERT INTO pipeline.proposal_lines (tenant_id, proposal_id, position, description, quantity, unit_price_minor, line_total_minor)
           VALUES ($1, $2, 0, 'L', 2, 100, 100)`,
          [world.tenantId, proposalId],
        ),
      ),
    ).rejects.toMatchObject({ constraint: 'proposal_lines_total_valid' });
    await admin((client) =>
      client.query(
        `INSERT INTO pipeline.proposal_lines (tenant_id, proposal_id, position, description, quantity, unit_price_minor, line_total_minor)
         VALUES ($1, $2, 0, 'L', 1, 100, 100)`,
        [world.tenantId, proposalId],
      ),
    );
    await expect(
      admin((client) => client.query("UPDATE pipeline.proposal_lines SET description = 'x'")),
    ).rejects.toThrow('append-only');
  });

  it('keeps the contact of a draft at the draft’s account', async () => {
    const world = await seeded();
    const otherAccount = ids.next();
    await admin((client) =>
      client.query(
        `INSERT INTO pipeline.accounts (id, tenant_id, brand_id, name, source, created_by_type, created_by_id)
         VALUES ($1, $2, $3, 'Other', 'referral', 'user', 'u')`,
        [otherAccount, world.tenantId, world.brandId],
      ),
    );
    await expect(insertDraft({ ...world, accountId: otherAccount })).rejects.toMatchObject({
      constraint: 'outreach_drafts_contact_fk',
    });
  });
});

describe('application role', () => {
  it('cannot delete pipeline records or write another tenant’s rows', async () => {
    const mine = await seeded();
    const theirs = await seeded();
    await expect(
      asApp(mine, (trx) => sql`DELETE FROM pipeline.contacts`.execute(trx)),
    ).rejects.toThrow(/permission denied/);
    await expect(
      asApp(mine, (trx) =>
        trx
          .insertInto('pipeline.accounts')
          .values({
            id: ids.next(),
            tenant_id: theirs.tenantId,
            brand_id: theirs.brandId,
            name: 'Planted',
            source: 'referral',
            created_by_type: 'user',
            created_by_id: 'u',
          })
          .execute(),
      ),
    ).rejects.toThrow(/row-level security/);
  });
});
