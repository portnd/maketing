# 0060. Review rounds the client can compare

- **Status:** Accepted
- **Date:** 2026-12-19
- **Deciders:** Founder (sole decision-maker), Claude
- **Related:** ADR [0039](0039-client-portal.md), [0055](0055-media-sets-and-two-step-approval.md),
  [0057](0057-the-screening-room.md)

## Context

When a client sends a piece back, the team fixes it and passes it to them again. Until now the
client saw the new version with no trace of what they had asked, and no way to check that the fix
was made. Their comment lived on the old approval only, the old caption was overwritten, and the
old files were unlinked from the piece. So the client had to remember what they said and spot the
change by eye.

The founder asked for the piece page to say "this round fixes what you asked", show the request,
and let the client compare the two rounds. Two more requests came with it: let the client point at
the spot on the picture, and let them write the caption they want instead of describing it.

## Decision

1. **Every round keeps what it showed and how it ended.** `content.item_reviews` (one row per
   submission) gains `body`, `hashtags` and `media_ids` (what was submitted), and `decision_side`
   and `comment` (who closed the round and what they wrote). These are written on submit and on
   decide; nothing is rewritten later. All the columns are nullable, because rounds before this ADR
   kept nothing.
2. **The client reads only the rounds the client decided.** `GET …/items/:itemId/rounds` (needs
   `content.read`) lists closed rounds, newest first. For a client, rounds the team decided are left
   out: the team's own notes stay internal (ADR 0039).
3. **A file stays visible to the client if it was shown in a round they sent back.** File access
   already allowed files linked to a client-visible piece. It now also allows a file listed in
   `media_ids` of a round with `decision_side = 'client'`, so "the last round" can show files the
   team has since replaced. Files the team set aside before the client saw them stay hidden.
   A GIN index on `media_ids` (client rounds only) serves this check.
4. **The client page shows the change, not a log.** When a piece is back in `client_review` and the
   client's last word was "please fix", the page quotes it and offers "compare with the last round":
   both rounds' files side by side, new files marked, and the caption with removed words struck
   through and added words marked. Thai has no spaces, so words come from `Intl.Segmenter`. Past a
   size cap, the caption counts as rewritten.
5. **Pointing and rewriting become words for the team.** A tap on the picture is named by thirds
   ("มุมบนขวา") and leads its note. A rewritten caption is sent as its changes
   (`แคปชัน: แก้ "790" เป็น "750"`). Both go in the one comment the API already takes (≤ 2,000
   characters), so the team and the agents read them without a new format.
6. **Sending a piece back moves the client on.** The piece leaves their sight, so the page goes to
   the next waiting piece (or the list) and says it was sent. The next piece is passed as an id and
   checked on the server, so it cannot redirect anywhere else.

## Consequences

- A client can check a fix in seconds and is less likely to send the same note twice.
- Old files stay in storage while a round refers to them. They already did (`media_assets` are not
  deleted when unlinked); now some of them stay readable by the client.
- Rounds before this ADR show the request only, without the comparison.
- The tap position is kept as words, not coordinates. A precise mark for designers would need its
  own field; it is not needed yet.
