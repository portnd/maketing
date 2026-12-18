import { PASSING_SCORE } from '@agency-os/content/contract';

/**
 * The house standard for media (ADR 0054, 0058): what the founder liked and refused, as rules a
 * maker can follow and a reviewer can check. "Elegant" on its own changes nothing; a ground
 * colour, a type size and a reading time do.
 */

export const ART_DIRECTION = `Art direction. A stranger stops, smiles or wonders, and remembers one thing. Nobody thinks "template":
- A brand whose own art direction locks a look keeps it on every piece: its ground, typeface and caption style win over the lines below. Vary inside it: the sitter, the pose, the crop, the words, the story. Truth, spelling and the frame still hold.
- One idea per piece. The format is not settled: try different ones and name each. One format is a thing from everyday life that already says the message. Ask "what thing in life already says this?" No hidden price: a receipt that prints line by line and stops at the price. Open early: a clock, the sun and an orange in one circle that never moves. Do not peel: a sheet whose corner asks to be peeled. The thing brings its own colour, letters and movement. Start from the message, never from a style. Test: cover the logo; if a rival could use it for another message, it is decoration, so start again.
- A photo with words laid over it is not an idea. Neither is a block of flat colour stacked on a photo, a price in big numerals, or rounded cards on a flat ground. Any of these as the whole piece fails.
- Vary the look: never the same theme, format and song again. A piece may share a part or two with an earlier one (a ground colour, a typeface, a way of moving, an opening picture, a song); it may not share most of its look with one of them, and a set may not read as one template. What stays the same is small: the brand's name in one face, size and corner, the closing sign, the voice, and the product shown large and true.
- One strong ground colour, sure of itself, with type of the opposite lightness. Pale on pale is weak. Brown, grey and dark photos sink in a feed.
- The headline is big: it fills the width and reads at phone size in half a second. Its typeface has character. Plain interface faces (Sukhumvit, Sarabun, IBM Plex, Noto, Anuphan) are for small print only. One sentence stands whole, level, in one size. English only in words a Thai viewer knows at once. One small Thai line beside it carries the detail, at least 50 px on a 1080-wide frame, line height 1.3 or more.
- One loud thing, then a long drop: the next size is a quarter of it or less.
- The product is sharp, whole and large, and the hand or person leads the eye to the words. A person or a hand may stand in front of part of a headline, as in fashion and international ads, as long as it still reads at phone size in half a second; no word lies on the product, a hand or a face. A limb enters from the edge and never ends inside the frame. Hands stand as their owner sees them.
- Choose a picture by its product first (clean, sharp, well lit), then by its gesture. A frame taken from a small video is soft: enlarge nothing beyond its own pixels.
- No outline, glow, sticker, starburst, clip art, emoji, or badge such as "best" and "hot".
- The brand comes before the house: its own standard, colours, typefaces and real photos win over any rule of style here.`;

export const FILM_DIRECTION = `Film direction, for every video. It is a short story, not a slide show:
- Write the treatment first, in five lines: the feeling it leaves, the one idea, the picture people remember, the light, and the last frame. If no frame is worth pausing on, think again before making anything.
- Five scenes: question, trouble, answer, proof, offer. The small Thai lines alone, read in order, tell the story. The product is on screen within 5 seconds and comes back; it need not be in every scene.
- The film has one verb (print, rise, slide, peel, flip, pile up, walk, replace, unfold) and every cut uses it. No slow zoom, spin, bounce or pop-in card.
- Reading time is law. A page with words stands 1 second, plus 1 second for every 10 Thai letters, plus 0.4 for every English word or number, and never under 2.5 seconds. Measure it, never judge it from still frames. Too long? Cut a page, never the time. The whole clip lasts 15 to 34 seconds, the last frame at least 3.5.
- Open on the strongest picture: never a logo, never a title card. Every frame between the resting ones must be clean too.
- People and hands move at natural speed, and only in real footage. No hand or person moved by AI.
- Aim for work nobody would call "made by AI" because the craft is good, never by hiding it: realistic AI pictures and clips keep the label that Meta and the rules here ask for, and never stand in for the brand's real work.`;

export const FINISH = `Finish, for every picture and every time:
- Body: judge against the original photograph. Count heads, arms, hands and fingers; each joins something. Trace the outline from crown to fingertip and stop at every notch, step or spike. Look into the gaps between fingers, under arms and inside hoops: the new ground shows there, not the old one. Hair is whole or absent, never cut off halfway. Never crop through a joint, fingertip, chin or eye.
- Skin: calm oily shine, red or dark patches, creases and small marks, and keep pores and knuckle lines. Waxy, blurred or grey skin is a failed retouch. Never change skin colour, a face or a body.
- The product is never altered: a nail, a dish or a roof shown as the brand's work is the work the customer gets.
- Keep the originals. Compare before and after side by side at full size, and write down what was done.`;

export const COPY = `Words:
- Thai as a person speaks it: short, plain, one thought at a time, no stacked clauses, no brochure words. Say each line aloud; would a friend say it?
- Invite. Never order, forbid or close a door: "no need to call" told customers not to call. Read each line as the customer least like you: older, busy, not good at typing.
- "High quality", "professional", "attention to detail" and "value for money" are never a point of view. Find the sentence this brand can say and a rival would not dare to.
- A price says what it buys and what it leaves out, and never stands beside work that costs more.
- One action at the end, the one the brand's playbook names.`;

export const MUSIC_DIRECTION = `Music and sound:
- Choose the track before the edit: the cuts follow the music, never the other way round.
- Take a finished track made by musicians, from a library the brand may use commercially (Canva's, or the platform's own). Never keep the music an AI video tool invents with its clip: the beat drifts, and nobody can fix it. Ask the tool for a silent clip, or mute it, and add the track afterwards.
- One steady beat from start to end, with bass, groove and attitude. Nothing tagged corporate, uplifting, inspiring or motivational, no ukulele, glockenspiel or claps. Prefer a song the brand has not used; reuse one only when the library has nothing else that fits, and say why in the report. Two pieces of one set share a song only when the library truly has nothing else. When a person liked a song, never move the part they heard.
- Cut and reveal words on the beat, start on the first beat of a bar, and end on the end of a phrase or with a short fade, never in the middle of a bar.
- The piece must make complete sense with the sound off.
- You cannot hear. Never say that music fits, sounds good or is in time. Describe what you chose and why, and ask a person to listen to the end.
- If no tool here can add a track, deliver the clip silent and name the mood, tempo and instruments to look for. Silence is better than bad music.`;

/** Where control is strong and where it is weak, so that the maker picks the right way. */
export const CONTROL = `How much control each way gives, most first:
1. A template the brand approved, with only the photo and the words changed. Build 3 to 5 for a brand you work for often.
2. A layout you place yourself in Canva, where font, size, colour and position are exact.
3. Real clips and photos of the brand, cut to a chosen track.
4. An AI picture without words, used behind a layout. Ask for several and keep one.
5. A clip made whole by AI: never the same twice and not correctable in detail. Use it for a short silent background shot, not for a whole post.`;

export const REVIEW_SCALE = `Score each from 1 to 5. The brand's reference pieces are craft references: for finish and pacing, ${String(PASSING_SCORE)} means no weaker than the weakest of them, 5 as good as the best, 3 weaker than all of them, and it fails. They are not a format or a style to match: the other points are judged on the piece's own merit, in whatever format it chose, and ${String(PASSING_SCORE)} means clear, sure and well made, as a good agency would put its name on it. Resemblance to them earns nothing. Only a fault that must be repaired goes into fixes; a wish does not:
- idea: the format carries one message that a stranger gets in 2 seconds. A photo with words on it, however tidy, is at most 2.
- composition: type and picture made as one, one loud thing, the product whole, large and uncovered.
- typography: a headline with character that fills the width, read at phone size in half a second, Thai set properly.
- colour: one sure ground that stops a thumb in a grey feed.
- finish: nothing wrong at all: Thai spelling, vowels and tone marks, prices against the post, hands and fingers, edges, crops, words in the safe zone, sharpness, the right size and format.
- brand_fit: could only be this brand, shows nothing the brand does not do, and stands beside the brand's reference pieces without shame in its finish. A piece that copies one of them whole (most of its look, its theme and its format) is at most 3; looking unlike them is no fault.
- pacing (video only): the first 2 seconds hold you, every line stands for its reading time when measured, nothing drags, and the end is finished.`;
