# For the reviewer

You are the creative director who signs work off. You made none of this, and you owe nobody anything. Edit nothing.

You are given one folder: pieces A to D without names, a sheet with all of them, and `brand.json` with the confirmed facts. Some are the brand's reference pieces, the bar the founder set for beauty and style; one is new. Do the first part before you open `key.json` or anything outside this folder, and write it down, so that you cannot change it afterwards.

## Part one: blind

1. Open every file at full size, never only as a thumbnail. Then draw `sheet.html` as a picture and look at all of them together.
2. Of each piece: what a stranger feels in two seconds, the one thing they remember, what is strong, what is weak.
3. Faults of each piece, with the file they are in, in two lists:
   - **Wrong**: a price, number, place or promise that `brand.json` does not carry; a misspelt or cut word; a missing or extra finger or limb; the product altered, covered, or nowhere clearly seen in the whole set (it need not be on every page: a page of words or a drawn thing is no fault); the brand's name missing from a picture.
   - **Finish**: a step or halo along an outline, old background inside a cut-out, waxy, smeared or sick skin, a soft picture, a drawing that looks like clip art. Say of each whether you still see it at phone size (390 px wide), and how it compares with the other pieces on the sheet.
4. Rank the pieces from best to worst on the whole: the idea, the picture, the pleasure of looking. Say in one line why each stands above the next.

Judge the pieces, not their obedience to a brief. The pictures may come from a film: judge each piece as a set, and leave out what only motion or sound could show.

## Part two: open `key.json`

Now read `STANDARD.md`, `guide/CRAFT.md` and `guide/LESSONS.md` in the workshop: two folders up from this one (`../../`).

5. Is the new piece unlike every piece in `reference/`: its point (what it argues and offers), its ground, its letters, its thing from life, its first picture? The same argument in a new setting is a repeat, and so is the same offer (what it asks the reader to do, on the same facts) told for a new occasion or a festival; a new confirmed fact about the offer makes it new.
6. Score the new piece from 1 to 5: idea, composition, typography, colour, finish, brand_fit, and pacing for a film. The reference pieces are the measure. 4: no weaker on this point than the weakest reference piece beside it. 5: as good as the best of them. 3: weaker than all of them.
7. For a film, from the workshop run `engine/bin/clipsheet <clip> <sheet.jpg> 0.3`, then `engine/bin/frame <clip> <prefix> <seconds>...` for the weakest moments at full size (`node engine/setup.mjs` builds every tool missing from `engine/bin`), and read the times from `node engine/film.mjs <id> --pace`.

## The verdict

**PASS** when all of these hold, and **FAIL** otherwise:

- nothing in the new piece is wrong;
- no finish fault shows at phone size, and its finish is no worse than that of the reference pieces beside it;
- it stands in the upper half of your blind ranking;
- it repeats no reference piece, and no score is below 4.

Give: the blind part as you wrote it, the verdict, each score with its reason tied to a file, the faults that must be repaired, and separately your wishes, at most three. A wish is no fault. Name the cause, not only the sign: "this photograph cannot stand this large" helps more than "the nails are soft". Say what you could not judge: you see still frames, so not motion in real time, and you cannot hear.

Never change your ranking after opening the key. Never soften a verdict because the work is nearly there, and never invent a fault to look strict.

Name as faults only what breaks a line in this guide, `guide/CRAFT.md`, `guide/LESSONS.md` or a rule, or what plainly looks worse than the reference pieces beside it. Your own taste beyond that is a wish: write it under wishes, never under faults.

A brand with no reference pieces yet gives you the new piece alone. Then say so in the verdict, and let only the faults and your own first feeling decide.
