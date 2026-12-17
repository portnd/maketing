-- The tools a brand uses besides the six core menus (ADR 0056): booking, the B2B pipeline and ads
-- are switched on per brand. Nothing is deleted when one is off; it only leaves the menus.

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- A constant default is stored in the catalog (PostgreSQL 11+): no rewrite. Existing brands start
-- with none, as the founder asked; a person switches on what the brand really uses.
ALTER TABLE brand_brain.brands
  ADD COLUMN tools text[] NOT NULL DEFAULT '{}'
    CONSTRAINT brands_tools_valid
    CHECK (
      tools <@ ARRAY['booking', 'pipeline', 'ads']::text[]
      AND array_position(tools, NULL) IS NULL
      AND cardinality(tools) <= 3
    );

COMMENT ON COLUMN brand_brain.brands.tools IS
  'Extra tools shown in the menus of this brand (ADR 0056); empty = the core menus only.';
