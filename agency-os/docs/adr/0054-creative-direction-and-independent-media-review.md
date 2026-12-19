# 0054. A house taste for media, and a reviewer who did not make the work

- **Status:** Accepted; the wording of the rules is replaced by [0063](0063-an-order-carries-the-whole-craft.md)
- **Date:** 2026-12-17
- **Deciders:** Founder (sole decision-maker), Claude
- **Related:** ACTION_PLAN §4.4, §8.5, D16; ENGINEERING_STANDARDS §4, §5, §6;
  ADR [0030](0030-agent-chat-over-mcp-as-the-reasoning-layer.md),
  [0037](0037-content-engine.md), [0046](0046-design-studio-art-direction-critique-loop-and-taste.md)
  (proposed; the same idea for websites), [0053](0053-media-library-production-and-auto-posting.md)

## Context

The first sample clip had correct Thai and real prices, and still looked like a beginner's work:
moving text, a red nail lost on a red background, and music, invented by the video tool, whose beat
drifted. Nobody had checked the sound: the chat looked at frames and cannot hear. The founder asked
for media with real artistic taste (calm, expensive, stylish), good taste in music, and a reviewer
with excellent taste who also checks that the piece is complete.

## Decision

### 1. The taste is written as rules that can be checked

`apps/mcp/src/media-taste.ts` holds the art direction, the film direction, the music direction and how much control each
way of making media gives. "Elegant" changes nothing; a margin, a type size and a tempo do. Each
brand may keep its own one-page "Art direction" note in the Brand Brain, which wins over the house.

### 2. The maker never judges its own work

`produce_media` hands the finished files to `review_media`, run by another agent or chat that gets
the ids and not the maker's reasons. The reviewer scores idea, composition, typography, colour,
finish, brand fit and, for video, pacing, and writes fixes as orders that can be carried out.

### 3. The server enforces it

- `content.media_reviews` keeps every review; rows are never changed and the newest one counts.
- A review covers the exact files in their order. Other files, or another order, need a new one.
- **The server works out the verdict.** It passes only with every score at least 4 of 5, no fixes
  left, and sound that a listener called good. The caller cannot send "passed".
- An item whose files include a design, an AI picture or any video cannot be submitted before its
  review passes. Real photos alone are exempt: the approver sees them anyway.
- Whether a video has sound is read from its bytes (`media_assets.has_sound`). Unknown counts as yes.
- A person can decide in the Ops Console instead, without scores.

A pass is not an approval. A person still approves the words and the files (autonomy L1).

## Alternatives considered

### Only better prompts

- **Cons:** nothing stops a chat from skipping the look, or from passing its own work.

### One weighted average score

- **Cons:** four good parts hide a misspelled word. One weak part makes the whole piece look cheap.

### Let the model judge the music

- **Cons:** it cannot hear; it would invent an opinion.

## Consequences

- Making a post takes one more step, and some work goes back. That is the point.
- The server trusts that the reviewer is another agent; it cannot prove it. The reviews and the
  approver's decisions are kept, so a lenient reviewer shows up in the numbers.
- A clip with sound waits for a person to listen. Planned next: a music library of licensed tracks
  measured by the system (steady beat, clean end, loudness), so that a clip cut to such a track
  needs no listener. A silent clip already needs none.

## How it is enforced

- Domain unit and property tests: no clip with sound ever passes unless the sound was called good.
- Service tests on PostgreSQL 17 with RLS, the tenant-isolation suite and the role × route matrix.
- MCP tests pin both prompts to the same standard. The API end-to-end test on PostgreSQL shows the
  refusals; the browser test shows a person sending files back and passing them.

## Revisit triggers

- Approvers still send back more than one passed piece in five: the standard or the scale is off.
- The measured music library exists: replace the listener for tracks that come from it.

## Amendment, 19 Dec 2026: no review before the team

The founder ended the review by another agent before the team ("ให้ตัดขั้นตอนผู้ตรวจออกไป"). In the
10-order trial of 19 Dec 2026 the reviewer was the slowest step after rendering, its verdicts on the
same pictures went both ways between rounds, and the founder already judges every piece in the team's
review and overruled it more than once.

- `submit` no longer asks for a passed review. Files go to the team as they are; the maker's own look
  at every still, and the engine's checks, are the last look before the team.
- What stays: a person still listens to any clip with sound before the client sees it. With no
  review at all, passing to the client or approving refuses `sound_not_heard` until the person ticks
  that they heard it, as before.
- A review can still be kept (`record_media_review`, the console form, the `review_media` prompt),
  and its status is still shown, but it gates nothing.
- The production queue's steps and the kit's START.md drop the blind review; `make.mjs` no longer
  lines the piece up for one.
