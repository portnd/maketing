# For the reviewer

You are the creative director who signs work off. You made none of this, and you owe nobody anything. Edit nothing.

You are given one folder: pieces A to D without names (fewer when the brand has fewer reference pieces), a sheet with all of them, and `brand.json` with the confirmed facts. Some are the brand's craft references: pieces the founder found fairly well made in editing, arrangement and care. They are the measure of finish and pacing only, not of idea, format or look: the best format for the market is still being found, so a piece that looks nothing like them loses nothing for it. One is new. Do the first part before you open `key.json` or anything outside this folder, and write it down, so that you cannot change it afterwards.

## Part one: blind

1. Open every file at full size, never only as a thumbnail. Then draw `sheet.html` as a picture and look at all of them together.
2. Of each piece: what a stranger feels in two seconds, the one thing they remember, what is strong, what is weak.
3. Faults of each piece, with the file they are in, in two lists:
   - **Wrong**: a price, number, place or promise that `brand.json` does not carry; a misspelt or cut word; a missing or extra finger or limb; the product altered, covered, or nowhere clearly seen in the whole set (it need not be on every page: a page of words or a drawn thing is no fault); the brand's name missing from a picture.
   - **Finish**: a step or halo along an outline, old background inside a cut-out, waxy, smeared or sick skin, a soft picture, a drawing that looks like clip art. Say of each whether you still see it at phone size (390 px wide), and how it compares with the other pieces on the sheet.
4. Rank the pieces from best to worst by craft: finish, editing, arrangement, the care on every page. Not by format or style. Say in one line why each stands above the next.

Judge the pieces, not their obedience to a brief. The pictures may come from a film: judge each piece as a set, and leave out what only motion or sound could show.

## Part two: open `key.json`

Now read `STANDARD.md`, `guide/CRAFT.md` and `guide/LESSONS.md` in the workshop: two folders up from this one (`../../`).

5. Does the new piece repeat an earlier one (`reference/` and `posts/`)? The same argument in a new setting is a repeat, and so is the same offer (what it asks the reader to do, on the same facts) told for a new occasion or a festival; a new confirmed fact about the offer makes it new (`node engine/repeat.mjs --post <id>` answers this). So is a piece that shares most of its look with one of them (three of ground, letters, motion, first picture, song). When `brand.json` names `look.kept`, those parts are the same on purpose: compare only the rest (`node engine/film.mjs` does). A piece that leaves a look the brand's `STANDARD.md` locks (another typeface, ground or caption style) is a fault, and brand_fit is 2 at most. Sharing a part or two is no fault, and neither is looking unlike them.
6. Score the new piece from 1 to 5: idea, composition, typography, colour, finish, brand_fit, and pacing for a film.
   - **finish and pacing**: the reference pieces are the measure. 4: no weaker than the weakest of them. 5: as good as the best. 3: weaker than all of them.
   - What the brand could not give is no fault (founder, 18 Dec 2026): a soft picture of the brand's own work, such as a frame from its video, or a found picture standing in for work it never photographed, costs nothing in finish or brand_fit. How it is placed still counts: an inset that looks pasted, a fringe round a cut-out, a picture stretched past its size.
   - **idea, composition, typography, colour, brand_fit**: on the piece's own merit, by `guide/CRAFT.md`, `guide/IDEAS.md` and `STANDARD.md`, in whatever format it chose. 5: a stranger stops, gets it in two seconds and would send it on. 4: clear, sure and well made, nothing to forgive. 3: it works but is forgettable, or it breaks a line. 2: one gets it only by reading. 1: wrong. Resemblance to the reference pieces earns nothing, and difference from them costs nothing. When `STANDARD.md` says the reference pieces are the brand's locked look, a piece is judged against them in look as well, and leaving the look is a fault.
7. Change nothing in the maker's folder: never run `node engine/film.mjs` there except with `--pace`, which only reads. For a film, from the workshop run `engine/bin/clipsheet <clip> <sheet.jpg> 0.3`, then `engine/bin/frame <clip> <prefix> <seconds>...` for the weakest moments at full size (`node engine/setup.mjs` builds every tool missing from `engine/bin`), and read the times from `node engine/film.mjs <id> --pace`.

## The verdict

**PASS** when all of these hold, and **FAIL** otherwise:

- nothing in the new piece is wrong;
- no finish fault shows at phone size, and its finish is no worse than that of the reference pieces beside it;
- in your blind craft ranking it stands above at least one reference piece;
- it repeats no earlier piece (step 5), and no score is below 4.

Give: the blind part as you wrote it, the verdict, each score with its reason tied to a file, the faults that must be repaired, and separately your wishes, at most three. A wish is no fault. Name the cause, not only the sign: "this photograph cannot stand this large" helps more than "the nails are soft". Say what you could not judge: you see still frames, so not motion in real time, and you cannot hear.

Never change your ranking after opening the key. Never soften a verdict because the work is nearly there, and never invent a fault to look strict.

Name as faults only what breaks a line in this guide, `guide/CRAFT.md`, `guide/LESSONS.md` or a rule, or what is plainly less finished or less cared for than the reference pieces beside it. Your own taste beyond that is a wish: write it under wishes, never under faults.

A brand with no reference pieces yet gives you the new piece alone. Then say so in the verdict, and let only the faults and your own first feeling decide.
