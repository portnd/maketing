# 0056. Six menus for a brand, and tools switched on per brand

- **Status:** Accepted
- **Date:** 2026-12-17
- **Deciders:** Founder (sole decision-maker), Claude
- **Related:** ADR [0027](0027-ops-console-as-a-nextjs-backend-for-frontend.md), [0039](0039-client-portal.md),
  [0055](0055-media-sets-and-two-step-approval.md)

## Context

The console had grown to 18 tabs per brand, one per engine, in the order they were built. The
founder could not find their way, and staff and clients were about to start using it. Most brands
use neither bookings, the B2B pipeline nor ads, yet every brand showed them, empty.

## Decision

1. **Six menus, named after the work:** home, content, reviews and Google, results, brand knowledge,
   settings. Pages that answer one question sit together, as a second row inside their menu.
2. **The home page says what waits for whom:** for us, for the client, and what is being made.
3. **Booking, the B2B pipeline and ads are switches of the brand** (`brand_brain.brands.tools`),
   off until someone who signs off the profile turns them on. The client portal follows them too.
4. **A switch is not a permission.** It moves a page into or out of the menu. The API still decides
   who may read it, its address keeps working, and nothing is deleted.
5. Pages few people open (knowledge gaps, website launch, data readiness) are linked from settings.
6. The documents page moved from the brand's root to `/documents`; the root is the home page.

## Alternatives considered

### Guess from the business model or from data

- **Cons:** a salon is a booking business and takes bookings in LINE. The guess would be wrong
  for the first brand, and a menu that appears by itself surprises people.

### Hide tabs by role only

- **Cons:** the founder holds every permission and would still see all 18.

## Consequences

- Brands that use bookings, the pipeline or ads need the switch turned on once after the deploy.
- An ads kill switch that is stopped still shows on the portal's home page: safety is not a menu.

## How it is enforced

- The menu is a pure function of the brand's switches and the member's permissions, unit tested.
- Route tests cover who may set the switches; the module's test covers the audit trail and RLS.

## Revisit triggers

- A seventh core menu is proposed.
