# 0058. Promotions: the offers a brand runs, kept by the client and the team

- **Status:** Accepted
- **Date:** 2026-12-19
- **Deciders:** Founder (sole decision-maker), Claude
- **Related:** ADR [0024](0024-brand-brain-http-api-authorization-and-erasure.md), [0039](0039-client-portal.md),
  [0056](0056-six-menus-and-tools-per-brand.md), [0057](0057-the-screening-room.md)

## Context

Content keeps quoting offers: a holiday nail-art set, a gift card, a flat price. Today those live in
old social posts and in research notes. Nobody in the system knows which offers still run, which
are new and which the shop has stopped. A post about an offer the shop has dropped costs the shop
money and trust.

The founder asked for the client to add offers and switch them on and off, so Agency OS knows what
is new and what is over. The founder also separated two words: a **promotion** is an offer the shop
gives its customers (price or terms, often with an end date); a **campaign** is the agency's plan to
push something for a while. A campaign may push promotions, or none. This ADR is about promotions;
campaigns come later and will use them.

## Decision

1. **A promotion is brand knowledge**, kept in the Brand Brain module (`brand_brain.promotions`):
   a name, the offer in the shop's words (price and terms included), the first day, an optional last
   day, a switch, where it came from (`client`, `team`, or `found` in the brand's own old posts) and
   an optional https link to the post it came from.
2. **The switch is the shop's word; the dates are the calendar.** What a promotion is now follows
   from both, on the Bangkok calendar: `off` when switched off, otherwise `upcoming`, `running` or
   `ended`. Nothing is deleted: switching off keeps the record and its history.
3. **Who may change them:** a new permission, `brand.promotion.write`, for the people who write
   brand knowledge (`brand.write`: agency_owner, strategist, creative, client_admin) and for
   client_approver, because the shop owner who approves the work is also the one who knows which
   offers run. client_viewer reads only. Everyone on the account reads them with `brand.read`.
4. **Every change is audited** (`promotion.added`, `promotion.edited`, `promotion.switched_on`,
   `promotion.switched_off`) and published as `brand.promotion_changed`, so later work (campaigns,
   warnings on content that quotes an offer that is off) can react.
5. **The client keeps them in the portal** under its own menu, "โปรโมชั่น". The team reads and keeps
   them through the API and the MCP tools (`list_promotions`, `add_promotion`, `update_promotion`),
   which list the promotions with what each is now, so content uses only offers that run. An AI
   client adds only `found` offers with the post's link, or `team` ones the brand confirmed.
6. **Old offers are recorded as `found`** with the link to the post they came from. The shop switches
   off what it no longer runs.

## Alternatives considered

### Offers inside the Brand Profile

- **Pros:** the profile already lists offers.
- **Cons:** the profile is a versioned document that a person approves as a whole. Switching one
  offer off would need a new version and a new approval. The profile keeps the standing price list;
  promotions are what changes week to week.

### Structured prices

- **Cons:** real offers are tiers and terms ("1–2 fingers 1,200, 5+ fingers 1,500, the special set
  2,000"). A price field would be wrong for most of them; the offer is written as the shop says it.

### Campaigns first

- **Cons:** a campaign is the agency's plan. What the client asked for is the truth about its offers,
  which every campaign needs first.

## Consequences

- A promotion's state depends on today's date: readers compute it, nothing stored goes stale.
- Promotions are listed whole per brand (at most a few hundred over years); no paging yet.

## How it is enforced

- Migration `0065` adds the table with FORCE RLS, checks on every field and no DELETE grant.
- Domain tests cover the input rules and the state on the calendar; integration tests cover RLS,
  the audit trail and the event; route tests cover who may write; the permission test pins it.

## Revisit triggers

- Campaigns are built and need to point at promotions.
- A brand runs more than a few hundred promotions.
