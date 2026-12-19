# 0063. An order carries the whole craft

- **Status:** Accepted
- **Date:** 2026-12-18
- **Deciders:** Founder (sole decision-maker), Claude
- **Related:** ADR [0030](0030-agent-chat-over-mcp-as-the-reasoning-layer.md),
  [0053](0053-media-library-production-and-auto-posting.md),
  [0054](0054-creative-direction-and-independent-media-review.md),
  [0062](0062-a-production-queue-claude-works.md)

## Context

Nine pieces for one brand set the bar: the founder's guide to the least a piece may be in beauty and in a modern, international style (a guide, not approved work). The first piece ordered through the queue (ADR 0062) was
refused as terrible. The difference was not the model. The nine came out of a method, drawing
tools, retouched pictures and a ledger of the founder's verdicts that lay on one computer. The order
carried six short steps, and the house taste rules in the MCP server were older than that method
and partly said the opposite.

The founder's requirement: a new Claude, on a computer with no skill, rule or memory, connected only
to our MCP server, must work with the same knowledge and reach the same level.

## Decision

1. **`take_production_job` answers with everything.** The steps, the house rules, the brand's own
   art direction, the looks already used (dropped by the last amendment), the plan of an earlier
   try, and an address to download the brand's workshop.
2. **The workshop is one folder, put together at download.**
   - The **house studio** (`modules/studio/kit`): `guide/` with the method and what each refused
     piece taught, and `engine/` with the tools that draw, check, retouch and film. It is code: it
     is reviewed, tested and released like the rest, and it names no brand.
   - The **brand's files** (`content.workshop_files`): its standard, confirmed facts, finished and
     raw pictures, licensed songs, the drawings behind earlier pieces, and the reference pieces as
     the bar. Workers add to it, so the next one starts richer.
3. **A brand's files are data.** Plain relative paths, known types, 50 MB a file and 1 GB a brand,
   within the storage of the workspace. `engine/` and `guide/` are reserved. The only code a brand
   may hold is a drawing under `worlds/`, which runs in a browser page without a server.
4. **Signed addresses, not tokens.** The worker runs commands, and a credential must not appear in
   one. An address opens one brand's workshop, or takes one file (by its SHA-256) for one place,
   for 15 minutes. Each kind is signed for its own purpose.
5. **The server holds the gates a hurried worker skips.**
   - A new piece cannot be submitted by its worker without a **plan**: the one message, the idea,
     two directions that lost, the look, the material and the source of each fact.
   - A plan is refused when its ground colour, headline face, way of moving or first picture belongs
     to one of the brand's nine newest pieces. (Removed by the last amendment: pieces keep the
     brand's look.)
   - What a worker hands in always needs the review of someone who did not make it, also when every
     picture is a real photograph.
     People who submit a piece by hand are not asked for a plan.
6. **The house taste rules were rewritten** from the method that made the nine pieces. They replace
   the wording of ADR 0054; its review by somebody else stays.
7. **The proof is a trial, not an opinion.** A change to the steps, rules or kit is tried with a
   worker that has only the order, and its piece is laid beside the reference ones. When it is weaker,
   the order or the kit is corrected, never the piece.

8. **A piece is judged among the reference pieces, blind.** `engine/lineup.mjs` mixes the new piece with
   three reference ones, without names. The reviewer lists the faults and ranks all four before it
   learns which one is new. The piece passes when nothing in it is wrong, its finish is no worse than
   theirs, it stands in the upper half and
   repeats no reference piece. Reason: in the first trial a reviewer with an absolute scale refused
   two of the reference pieces as well, so its refusals said nothing about the new work.

## Alternatives considered

### Skills and agent files on each computer

- **Cons:** that is what failed. Nobody sees when a computer lacks them or has an old copy.

### The method as MCP text only

- **Cons:** words describe a level and do not give it. The reference pieces, the finished pictures
  and the drawing tools carried most of it, and none of those fits into a tool's answer.

### Keep the brand's files in the media library

- **Cons:** the library holds what goes out with posts, with dimensions, alt text and a lock once
  approved. A standard, a song list or a drawing is none of that.

### Draw on the server

- **Pros:** works from any computer.
- **Cons:** needs a browser and video tools on the shared server, and the judging eye is Claude's,
  which would have to send every draft back and forth.

## Consequences

- Stills need Node and Chrome on the worker's computer. Clips and retouching need a Mac with Swift.
  A worker without them reports the order as blocked.
- A workshop is downloaded for each order: about 400 MB for the first brand.
- A brand without pictures of its own work gets a blocked order that says which are missing.
- The kit may name no brand and no private path; its tests check that the guide only names files
  that exist.

## Amendment, 18 Dec 2026: craft references, open format, variety

The founder clarified three things after the first queue trials:

- **The nine are craft references, not a standard.** They were praised for their editing,
  arrangement and care; their format is not the house format, and the best one for the market is
  still being found. The blind lineup now ranks by craft only. Finish and pacing are scored against
  the reference pieces; idea, composition, typography, colour and brand fit on the piece's own
  merit. A piece passes when, by craft, it stands above at least one reference piece (no longer "the
  upper half"), repeats no earlier piece and scores no point below 4. Resembling the nine earns
  nothing; looking unlike them costs nothing.
- **The format is recorded.** The thing from life is one format among several (`guide/IDEAS.md`).
  Three directions try at least two formats, and every plan names its `format`, so results can show
  which format works. Plans saved earlier read with an empty format.
- **Vary the look, never one template** (removed by the last amendment). A plan is refused (`look_repeats`) only when it shares
  three or more of ground, typeface, motion and opening with one recent piece; the engine counts the
  song as a fifth part. A song may come back when the library has nothing else that fits. Before
  anything is drawn, `engine/repeat.mjs` refuses an offer whose facts were all said before, and an
  ideas group may hold a single idea, since a quota of three bred repeats.

### Amendment, 18 Dec 2026 (evening): a brand may lock its look

Superseded by the last amendment: `look.kept` is gone, and a brand's look is its `STANDARD.md`.

The founder locked Faculty Nails to the first draft the client liked: one sky-blue studio ground,
a Didone headline with an italic accent, a white caption box with a black brand tag. The house
variety rules had pushed every later piece away from it.

- **The brand's standard wins.** `STANDARD.md` already outranked the guide; CRAFT, IDEAS, REVIEW,
  START and the MCP art direction now say plainly that a look it locks is kept on every piece and
  that house lines which fight it give way. Truth, spelling, the frame and reading time do not.
  Leaving a locked look is a fault for that brand.
- **`brand.json` `look.kept`** names the parts kept on purpose (e.g. `["ground", "typeface"]`). The
  API reads it from the workshop when a plan is written and compares only the other parts; they may
  not all repeat. The engine does the same, with the song as one of the free parts. A brand
  without the key is checked as before. The workshop is the team's, so the key is set by people,
  not by a worker's guess; the reviewer still judges every piece.

## Amendment, 2026-12-18 (night): pieces keep the brand's look

The founder dropped the principle that every piece must be a different world, in their words:
"ทุกชิ้นต้องเป็นคนละโลก อันนี้ให้ตัดทิ้งไปเลย". A brand with a locked look makes pieces that share
it, and that is wanted; templates may come next, so pieces sharing ground, typeface, motion and
opening is normal.

Why: the brand's look lives in its `STANDARD.md`, and the variety check fought it. It pushed
workers away from the look the client liked (the evening amendment above was a patch for that),
produced off-brand pieces, and cost workers time redrawing directions that were right.

- **The look-variety check is removed.** A plan's `look` is still required and validated (ground
  as `#rrggbb`, every part named) and kept as history, but it is compared with no earlier piece:
  `look_repeats` is gone from the API, and so are `GET .../production/looks`, the order's
  `takenLooks` and the engine's "same template" check (`engine/variety.mjs` became
  `engine/seen.mjs`, which keeps the frame and film checks).
- **"A brand may lock its look" is removed as a mechanism.** `brand.json` `look.kept` and the API's
  reading of it are gone. A brand's look is simply its `STANDARD.md`, which already outranks the
  house guide; leaving it is still a fault.
- **What stays.** A piece may not repeat an earlier piece's argument or offer (`engine/repeat.mjs`,
  REVIEW step 5), and a picture an earlier piece opens with or shows largest is still spent. A new
  song is a preference, never a refusal. Formats are still tried and named, so results can show
  which one works.

## Amendment (19 Dec 2026): a worker downloads only what changed

A workshop had grown to about half a gigabyte, downloaded whole by every order, and a piece made from
a template took half an hour, most of it in steps the template had already settled. The founder
asked for the time to come down.

- **`POST /v1/public/workshop/:ticket`** takes `{ have: [sha256, ...] }` (at most 2,000) and answers
  the same folder as the `GET` without the files whose SHA-256 is listed. The signed ticket stays
  the only authorization, as for the `GET`; the body is validated strictly, and the audit event
  records how many files were left out (`kept`).
- **Every workshop ZIP carries `.workshop.json`**: the version and every file's path, SHA-256 and
  size, those left out included.
- **`engine/fetch.mjs`** keeps the files on the worker's computer by SHA-256
  (`~/.cache/agency-workshop`, files unused for 30 days removed), checks each copy's SHA-256 before
  using it, refuses a listed path that leaves the folder, and downloads the whole folder again when a
  copy is damaged. `engine/setup.mjs` keeps the files of a workshop it set up, and the built picture
  tools by the SHA-256 of their source.
- **`engine/make.mjs`** makes a piece from a template in one command (fill, checks, stills, clip,
  hand-in choice, lineup), and `engine/film.mjs` draws a clip's frames in several Chromes at once
  (`--jobs`). A piece from a founder-approved template skips the reviewer's blind part
  (`template.txt` in the review folder); its photographs are the founder's, its words are judged.
