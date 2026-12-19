# Craft: numbers you can check

These are the house's lines for a brand without a look of its own. When the brand's `STANDARD.md` locks a look (its ground, its typeface, a caption box, a pale ground), the look wins and the lines below that fight it give way. Spelling, the frame, safe zones, sizes you can read and reading time never give way.

## The frame

- Feed 1080 x 1350, story and clip 1080 x 1920. Words stay 40 px off the sides, below 250 px and above 1590 px in a story.
- One loud thing, then a long drop: the next size is a quarter of it or less. At most two text elements besides the brand's name; the one picture that closes the set may carry price, place and contact as well, as one quiet block, with the brand's name in it once.
- The eye goes from the person or product to the words without a bump. Nothing almost touches.
- Type and picture are one scene: same light, same ground. Cover either and the other looks unfinished.

## Type

- The headline fills the width and reads at phone size in half a second. Level, one block, one size per sentence. A person or a hand may stand in front of part of it, as in fashion and international ads, as long as it still reads at phone size in half a second.
- The face has character and belongs to the thing: printer letters on a receipt, a fat round face for a sun, a fashion serif for sheer colour. Find it on Google Fonts. For a Thai headline too: Mitr, Kodchasan, Chakra Petch, Chonburi, Charm, Srisakdi and others all speak differently. Plain interface faces (Sarabun, Noto, IBM Plex, Anuphan) are for small print only.
- English headlines use words a Thai viewer knows at once: "NEW NAILS", never an idiom. The Thai line says the same thing plainly, 50 px or more.
- Thai needs room above: line height 1.3 or more. Open every vowel and tone mark at full size. Never split a word.
- At least 85% of a word's ink stands out 3:1 from what is behind it. If it does not, move the picture. No box, outline, glow or dark gradient to rescue it.
- No word on a nail, the product or a face. Not even one letter on one nail. The back of a hand may carry the Thai line, the tag or the accent word, clear of every nail (founder, 19 Dec 2026).

## Colour

- One strong ground, sure of itself, type of the opposite lightness. Pale on pale is weak; grey, brown and dark photos sink in a feed.

## Picture

- Choose by the product first: clean, even, sharp, well lit. Then by gesture. A beautiful pose with rough work is refused.
- Never enlarge beyond its own pixels. A frame from a small video is soft: use it small or not at all.
- See-through things (clear nails, glass, veils, smoke, wet hair) carry their old background inside them. Never cut them out: they turn into dark or dirty shapes. Leave that photograph whole, inside a shape the idea gives it (a window, a frame, an opening), or use another one.
- The product is the brightest, sharpest, most detailed thing in the picture. If what you drew around it sparkles more, calm the drawing.
- A cut-out only when the idea needs the thing to leave its picture. Whole photographs have no edge that can go wrong. A cut-out has a shadow that matches its light.
- A limb enters from the edge, never ends inside the frame. Never crop through a joint, fingertip, chin or eye. Hands stand as their owner sees them: never turn or mirror one to fill a layout. Pictures of one set must not be the same crop again: each shows something new.

## Body and skin: every picture, every time

1. Count heads, arms, hands, fingers. Trace the outline from crown to fingertip and stop at every notch, step or spike. Look into the gaps between fingers, under arms, inside hoops: the new ground shows there, not the old one. Hair is whole or absent.
2. `node engine/finish.mjs <picture>` measures and writes a sheet. FAIL: a part is missing. LOOK: open the sheet there. CLEAR is not a pass.
3. Repair an edge with `matte` (whole outline in one piece), `wipe` for leftovers, `shave` for a fringe. Even the skin with `retouch` (cut-outs) or `even` and `calm` (whole photographs): oily shine, red patches, creases. Pores and knuckle lines stay. Waxy or grey skin is a failed retouch: `retouch` measures the lines it kept and stops with WAXY under 0.9, and it refuses to run until every nail, ring, prop and piece of cloth is listed as a shape. Skin that already looks like a healthy person in good light is signed off `clean`, untouched. The first lines of each file in `engine/tools/` say how to call it.
4. Never change skin colour, a face, a body, or the product: the nail, dish or roof shown is the one the customer gets.
5. Compare before and after at full size, then sign off: `node engine/finish.mjs <picture> <retouched|clean|none> "<what you saw>"`.

## Film

- A story in five scenes: question, trouble, answer, proof, offer. The Thai lines alone, in order, tell it.
- One verb for the whole film: print, rise, slide, peel, flip, switch, pile up, unfold. No slow zoom, spin, bounce or pop-in card.
- Reading time is law: 1 s a page, plus 1 s per 10 Thai letters, plus 0.4 s per English word or number, never under 2.5 s. 15 to 34 s in all, last frame at least 3.5 s. Too long? Cut a page, never the time.
- Reading time is the floor, not the pace. The reference films change what you see by about 4 s, then every 3 to 5 s. The first page never holds longer than 5 s, and no headline stays on for more than half the film: a page that must hold longer carries too many words, so move a line to another page. The film ends on its own move: the last motion carries into the closing sign, never a cut away from it. Check on the clip sheet at 0.5 s when the picture first changes.
- The frame never stands still for more than 3.5 s before the closing sign (the opening page up to 5 s): a new picture, or a crop, pose or place that moves the picture by 8% of its size. The stage's 3% push-in is not a change, and neither is a new caption under the same photo; only a page with no photo moves on with a new line. `film.mjs` checks it (STILL); a page that must hold longer for reading moves inside it, such as a second, closer crop of the same photo.
- First frame is the strongest picture. Every frame between the keys is clean too: a move can hide the product, drop the brand's name or cross a word.
- Cuts fall on the beat. One song per film, licensed for ads; prefer one the brand has not used. The song has bass, groove and attitude. Nothing tagged corporate, uplifting, inspiring or motivational, no ukulele, glockenspiel or claps. Never move the start of a song a person liked. You cannot hear: say so.
- People and hands move only in real footage.

## Words

- Say it aloud. Would a friend say it? Short, plain, no stacked clauses, no brochure words.
- Invite. Never order, forbid or close a door. Read it as the customer least like you: older, busy, not good at typing.
- A price says what it buys and what it leaves out, and never stands beside work that costs more.
