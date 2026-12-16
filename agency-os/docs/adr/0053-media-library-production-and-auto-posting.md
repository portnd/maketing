# 0053. Media library, production through Canva, and approved auto-posting

- **Status:** Accepted
- **Date:** 2026-12-17
- **Deciders:** Founder (sole decision-maker), Claude
- **Related:** ACTION_PLAN §4.4, §6 W8–W9, §8.5, §8.10, D16; ENGINEERING_STANDARDS §4, §5, §6;
  ADR [0012](0012-s3-and-cloudfront-with-kms-for-storage.md),
  [0016](0016-provider-abstraction-for-creative-generation.md),
  [0028](0028-data-foundation-analytics-warehouse-and-credential-vault.md),
  [0030](0030-agent-chat-over-mcp-as-the-reasoning-layer.md),
  [0037](0037-content-engine.md)

## Context

The Content Engine (ADR 0037) plans, drafts, checks and approves words. A person still makes the
picture or the video elsewhere, keeps the file elsewhere and posts by hand. On 2026-12-17 the
founder asked for three things: produce images and video, keep the files with the post, and post to
the channels automatically.

Constraints:

- **No added cost** (founder, 2026-12-09): no new paid service. The existing server and the Canva
  plan the agency already has are available. Spaces (ADR 0026) is billable, so it waits.
- **Autonomy L1** (§4.4): a person approves everything before it goes out.
- **D16:** real photos first; generated media never shows invented customers or staff.
- Meta's rules, read on 2026-12-17 (Graph API v27.0): an Instagram image must be a JPEG of at most
  8 MB that Meta can fetch from a public URL; a Reel can be uploaded as bytes; a container expires
  after 24 hours. Canva export links expire after 24 hours, so a link is not storage.

## Decision

### 1. Files belong to the content module

- **`content.media_assets`**: one row per stored file of a brand: kind, MIME type, size, SHA-256,
  pixel size, duration, where it came from (`upload`, `canva`), what it is (`real`, `design`,
  `ai_generated`), alt text and a rights note. The same bytes are stored once per brand.
- **`content.item_media`**: the ordered files of an item, at most 10.
- Files change only while the words may change (`idea`, `draft`, `changes_requested`). **Approval
  therefore covers the exact files that go out**; `revise` is the only way back.
- Both tables have FORCE RLS and composite foreign keys, so a file of one brand can never be
  attached to another brand's item.

### 2. Bytes live on the server's disk, behind a port

- `MediaStore` is a port. Its first adapter writes to a private Docker volume shared by the API
  (read and write) and the worker (read only). An S3-compatible adapter can replace it later.
- Keys are built from ids only (`tenant/brand/asset`), never from a file name. A file is written to
  a temporary name, synced and renamed, and its row is inserted after that.
- Type, pixel size and duration are read from the bytes, never trusted from the caller. Accepted:
  JPEG and PNG up to 8 MB, MP4 and MOV up to 200 MB. Each workspace has a storage quota, because
  the disk is shared.

### 3. Production runs in chat, through Canva

- The chat reads the approved brief, produces the design or video with the Canva connector, and
  calls `import_content_media` with the export link. The server fetches it and stores the bytes.
- The server fetches only from an allow-list of hosts (`export-download.canva.com`), over https,
  without following redirects and with a size cap, so the tool cannot be used to reach internal
  addresses.
- No Canva credential is stored in Agency OS (ADR 0030: the chat does the creative work).

### 4. Posting is a separate, narrow step

- **`content.channel_accounts`**: a brand's Facebook Page or Instagram account, with its token in
  the vault. Auto-posting is **off** until a person turns it on for that account, and only posts
  planned after that moment go out (`auto_post_since`), so nothing old is posted by surprise.
- A person connects an account by pasting a Meta token once. The API asks Meta which Pages it
  reaches and keeps only the chosen **Page's own token**, sealed; the pasted token is not stored.
  Connecting another Page turns auto-posting off again. Only the worker can open the token.
- **`content.publications`**: one row per item and planned time: status, external ids, attempts and
  the last error code. At most one row of an item is open. Trying again after a failure needs a new
  time from a person.
- A schedule looks every 5 minutes for items that are `scheduled`, due, approved by a person, and
  on a channel account with auto-posting on. Nothing else is ever posted.
- Only `caption` items go out: the body of a script or a carousel is instructions for whoever makes
  it, not a post. Text alone (Facebook), up to 10 images, or one video as a Reel. The console shows
  the exact text before approval, without Markdown marks and with the hashtags.
- **Never post twice.** Meta's publish calls are not idempotent. The step is recorded before the
  call. If the outcome is unknown (a timeout after sending), the publication becomes
  `needs_check` and a person looks; it is never retried automatically. Failures that certainly
  happened before publishing are retried with backoff.
- A post more than 6 hours late is not sent: it becomes `failed` with the reason.
- A refused token or a missing permission stops the whole account (`needs_attention`) until it is
  connected again, instead of failing its posts one by one.
- Instagram images need a public URL. The API serves them at an unguessable, signed address that
  works for one file and expires in 1 hour.
- Media marked `ai_generated` is sent with Meta's `is_ai_generated` flag. Meta documents no such
  label for a Page's photo post, so an AI picture for Facebook is left to a person.
- TikTok, LINE, LinkedIn and Google Business Profile stay manual until their access exists. TikTok
  needs an audited app to post publicly; drafts to the user's inbox are the first step there.

### 5. Permissions

- Reading files: `content.read`. Adding and attaching them: `content.write`. Approving: unchanged.
- Connecting a channel account and turning auto-posting on or off: `content.publish.manage`
  (`agency_owner`, `client_admin`).

## Alternatives considered

### Store bytes in PostgreSQL

- **Pros:** one transaction, RLS on the bytes.
- **Cons:** video bloats the database and every backup. ADR 0012 already refused it.

### Spaces or S3 now

- **Pros:** durable, signed URLs built in, off the shared disk.
- **Cons:** a new bill, which the founder ruled out.
- **Why not chosen:** the port keeps the move small when a client's volume justifies it.

### A third-party scheduler

- **Pros:** many channels at once.
- **Cons:** a subscription, and the client's page tokens leave our vault.

## Consequences

### Positive

- The reviewer sees the real file, and that exact file is posted.
- Results can be compared by origin and format, because the file stays with the item.

### Negative

- Files on one disk are only as safe as its backup. The volume must join the server's backup
  before a client's only copy of a file is kept here.
- `needs_check` asks a person to look at the page after an unclear failure.
- The production step needs a chat with the Canva connector; the server cannot do it alone.
- Cutting real footage (highlights, Thai subtitles) is not covered yet.

## How it is enforced

- Domain unit and property tests, store tests on PostgreSQL 17 with RLS, the tenant-isolation suite
  and the role × route matrix.
- Contract tests for the Meta client against a fake Graph API, including timeouts after sending.

## Revisit triggers

- The volume passes half of its quota, or a client's only copy of a file lives here: move to S3.
- TikTok or Google grants access: add that channel behind the same publication states.
