/** Invariants enforced by the database itself, independent of application code. */
import { uuidV7Generator } from '@agency-os/kernel';
import { createHash } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { asAdmin, seedTenantWithMember, type SeededTenant } from './support.js';

const expectInsertFails = (statement: string, params: unknown[]) =>
  expect(asAdmin((client) => client.query(statement, params))).rejects.toThrow(
    /violates (check|unique|foreign key) constraint/,
  );

describe('core.tenants', () => {
  const insert = 'INSERT INTO core.tenants (id, slug, name, status) VALUES ($1, $2, $3, $4)';

  it.each(['UPPER', '-leading', 'trailing-', 'has space', 'ภาษาไทย', '', 'a'.repeat(64)])(
    'rejects slug %j',
    async (slug) => {
      await expectInsertFails(insert, [uuidV7Generator.next(), slug, 'Name', 'active']);
    },
  );

  it('rejects an unknown status and a blank name', async () => {
    await expectInsertFails(insert, [uuidV7Generator.next(), 'valid-slug-1', 'Name', 'deleted']);
    await expectInsertFails(insert, [uuidV7Generator.next(), 'valid-slug-2', '   ', 'active']);
  });

  it('maintains updated_at on update', async () => {
    const tenant = await seedTenantWithMember();
    const times = await asAdmin(async (client) => {
      const before = await client.query<{ updated_at: Date }>(
        'SELECT updated_at FROM core.tenants WHERE id = $1',
        [tenant.tenantId],
      );
      await client.query("UPDATE core.tenants SET status = 'suspended' WHERE id = $1", [
        tenant.tenantId,
      ]);
      const after = await client.query<{ updated_at: Date }>(
        'SELECT updated_at FROM core.tenants WHERE id = $1',
        [tenant.tenantId],
      );
      return [before.rows[0]?.updated_at.getTime() ?? 0, after.rows[0]?.updated_at.getTime() ?? 0];
    });
    expect(times[1]).toBeGreaterThan(times[0] ?? Number.POSITIVE_INFINITY);
  });
});

describe('core.users', () => {
  const insert =
    'INSERT INTO core.users (id, idp_subject, email, display_name) VALUES ($1, $2, $3, $4)';

  it.each(['Mixed@Example.com', 'no-at-sign', 'a@b', '@example.com'])(
    'rejects email %j',
    async (email) => {
      await expectInsertFails(insert, [uuidV7Generator.next(), `sub-${email}`, email, 'Name']);
    },
  );

  it('rejects a duplicate email', async () => {
    await asAdmin((client) =>
      client.query(insert, [uuidV7Generator.next(), 'sub-dup-1', 'dup@example.com', 'A']),
    );
    await expectInsertFails(insert, [uuidV7Generator.next(), 'sub-dup-2', 'dup@example.com', 'B']);
  });
});

describe('core.memberships', () => {
  let tenant: SeededTenant;

  beforeAll(async () => {
    tenant = await seedTenantWithMember();
  });

  it('rejects an unknown role and a duplicate membership', async () => {
    const insert =
      'INSERT INTO core.memberships (id, tenant_id, user_id, role) VALUES ($1, $2, $3, $4)';
    await expectInsertFails(insert, [
      uuidV7Generator.next(),
      tenant.tenantId,
      tenant.userId,
      'superadmin',
    ]);
    await expectInsertFails(insert, [
      uuidV7Generator.next(),
      tenant.tenantId,
      tenant.userId,
      'creative',
    ]);
  });

  it('refuses to delete a tenant that still has members', async () => {
    await expect(
      asAdmin((client) =>
        client.query('DELETE FROM core.tenants WHERE id = $1', [tenant.tenantId]),
      ),
    ).rejects.toThrow(/foreign key constraint/);
  });
});

describe('core.audit_events', () => {
  it('is append-only even for a superuser (UPDATE, DELETE, TRUNCATE)', async () => {
    // Row-level triggers only fire when a row is affected, so seed one first.
    const tenant = await seedTenantWithMember();
    await asAdmin((client) =>
      client.query(
        `INSERT INTO core.audit_events (id, tenant_id, seq, occurred_at, actor_type, actor_id, action, prev_hash, hash)
         VALUES ($1, $2, 1, now(), 'system', 'test', 'tenant.created', $3, $4)`,
        [uuidV7Generator.next(), tenant.tenantId, Buffer.alloc(32), Buffer.alloc(32, 1)],
      ),
    );
    for (const statement of [
      `UPDATE core.audit_events SET action = 'x.y' WHERE tenant_id = '${tenant.tenantId}'`,
      `DELETE FROM core.audit_events WHERE tenant_id = '${tenant.tenantId}'`,
      'TRUNCATE core.audit_events',
    ]) {
      await expect(asAdmin((client) => client.query(statement))).rejects.toThrow(/append-only/);
    }
  });
});

describe('core.approval_requests', () => {
  let tenant: SeededTenant;
  const insert = `INSERT INTO core.approval_requests
    (id, tenant_id, kind, subject_type, subject_id, requested_by_type, requested_by_id, status, decided_by, decided_at)
    VALUES ($1, $2, 'content.publish', 'content_item', 'c-1', 'agent', 'a-1', $3, $4, $5)`;

  beforeAll(async () => {
    tenant = await seedTenantWithMember();
  });

  it('requires a decider exactly when approved or rejected', async () => {
    await expectInsertFails(insert, [
      uuidV7Generator.next(),
      tenant.tenantId,
      'approved',
      null,
      null,
    ]);
    await expectInsertFails(insert, [
      uuidV7Generator.next(),
      tenant.tenantId,
      'pending',
      tenant.userId,
      new Date(),
    ]);
    await expectInsertFails(insert, [
      uuidV7Generator.next(),
      tenant.tenantId,
      'rejected',
      tenant.userId,
      null,
    ]);
  });

  it('caps the kind at 100 characters', async () => {
    const withKind = `INSERT INTO core.approval_requests
      (id, tenant_id, kind, subject_type, subject_id, requested_by_type, requested_by_id)
      VALUES ($1, $2, $3, 'content_item', 'c-1', 'agent', 'a-1')`;
    await expectInsertFails(withKind, [
      uuidV7Generator.next(),
      tenant.tenantId,
      `a.${'b'.repeat(99)}`,
    ]);
    const inserted = await asAdmin(async (client) => {
      const result = await client.query(withKind, [
        uuidV7Generator.next(),
        tenant.tenantId,
        `a.${'b'.repeat(98)}`,
      ]);
      return result.rowCount;
    });
    expect(inserted).toBe(1);
  });

  it('accepts consistent pending and decided requests', async () => {
    const inserted = await asAdmin(async (client) => {
      const pending = await client.query(insert, [
        uuidV7Generator.next(),
        tenant.tenantId,
        'pending',
        null,
        null,
      ]);
      const approved = await client.query(insert, [
        uuidV7Generator.next(),
        tenant.tenantId,
        'approved',
        tenant.userId,
        new Date(),
      ]);
      return (pending.rowCount ?? 0) + (approved.rowCount ?? 0);
    });
    expect(inserted).toBe(2);
  });
});

describe('core.cost_entries', () => {
  let tenant: SeededTenant;
  const insert = `INSERT INTO core.cost_entries
    (id, tenant_id, occurred_at, category, provider, quantity, unit, amount_micros, currency)
    VALUES ($1, $2, now(), $3, 'anthropic', $4, 'input_tokens', $5, $6)`;

  beforeAll(async () => {
    tenant = await seedTenantWithMember();
  });

  it.each([
    ['unknown category', 'other', 1, 1, 'USD'],
    ['negative quantity', 'llm', -1, 1, 'USD'],
    ['negative amount', 'llm', 1, -1, 'USD'],
    ['lower-case currency', 'llm', 1, 1, 'usd'],
    ['non ISO currency', 'llm', 1, 1, 'BAHT'],
  ])('rejects %s', async (_label, category, quantity, amount, currency) => {
    await expectInsertFails(insert, [
      uuidV7Generator.next(),
      tenant.tenantId,
      category,
      quantity,
      amount,
      currency,
    ]);
  });
});

describe('brand_brain', () => {
  let tenant: SeededTenant;
  let other: SeededTenant;
  let brandId: string;
  let otherBrandId: string;
  let documentId: string;

  const insertBrand = (id: string, tenantId: string, name: string) =>
    asAdmin((client) =>
      client.query('INSERT INTO brand_brain.brands (id, tenant_id, name) VALUES ($1, $2, $3)', [
        id,
        tenantId,
        name,
      ]),
    );
  const insertDocument = `INSERT INTO brand_brain.documents
    (id, tenant_id, brand_id, kind, title, source_uri, content_sha256, char_count, chunk_count, status, embedding_model, embedded_at, failure_reason)
    VALUES ($1, $2, $3, $4, 'Title', $5, $6, 10, 1, $7, $8, $9, $10)`;
  const insertChunk = `INSERT INTO brand_brain.document_chunks
    (id, tenant_id, brand_id, document_id, ordinal, content, embedding, embedding_model)
    VALUES ($1, $2, $3, $4, $5, 'chunk', $6, $7)`;
  const insertProfile = `INSERT INTO brand_brain.profiles
    (id, tenant_id, brand_id, version, status, profile, created_by_type, created_by_id, approved_by, approved_at)
    VALUES ($1, $2, $3, $4, $5, '{}', 'agent', 'brand_brain.profile_extract', $6, $7)`;
  const sha = (character: string) => character.repeat(64);
  /** Tests run in random order, so each chunk test gets its own document. */
  const newDocument = async () => {
    const id = uuidV7Generator.next();
    await asAdmin((client) =>
      client.query(insertDocument, [
        id,
        tenant.tenantId,
        brandId,
        'note',
        null,
        createHash('sha256').update(id).digest('hex'),
        'pending',
        null,
        null,
        null,
      ]),
    );
    return id;
  };
  const vector = (dimensions: number) =>
    `[${Array.from({ length: dimensions }, () => '0').join(',')}]`;

  beforeAll(async () => {
    [tenant, other] = await Promise.all([seedTenantWithMember(), seedTenantWithMember()]);
    brandId = uuidV7Generator.next();
    otherBrandId = uuidV7Generator.next();
    documentId = uuidV7Generator.next();
    await insertBrand(brandId, tenant.tenantId, 'Sound Studio');
    await insertBrand(otherBrandId, other.tenantId, 'Other');
    await asAdmin((client) =>
      client.query(insertDocument, [
        documentId,
        tenant.tenantId,
        brandId,
        'service_doc',
        null,
        sha('0'),
        'pending',
        null,
        null,
        null,
      ]),
    );
  });

  it('keeps brand names unique per tenant, ignoring case', async () => {
    await expect(
      insertBrand(uuidV7Generator.next(), tenant.tenantId, 'sound studio'),
    ).rejects.toThrow(/violates unique constraint/);
    await expect(
      insertBrand(uuidV7Generator.next(), other.tenantId, 'Sound Studio'),
    ).resolves.toBeDefined();
  });

  it('stores a business model and claim packs only from their closed lists (ADR 0049)', async () => {
    const setModel = (model: string | null, packs: unknown) =>
      asAdmin((client) =>
        client.query(
          'UPDATE brand_brain.brands SET business_model = $2, claim_packs = $3 WHERE id = $1',
          [brandId, model, packs],
        ),
      );
    const fresh = await asAdmin((client) =>
      client.query<{ business_model: string | null; claim_packs: string[] }>(
        'SELECT business_model, claim_packs FROM brand_brain.brands WHERE id = $1',
        [otherBrandId],
      ),
    );
    expect(fresh.rows[0]).toEqual({ business_model: null, claim_packs: [] });
    await expect(setModel('quote_project', ['financial_return'])).resolves.toBeDefined();
    await expect(setModel(null, [])).resolves.toBeDefined();
    for (const [model, packs] of [
      ['franchise', []],
      ['quote_project', ['solar']],
      ['quote_project', ['financial_return', null]],
      [
        'quote_project',
        ['financial_return', 'financial_return', 'health_wellness', 'regulated_finance'],
      ],
    ] as const) {
      await expect(setModel(model, packs)).rejects.toThrow(/violates check constraint/);
    }
  });

  it.each([
    ['an unknown kind', 'brochure', null, sha('1'), 'pending', null, null, null],
    ['a non-https source', 'website', 'http://example.com', sha('2'), 'pending', null, null, null],
    ['a malformed hash', 'note', null, 'ABC', 'pending', null, null, null],
    ['embedded without a model', 'note', null, sha('3'), 'embedded', null, null, null],
    ['a model while pending', 'note', null, sha('4'), 'pending', 'voyage-4', new Date(), null],
    ['failed without a reason', 'note', null, sha('5'), 'failed', null, null, null],
    ['a reason while pending', 'note', null, sha('6'), 'pending', null, null, 'boom'],
  ])('rejects a document with %s', async (_label, kind, uri, hash, status, model, at, reason) => {
    await expectInsertFails(insertDocument, [
      uuidV7Generator.next(),
      tenant.tenantId,
      brandId,
      kind,
      uri,
      hash,
      status,
      model,
      at,
      reason,
    ]);
  });

  it('ingests the same content once per brand', async () => {
    await expectInsertFails(insertDocument, [
      uuidV7Generator.next(),
      tenant.tenantId,
      brandId,
      'note',
      null,
      sha('0'),
      'pending',
      null,
      null,
      null,
    ]);
  });

  it("rejects a document for another tenant's brand", async () => {
    await expectInsertFails(insertDocument, [
      uuidV7Generator.next(),
      tenant.tenantId,
      otherBrandId,
      'note',
      null,
      sha('7'),
      'pending',
      null,
      null,
      null,
    ]);
  });

  it('accepts a 1024-dimension embedding and rejects any other dimension', async () => {
    const documentId = await newDocument();
    await expect(
      asAdmin((client) =>
        client.query(insertChunk, [
          uuidV7Generator.next(),
          tenant.tenantId,
          brandId,
          documentId,
          0,
          vector(1024),
          'voyage-4',
        ]),
      ),
    ).resolves.toBeDefined();
    await expect(
      asAdmin((client) =>
        client.query(insertChunk, [
          uuidV7Generator.next(),
          tenant.tenantId,
          brandId,
          documentId,
          1,
          vector(512),
          'voyage-4',
        ]),
      ),
    ).rejects.toThrow(/expected 1024 dimensions/);
  });

  it.each([
    ['a duplicate ordinal', 0, null, null, 'same'],
    ['a negative ordinal', -1, null, null, 'same'],
    ['an embedding without its model', 2, vector(1024), null, 'same'],
    ['a chunk whose brand differs from its document', 3, null, null, 'other'],
  ])('rejects a chunk with %s', async (_label, ordinal, embedding, model, brand) => {
    // Rows are built before beforeAll runs, so brands are resolved here.
    const documentId = await newDocument();
    if (ordinal === 0) {
      await asAdmin((client) =>
        client.query(insertChunk, [
          uuidV7Generator.next(),
          tenant.tenantId,
          brandId,
          documentId,
          0,
          null,
          null,
        ]),
      );
    }
    let chunkBrand = brandId;
    if (brand === 'other') {
      chunkBrand = uuidV7Generator.next();
      await insertBrand(chunkBrand, tenant.tenantId, `Second ${chunkBrand}`);
    }
    await expectInsertFails(insertChunk, [
      uuidV7Generator.next(),
      tenant.tenantId,
      chunkBrand,
      documentId,
      ordinal,
      embedding,
      model,
    ]);
  });

  it('allows one approved profile per brand and requires an approver on approved versions', async () => {
    const approve = (version: number) =>
      asAdmin((client) =>
        client.query(insertProfile, [
          uuidV7Generator.next(),
          tenant.tenantId,
          brandId,
          version,
          'approved',
          tenant.userId,
          new Date(),
        ]),
      );
    await expect(approve(1)).resolves.toBeDefined();
    await expect(approve(2)).rejects.toThrow(/violates unique constraint/);
    await expectInsertFails(insertProfile, [
      uuidV7Generator.next(),
      tenant.tenantId,
      brandId,
      3,
      'approved',
      null,
      null,
    ]);
    await expectInsertFails(insertProfile, [
      uuidV7Generator.next(),
      tenant.tenantId,
      brandId,
      4,
      'draft',
      tenant.userId,
      new Date(),
    ]);
  });

  describe('profile_extractions', () => {
    const insertExtraction = `INSERT INTO brand_brain.profile_extractions
      (id, tenant_id, brand_id, status, requested_by_type, requested_by_id, profile_version, failure_reason, completed_at)
      VALUES ($1, $2, $3, $4, 'user', 'u-1', $5, $6, $7)`;
    /** Each test gets its own brand: the one-pending rule is per brand and order is random. */
    const ownBrand = async () => {
      const id = uuidV7Generator.next();
      await insertBrand(id, tenant.tenantId, `Brand ${id}`);
      return id;
    };
    const extraction = (
      brand: string,
      status: string,
      version: number | null,
      reason: string | null,
      completedAt: Date | null,
    ) => [uuidV7Generator.next(), tenant.tenantId, brand, status, version, reason, completedAt];

    it('accepts each consistent outcome', async () => {
      const brand = await ownBrand();
      await asAdmin((client) =>
        client.query(insertProfile, [
          uuidV7Generator.next(),
          tenant.tenantId,
          brand,
          1,
          'draft',
          null,
          null,
        ]),
      );
      for (const values of [
        extraction(brand, 'pending', null, null, null),
        extraction(brand, 'succeeded', 1, null, new Date()),
        extraction(brand, 'failed', null, 'extraction_failed: BUDGET_EXCEEDED', new Date()),
      ]) {
        await expect(
          asAdmin((client) => client.query(insertExtraction, values)),
        ).resolves.toBeDefined();
      }
    });

    it.each([
      ['succeeded without a version', 'succeeded', null, null, true],
      ['failed without a reason', 'failed', null, null, true],
      ['pending with a completion time', 'pending', null, null, true],
      ['completed without a completion time', 'failed', null, 'x', false],
      ['pending with a reason', 'pending', null, 'x', false],
      ['an unknown status', 'running', null, null, false],
    ])('rejects %s', async (_label, status, version, reason, completed) => {
      const brand = await ownBrand();
      await expectInsertFails(
        insertExtraction,
        extraction(brand, status, version, reason, completed ? new Date() : null),
      );
    });

    it('allows one pending job per brand', async () => {
      const brand = await ownBrand();
      await asAdmin((client) =>
        client.query(insertExtraction, extraction(brand, 'pending', null, null, null)),
      );
      await expect(
        asAdmin((client) =>
          client.query(insertExtraction, extraction(brand, 'pending', null, null, null)),
        ),
      ).rejects.toThrow(/violates unique constraint/);
    });

    it('references a profile version of the same brand only', async () => {
      const brand = await ownBrand();
      const otherBrand = await ownBrand();
      await asAdmin((client) =>
        client.query(insertProfile, [
          uuidV7Generator.next(),
          tenant.tenantId,
          otherBrand,
          1,
          'draft',
          null,
          null,
        ]),
      );
      await expect(
        asAdmin((client) =>
          client.query(insertExtraction, extraction(brand, 'succeeded', 1, null, new Date())),
        ),
      ).rejects.toThrow(/violates foreign key constraint/);
    });
  });
});
