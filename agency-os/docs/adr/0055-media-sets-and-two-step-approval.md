# 0055. Media sets, a team look before the client, and files that leave the system finished

- **Status:** Accepted
- **Date:** 2026-12-17
- **Deciders:** Founder (sole decision-maker), Claude
- **Related:** ENGINEERING_STANDARDS §3, §4, §5; amends ADR [0037](0037-content-engine.md),
  [0039](0039-client-portal.md), [0053](0053-media-library-production-and-auto-posting.md) and
  [0054](0054-creative-direction-and-independent-media-review.md)

## Context

Content work has to end in files a brand can use: for one piece a clip, feed images, stories and a
caption. The first brand made that way got its nine pieces as folders on a laptop.
Agency OS could hold the files of one post in one size only, and one approval covered everything:
the client could open a draft, and whoever approved first, team or client, finished it.

The founder asked for this order: the team looks first, the client opens the piece and approves it
**inside the system**, and the approved files stay on the brand's content page, ready to download.

## Decision

### 1. One piece is one item: the media set

A new format `media_set` on the channel `multi` holds every size of one piece, up to 30 files with
at most 3 clips; its body is the caption. What a file is for (clip, feed, story) is read off its
kind and shape, never typed in. A set without files cannot be submitted. Sets are downloaded, not
posted by the system; auto-posting (ADR 0053) still works on single-channel posts.

### 2. Two steps, one approval request

`in_review` is the team's look. `pass_to_client` moves the item to `client_review`, where the client
decides. The team may also approve or send back at either step, for clients who leave it to us. The
approval request opened at submit stays open until the final decision, so the audit trail is one
story. The item keeps who passed it on and when; a decision keeps its side (`team` or `client`).

### 3. The client never sees unfinished work

The side comes from the member's role, never from the request. A client role sees an item, its files
and its place in lists only from `client_review` on; anything earlier answers 404, the same as an
item that does not exist. Two permissions carry this: `content.draft.read` (every agency role) and
`content.review` (agency owner, creative). `content.write` is taken from `client_admin`: the agency
writes, the client decides. The library, quality reviews and publishing state are the agency's. The
approvals queue leaves content reviews out for client roles.

### 4. A person hears the sound, at the team step

A clip whose only open point is the sound may be submitted (`awaiting_listener`). Nobody can pass it
on or approve it at the team step without saying that they listened; that is recorded as a person's
review in the same transaction.

### 5. Files come in by a signed address

A chat that renders files on a computer cannot carry 200 MB through a tool call. It asks for an
address for one SHA-256, then sends the file there with `curl`. The ticket is encrypted, holds the
workspace, brand, person, origin and hash, and lasts 15 minutes. The API stores the bytes only when
their hash matches, with the same checks and quotas as any upload. It uses `MEDIA_LINK_KEY` and
`PUBLIC_API_URL`; without either no address is given out.

### 6. Approved files leave as one ZIP

`clip-1.mp4`, `feed-1.jpg`, `story-1.jpg` and `caption.txt`, stored without compression and streamed,
so a large set costs no memory. Only approved, scheduled and published items can be downloaded.

## Alternatives considered

### One item per size, linked by a group

- **Cons:** the client approves one piece five times, and half-approved pieces appear.

### A second approval request for the client

- **Cons:** two rows to keep in step, and the generic queue shows the same piece twice.

### Hide drafts in the console only

- **Cons:** the API would still answer a client's own token. Access is decided by the server.

### Send the files to the client by link or e-mail

- **Cons:** the founder wants the approval inside the system, with a name and a time on it.

## Consequences

- Items in review when this is deployed wait for the team first. The client sees them after a pass.
- A client admin can no longer write drafts. No client had been invited when this was decided.
- A person removed from the workspace could still use an upload address for up to 15 minutes. It
  takes one known file and reads nothing.
- A decision made before this has no side recorded; it is not guessed.
- Migrations 0061–0063 only widen checks and add nullable columns, so the running version keeps
  working while they are applied.
- New values in API responses (`media_set`, `multi`, `client_review`, `pass_to_client`,
  `awaiting_listener`) are listed in `apps/api/openapi-breaking-allowlist.txt`. Our console and MCP
  server are the only clients, and both learn them in the same change.

## How it is enforced

- Domain unit and property tests for both sides' transitions; the role × route matrix.
- Service tests on PostgreSQL 17 with RLS: what each side can open, the sound rule, the ZIP.
- The API end-to-end test takes a set from upload through the client's approval to the download.

## Revisit triggers

- A client asks to approve only part of a set: model pieces inside a set.
- Teams pass work on without looking: require the passer to be someone other than the maker.
