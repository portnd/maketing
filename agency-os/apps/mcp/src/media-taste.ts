import { PASSING_SCORE } from '@agency-os/content/contract';

/**
 * The house taste (ADR 0054), in rules a maker can follow and a reviewer can check. "Elegant" on
 * its own changes nothing; a margin, a type size and a tempo do.
 */

export const ART_DIRECTION = `Art direction. The work should look calm, expensive and deliberate, as if an art director signed it:
- One idea per piece, said in one sentence before you make it. If a picture needs two ideas, make two pictures.
- Space is the luxury. Leave at least 40% of the frame quiet, keep margins of at least 7% of the width, and align everything to one edge or one axis.
- Type: one family, at most three sizes, two weights. On a 1080-wide frame the smallest words are 32 px and the headline is at least twice the body. Thai needs a line height of 1.3 or more and a font with real Thai letters. No outlines, shadows, glows, stretched or gradient letters.
- Colour: two neutrals and one accent, taken from the brand or from the photo itself. No neon, no rainbow gradient.
- Light and material: one soft light from one side, true skin, real texture. Refuse plastic skin, floating sparkles, fake bokeh, glossy 3D and anything that says "AI" at first sight.
- Nothing decorative that does no work: no stickers, starbursts, clip art, emoji, stock smiles, or badges such as "best" and "hot".
- The product is the hero: sharp, uncropped, never under the words.
- Motion: one move per shot, slow in and slow out. Words stay up long enough to read twice. The last frame holds for 2 seconds and still works as a still picture.
- Make two or three really different directions for anything new, keep the best one, and say in one line why it won. Never show the first attempt because it is the first.
- The brand comes before the house: its art direction note, colours, fonts and real photos win over any rule of style here.`;

/** What separates an advertising film from words that move (ADR 0054). */
export const FILM_DIRECTION = `Film direction, for every video. It is a short advertising film, not a slide show:
- Write the treatment first, in five lines: the feeling it leaves, the one idea, the signature shot people remember, the light, and the last frame. If no shot is worth pausing on, think again before making anything.
- Let pictures carry it. Words appear in at most a third of the shots, 2 to 6 words at a time. A clip that still works as a set of posters is a slide show: refuse it.
- Open on the strongest picture: movement, texture or a question in the first second, never a logo or a title card.
- Film like a cinematographer: for each shot name the size (macro, close, medium, wide), the lens feel, one camera move with a reason (slow push in, slide, follow focus), the light and the sound you imagine. Vary the sizes, and never put two similar shots next to each other.
- Texture sells craft: gloss, steam, fabric, metal, skin, water, hands at work. Get closer than feels normal, and use slow motion once.
- One colour grade over the whole clip, with natural skin and real blacks. The product must stand out from its background in every frame, the last one above all.
- For an AI shot, describe one subject, one action, one move and one light, in 2 to 5 seconds. Start from the brand's real photo when there is one, so it shows the brand's own product. Make several, keep the best, and throw away any with hands, objects or reflections that change shape.
- Aim for work nobody would call "made by AI" because the craft is good, never by hiding it: realistic AI pictures and clips keep the label that Meta and the rules here ask for, and never stand in for the brand's real work.`;

export const MUSIC_DIRECTION = `Music and sound:
- Choose the track before the edit: the cuts follow the music, never the other way round.
- Take a finished track made by musicians, from a library the brand may use commercially (Canva's, or the platform's own). Never keep the music an AI video tool invents with its clip: the beat drifts, and nobody can fix it. Ask the tool for a silent clip, or mute it, and add the track afterwards.
- One steady beat from start to end: about 70 to 100 BPM for calm and premium, 100 to 120 for bright and quick. Few instruments, no singing over words, nothing that sounds like a ringtone or a corporate video.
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

export const REVIEW_SCALE = `Score each from 1 to 5. ${String(PASSING_SCORE)} means a good agency would put its name on it; 5 is rare; 3 means fine but forgettable, and it fails:
- idea: one clear idea that a stranger gets in 2 seconds.
- composition: balance, quiet space, alignment, and the product as the hero.
- typography: hierarchy, readable at phone size, Thai set properly.
- colour: few colours that belong together and to the brand.
- finish: nothing wrong at all: Thai spelling, vowels and tone marks, prices against the post, hands and fingers, edges, crops, words in the safe zone, sharpness, the right size and format.
- brand_fit: could only be this brand, and shows nothing the brand does not do.
- pacing (video only): the first 2 seconds hold you, words can be read, nothing drags, and the end is finished.`;
