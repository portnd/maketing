# 0061. A locked look is cut from its scenes and reviewed by yes or no

- **Status:** Accepted
- **Date:** 2026-12-19
- **Deciders:** Founder (sole decision-maker), Claude
- **Related:** ADR [0059](0059-an-order-carries-the-whole-craft.md), [0060](0060-makers-propose-rules-the-team-admits-them.md)

## Context

The founder approved one look for the first brand (the sky-blue A2 look, built as `look.scenes` in
its `brand.json`) and wants every piece to keep it. Makers still drew a world of their own for each
order and offered three directions, so each piece re-opened a decision the founder had already made,
and each new world brought new faults. The independent reviewer scored seven criteria from 1 to 5 by
taste: the same piece drew different scores, and a 3 named no fault to fix. Steps 5 and 6 of the
research plan (`reports/วิธีผลิตคลิปให้ผ่านรอบแรก.md`) set both right before the ten-order trial.

## Decision

1. **A locked look is cut, never drawn.** When `brand.json` has `look.scenes`, the piece is
   `"world": "cut"` from the house scenes (`engine/scenes.js`); `film.mjs` refuses any other world for
   that brand. The plan is one cut sheet, not three directions; three directions stay for a brand
   with no locked look.
2. **The reviewer answers eighteen yes-or-no questions** (`guide/REVIEW.md`), each tied to a
   criterion. PASS is every answer yes. A criterion with a no scores 3, otherwise 4; 5 only when the
   blind ranking put the piece above every reference. Each no is a fix; wishes are kept apart. The
   server's pass mark (every score 4 or more) is unchanged.
3. **A refused piece never counts as said.** A post the team marked `refused` (never shown to
   anybody) is skipped by the repeat gate.
4. **Calibration found engine faults, fixed here:** a box of the ground's own colour now counts the
   bare ground as melting into it; pages after the first cut in whole on their beat instead of fading
   from bare ground; the stage waits for every picture to be drawn before it takes a frame; a cut-out
   that kept its own background (`"close": "photo"` in the picture library) fills a close as its
   photograph.

## Consequences

- Six calibration reviews (four refused pieces, A2 itself, one sample): every refused piece failed
  on the faults the founder and reviewers had named. A2 fails today's standard (serif headline,
  gloves without nails); it is the source of the look, not the bar.
- Two reviewer misses were closed in the questions: a straight edge the photographed thing really
  has is no cut (check the photograph), and a still frame is read from the film's own STILL check,
  not from frames. A reviewer must be handed every file of the piece.
- A maker can no longer choose a world, so a fault in the house scenes reaches every piece until the
  engine is fixed; the engine tests carry each fix.
