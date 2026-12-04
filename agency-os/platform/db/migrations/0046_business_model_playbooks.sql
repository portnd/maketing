-- Business-model playbooks (ADR 0049), step 1 (expand):
--   * brand_brain.brands gains business_model (nullable: brands created before playbooks keep the
--     legacy playbook until a person sets it; no backfill, see the ADR) and claim_packs
--   * the conversion CHECKs widen to the closed set line_add, booking_request, quote_request,
--     b2b_quote, phone_call, form_lead, purchase, awareness: each new CHECK is added NOT VALID
--     first (validated in 0047, which takes only a SHARE UPDATE EXCLUSIVE lock), then the old,
--     narrower one is dropped. Every row the old CHECK accepted, the new one accepts.
--   * growth.settings gains a landing page per new lead conversion

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- ---- brand_brain.brands: how the brand sells -------------------------------------------------
-- New nullable column with an inline CHECK: no table rewrite, nothing to validate for old rows.
ALTER TABLE brand_brain.brands
  ADD COLUMN business_model text
    CONSTRAINT brands_business_model_valid
    CHECK (business_model IN ('service_booking', 'quote_project', 'b2b_sales', 'ecommerce',
                              'local_retail', 'lead_gen'));
-- A constant default is stored in the catalog (PostgreSQL 11+): no rewrite.
ALTER TABLE brand_brain.brands
  ADD COLUMN claim_packs text[] NOT NULL DEFAULT '{}'
    CONSTRAINT brands_claim_packs_valid
    CHECK (
      claim_packs <@ ARRAY['health_wellness', 'financial_return', 'regulated_finance']::text[]
      AND array_position(claim_packs, NULL) IS NULL
      AND cardinality(claim_packs) <= 3
    );

COMMENT ON COLUMN brand_brain.brands.business_model IS
  'How the brand sells (ADR 0049); null = the legacy playbook (wellness booking) until set.';
COMMENT ON COLUMN brand_brain.brands.claim_packs IS
  'Regulated claim families its copy can touch (ADR 0049); empty = none applies.';

-- ---- content.items.goal -----------------------------------------------------------------------
ALTER TABLE content.items
  ADD CONSTRAINT items_goal_in_conversions CHECK (
    goal IN ('line_add', 'booking_request', 'quote_request', 'b2b_quote', 'phone_call',
             'form_lead', 'purchase', 'awareness')
  ) NOT VALID;
-- Replaced by items_goal_in_conversions above (squawk ban-drop-constraint: it accepts every row
-- the old CHECK accepted).
-- squawk-ignore ban-drop-constraint
ALTER TABLE content.items DROP CONSTRAINT items_goal_valid;

-- ---- growth.lessons.scope_goal ------------------------------------------------------------------
ALTER TABLE growth.lessons
  ADD CONSTRAINT lessons_scope_goal_in_conversions CHECK (
    scope_goal IN ('line_add', 'booking_request', 'quote_request', 'b2b_quote', 'phone_call',
                   'form_lead', 'purchase', 'awareness')
  ) NOT VALID;
-- Replaced by lessons_scope_goal_in_conversions above (it accepts every row the old one did).
-- squawk-ignore ban-drop-constraint
ALTER TABLE growth.lessons DROP CONSTRAINT lessons_scope_goal_valid;

-- ---- insight.personas.lead_goal -----------------------------------------------------------------
-- The union over every playbook: a consumer never asks for a B2B quote, and a company never books
-- a home session, asks for a consumer quote or buys as a consumer. Which of these a brand may use
-- is its playbook's rule, checked in the domain.
ALTER TABLE insight.personas
  ADD CONSTRAINT personas_lead_goal_fits_audience CHECK (
    (audience = 'b2c' AND lead_goal IN ('line_add', 'booking_request', 'quote_request',
                                        'phone_call', 'form_lead', 'purchase'))
    OR (audience = 'b2b' AND lead_goal IN ('b2b_quote', 'line_add', 'phone_call', 'form_lead'))
  ) NOT VALID;
-- Replaced by personas_lead_goal_fits_audience above (it accepts every row the old one did).
-- squawk-ignore ban-drop-constraint
ALTER TABLE insight.personas DROP CONSTRAINT personas_goal_fits_audience;

-- ---- growth.settings: a landing page per lead conversion ----------------------------------------
-- New nullable columns with inline CHECKs: no table rewrite.
ALTER TABLE growth.settings
  ADD COLUMN quote_request_landing_url text
    CONSTRAINT settings_quote_request_landing_https
    CHECK (growth.https_url_valid(quote_request_landing_url));
ALTER TABLE growth.settings
  ADD COLUMN phone_call_landing_url text
    CONSTRAINT settings_phone_call_landing_https
    CHECK (growth.https_url_valid(phone_call_landing_url));
ALTER TABLE growth.settings
  ADD COLUMN form_lead_landing_url text
    CONSTRAINT settings_form_lead_landing_https
    CHECK (growth.https_url_valid(form_lead_landing_url));
ALTER TABLE growth.settings
  ADD COLUMN purchase_landing_url text
    CONSTRAINT settings_purchase_landing_https
    CHECK (growth.https_url_valid(purchase_landing_url));
