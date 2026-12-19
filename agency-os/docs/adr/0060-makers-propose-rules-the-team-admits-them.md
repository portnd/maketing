# 0060. Makers propose rules; the team admits them on proof

- **Status:** Accepted
- **Date:** 2026-12-19
- **Deciders:** Founder (sole decision-maker), Claude
- **Related:** ADR [0059](0059-an-order-carries-the-whole-craft.md)

## Context

ADR 0059 let every maker turn each fault a reviewer named into a rule (`rules/*.mjs`) or a line in
the brand's `STANDARD.md`, so the next piece would pass. By 18 Dec 2026 makers had written nineteen
rules for one brand: seven were wrong or dead, and one, a colour test for skin, pushed the shop's own
photographs out of a piece. Research the founder asked for (`reports/วิธีผลิตคลิปให้ผ่านรอบแรก.md`, step
7) found the same in the literature: an agent that stores its own lessons copies its mistakes
forward, and screening lessons before they are kept, and retiring the ones that never help, is what
works. The founder's goal is a maker that passes the first time, which a growing pile of unproven
rules works against.

## Decision

1. **A maker never writes a rule or a `STANDARD.md` line.** It writes each fault in its training note
   under "Proposed rules": what was said and by whom, the piece and the second, and the check it
   would write (`guide/START.md`, "A fault someone found"; the production brief says the same).
2. **A rule says where it came from.** `from: { by, date, post }`, where `by` is `founder` (a verdict),
   `reviewer` (an independent reviewer's finding) or `research` (a cited study). The engine refuses
   any other source. A rule from before this ADR still runs and is listed as unsourced.
3. **A rule enters only on proof.** It fails the piece it was written for
   (`film.mjs all --rule`), flags no post marked `good`, and `film.mjs all --audit` shows no rule
   WRONG (flags a good piece) or unsourced. The audit also lists idle rules, which caught nothing in
   the posts at hand, for the team to weigh.
4. **Measurable craft moves into tools.** `retouch` measures the skin lines it kept and stops with
   WAXY under 0.9, and refuses to run until the nails are listed (its old shine step flattened skin
   to wax and took the gloss off unlisted nails). `repeat.mjs` lets a piece that rests on no fact but
   the place through as NO OFFER: before, it blocked every `work` order that only shows nails.

## Consequences

- The next maker no longer benefits at once from a fault the last one found: it waits until the
  team admits the rule. Slower learning, in exchange for rules that are right.
- The first audit on the Faculty Nails test workshop: 19 rules, none wrong; 8 catch faults in the
  four refused pieces kept there; 11 are idle because the pieces they were written for are no longer
  in the workshop. None was retired: idle is not wrong.
- Before this kit reaches the live server, the brand's own rules there should get their `from`, or
  the audit will list them as unsourced. They keep running either way.
