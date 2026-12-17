# 0057. The screening room: one dark look, lit by the work

- **Status:** Accepted
- **Date:** 2026-12-18
- **Deciders:** Founder (sole decision-maker), Claude
- **Related:** ADR [0027](0027-ops-console-as-a-nextjs-backend-for-frontend.md), [0039](0039-client-portal.md),
  [0055](0055-media-sets-and-two-step-approval.md), [0056](0056-six-menus-and-tools-per-brand.md)

## Context

The six menus of ADR 0056 were built on the old grey and white pages, and the founder turned that
look down. Three directions were drawn. The founder first asked for the very first dark mock, saw it
built, and then chose one of the three instead: the screening room.

What this agency makes is clips and pictures. The look has to show them large, and let a client
decide on a phone with one thumb.

## Decision

1. **Always dark, and lit by the work.** The page's backdrop takes the colour of the piece on it: the
   clip, or the picture that stands for it. The browser reads it from the file itself, so nobody
   picks colours and nothing is stored. It is darkened to one fixed brightness at most, whatever the
   hue, so words stay readable. Pages without work stay in plain dark.
2. **One light colour.** Ivory is both the words and the main button. Surfaces are dark or light
   veils, so they take on the room's colour. The only other colours say a state: wait, fine, wrong.
3. **The menu is a dock at the foot of the window**, for the team and the client alike. A phone shows
   the drawings and names only the open menu; every menu keeps its full name for screen readers.
4. **Work in hand is a row of tall posters.** The one in the middle plays its clip without sound,
   can be paused, and carries the one button that comes next. What waits for the team is first.
   A reader who asked their device for less motion gets still pictures.
5. **One decision, two buttons:** yes, or please fix. On a phone they take the dock's place at the
   foot of the window. Asking for a fix opens the words it needs, and only then can it be sent.
6. **Colours have names, not shades.** Pages use the names in `globals.css`; Tailwind's own palette
   is not used in pages.
7. **Paper stays light.** Printing swaps the same names for dark ink on white.
8. **The approvals queue names the piece, its brand and what is asked**, not the stored request. The
   raw request shows only where the decision is made in the queue itself.

A list of content now also says which picture is the first story (`storyId`), because a poster has
the tall frame of a clip and the cover is often a feed picture.

## Alternatives considered

### The first mock: near-black pages, menu in a side column, blue buttons

- **Pros:** closer to what most tools look like; more room for tables.
- **Cons:** built and shown first; the founder chose the screening room over it.

### Storing a colour with every file

- **Pros:** no work in the browser.
- **Cons:** a migration, a decoder for clips on the server and a backfill, for a decoration. The
  browser already has the file.

### Light and dark, following the device

- **Cons:** every page has to be checked twice, and work looks best in the dark.

## Consequences

- The colour needs scripting. Without it, or when a file cannot be read, the room is plain dark.
- The poster in the middle loads its clip as soon as it is centred; the others load pictures.
- The dock covers the foot of the window, so every brand page leaves room under its content.
- A new page that uses a palette colour fails a test.

## How it is enforced

- `src/app/globals.test.ts` fails when a page uses Tailwind's palette or plain white, and works out
  the contrast of every pair of text and surface in plain dark, in rooms of six strong colours and on
  paper. It fails below WCAG AA (4.5:1).
- `src/ui/room.test.ts` goes round the colour circle and checks that no room is too bright.
- `src/ui/reel.test.tsx` covers pausing and less motion.

## Revisit triggers

- Staff or clients ask for a light theme.
- Pages of numbers feel cramped with the menu at the foot of the window.
- A client needs the portal in their own colours.
