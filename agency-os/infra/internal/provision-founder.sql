-- Stage 0 only: links the Keycloak `founder` account to Agency OS, gives it an internal test
-- tenant and makes it a platform operator (ADR 0048: operators are granted by SQL only, never
-- through the API). Idempotent. Run as the schema owner:
--   docker compose exec -T postgres psql -U agency_owner -d agency_os -v sub=<keycloak user id> -f - < provision-founder.sql
INSERT INTO core.users (id, idp_subject, email, display_name)
VALUES (gen_random_uuid(), :'sub', 'founder@agency.how.co.th', 'Founder')
ON CONFLICT (idp_subject) DO NOTHING;

INSERT INTO core.tenants (id, slug, name)
VALUES (gen_random_uuid(), 'internal-test', 'Agency OS internal test')
ON CONFLICT (slug) DO NOTHING;

INSERT INTO core.memberships (id, tenant_id, user_id, role)
SELECT gen_random_uuid(), t.id, u.id, 'agency_owner'
  FROM core.tenants t, core.users u
 WHERE t.slug = 'internal-test' AND u.idp_subject = :'sub'
ON CONFLICT DO NOTHING;

-- USD 20 a month: a hard stop for model spend during internal testing.
INSERT INTO core.tenant_budgets (tenant_id, monthly_cap_micros, currency)
SELECT id, 20000000, 'USD' FROM core.tenants WHERE slug = 'internal-test'
ON CONFLICT (tenant_id) DO NOTHING;

-- Platform operator: may create tenants, set their budgets and invite their first members.
-- granted_by is NULL: the first operator is bootstrapped, not granted by another operator.
INSERT INTO core.platform_operators (user_id)
SELECT id FROM core.users WHERE idp_subject = :'sub'
ON CONFLICT (user_id) DO NOTHING;

SELECT u.id AS user_id,
       EXISTS (SELECT FROM core.platform_operators p WHERE p.user_id = u.id) AS platform_operator
  FROM core.users u
 WHERE u.idp_subject = :'sub';

SELECT t.id AS tenant_id, t.slug, m.role
  FROM core.memberships m JOIN core.tenants t ON t.id = m.tenant_id
  JOIN core.users u ON u.id = m.user_id
 WHERE u.idp_subject = :'sub';
