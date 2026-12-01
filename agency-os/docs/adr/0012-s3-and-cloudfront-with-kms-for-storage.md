# 0012. Amazon S3 + CloudFront with KMS encryption for object storage

- **Status:** Superseded for stage 1 by [0026](0026-stage-1-platform-on-digitalocean-with-self-hosted-keycloak.md); kept as the AWS exit path
- **Date:** 2026-12-01
- **Deciders:** Founder, Claude
- **Related:** ACTION_PLAN §2.2 A12, §4.3 (Asset); ENGINEERING_STANDARDS §4.5, §5; ADR [0008](0008-aws-region-thailand-with-singapore-fallback.md), [0014](0014-secrets-manager-and-kms-envelope-encryption.md), [0016](0016-provider-abstraction-for-creative-generation.md)

## Context

We store client brand documents (PDFs, decks), raw session videos and audio,
generated images/videos, report exports and backups. Some contain personal data
(faces, voices, names). Usage rights per asset matter (Asset entity tracks rights).
Files must stay inside the AWS security perimeter and be served efficiently to the
Portal/Console and to platforms when publishing.

## Decision

1. **Amazon S3** in the primary region (ADR 0008) for all objects, with:
   Block Public Access on (account and bucket level), **SSE-KMS** with
   customer-managed keys (per environment; S3 Bucket Keys enabled for cost),
   versioning, TLS-only bucket policies, access logging.
2. **Tenant-scoped keys:** object keys are prefixed with `tenant_id`; access is
   always mediated by the application after an authorization check — clients never
   get bucket-wide credentials.
3. **Uploads** via short-lived presigned URLs scoped to one key, with size and
   content-type limits; uploaded files are scanned (malware scan approach TBD in the
   Content engine design) before use.
4. **Delivery** via **CloudFront** with Origin Access Control (bucket not public).
   Private assets use signed URLs/cookies with short expiry; personal-data assets
   are not cached at the edge beyond what the signed URL lifetime requires.
5. **Lifecycle rules** implement retention policies from the data catalog
   (PDPA deletion and anonymisation), plus storage-class transitions for large media.
6. Metadata (owner, rights, consent, retention) lives in Postgres (Asset rows, RLS);
   S3 holds bytes only.

## Alternatives considered

### Third-party media platforms (e.g. Cloudinary, Mux)

- **Pros:** built-in transformations, transcoding and adaptive streaming; fast to integrate.
- **Cons:** client personal data (faces/voices) leaves our perimeter; extra DPA and
  PDPA transfer analysis; vendor lock-in for URLs.
- **Why not chosen:** perimeter and data-location goals. May be used later behind
  the ADR 0016 abstraction for non-personal generated assets if justified.

### Cloudflare R2

- **Pros:** no egress fees; S3-compatible API.
- **Cons:** outside the AWS IAM/KMS/CloudTrail perimeter; separate security model.
- **Why not chosen:** one security perimeter.

### Storing files in Postgres (bytea / large objects)

- **Pros:** transactional with metadata; RLS applies directly.
- **Cons:** bloats the database, backups and replicas; poor for large media.
- **Why not chosen:** wrong tool for media sizes.

## Consequences

### Positive

- Encryption, access control and audit (CloudTrail data events if enabled) consistent
  with the rest of the system.
- Durable storage with lifecycle-driven retention.

### Negative

- Media transformations/transcoding are ours to build or source (MediaConvert,
  in-house workers, or an ADR 0016 provider).
- KMS request costs for high-volume reads (mitigated by Bucket Keys) and KMS key
  policies must allow CloudFront OAC to decrypt — a common misconfiguration.
- CloudFront edge locations are outside Thailand; caching personal-data objects at
  the edge has PDPA implications and is therefore restricted.
- Egress costs for large video delivery.

## How it is enforced

- Terraform modules for buckets set the defaults; **Checkov** fails on public access,
  missing encryption, missing TLS-only policy or missing versioning.
- AWS Config rules and Security Hub detect drift in all accounts.
- `platform/security` owns presigned URL creation; dependency-cruiser restricts the
  S3 client to `platform/*` and module infrastructure adapters.
- Authorization tests cover asset download/upload endpoints (allowed and denied).

## Revisit triggers

- Media processing needs (transcoding, streaming) exceed what we can build cheaply.
- Egress cost for media delivery becomes material in cost per client.
- A client requires customer-managed keys per tenant (BYOK) → per-tenant KMS keys.
