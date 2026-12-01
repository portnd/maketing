# Data catalog: personal and sensitive data

ENGINEERING_STANDARDS §4.5 requires every column that holds personal data to be listed here, with
its purpose, legal basis under PDPA, and retention. A migration that adds such a column updates
this file in the same change.

**Status:** draft. Retention periods and legal bases are proposals until legal counsel reviews
them (**TO VERIFY**, Founder, before the first client data is ingested). Cross-border processing
(model and embedding providers, R11 in ACTION_PLAN.md) is part of the same review.

| Column                                      | Data                                                                               | Purpose                              | Legal basis (proposed)                                                               | Retention (proposed)                             | Leaves Thailand?                                    |
| ------------------------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------ | ------------------------------------------------------------------------------------ | ------------------------------------------------ | --------------------------------------------------- |
| `core.users.email`                          | Staff and client-user email                                                        | Sign-in identity, notifications      | Contract                                                                             | Account lifetime + 90 days                       | No                                                  |
| `core.users.display_name`                   | Name                                                                               | Shown in the console and portal      | Contract                                                                             | Account lifetime + 90 days                       | No                                                  |
| `core.users.idp_subject`                    | IdP pseudonymous identifier                                                        | Links the IdP login to the user      | Contract                                                                             | Account lifetime + 90 days                       | No                                                  |
| `core.approval_requests.decision_note`      | Free text from the approver; may name people                                       | Explains a decision                  | Legitimate interest (accountability)                                                 | 2 years                                          | No                                                  |
| `core.approval_requests.payload`            | Draft content awaiting approval; may contain personal data                         | Shows the approver what they approve | Contract (with the client)                                                           | 2 years                                          | No                                                  |
| `core.outbox_events.payload`                | Identifiers only, by convention (no free text)                                     | Reliable event delivery              | Contract                                                                             | Purge published events after 30 days (job TBD)   | No                                                  |
| `core.audit_events.actor_id`                | Pseudonymous user/agent id                                                         | Tamper-evident audit trail           | Legal obligation / legitimate interest                                               | 5 years (append-only)                            | No                                                  |
| `brand_brain.documents.title`, `source_uri` | Document titles; a testimonial title may name a customer                           | Find and cite sources                | Contract (with the client)                                                           | Until the client deletes it or the contract ends | No                                                  |
| `brand_brain.document_chunks.content`       | Client brand material; **testimonials can contain customer names and experiences** | Retrieval for agents                 | Contract (client's own basis for its customers' testimonials, ensured by the client) | Same as the document                             | **Yes**: sent to Voyage AI for embedding (ADR 0023) |
| `brand_brain.document_chunks.embedding`     | Vector derived from the content                                                    | Similarity search                    | Same as the content                                                                  | Same as the document                             | Produced outside Thailand                           |
| `brand_brain.profiles.profile`              | Structured brand profile; should not contain personal data                         | Every agent's brand knowledge        | Contract                                                                             | Versions kept for the contract term              | **Yes**: sent to Anthropic when agents read it      |

## Rules

- Audit metadata and outbox payloads carry identifiers, never free text or names.
- Model and embedding calls receive only what the task needs. Testimonials are redacted at
  ingestion, before hashing, storage, embedding or any model call: e-mails, Thai phone numbers,
  national IDs, card numbers and LINE handles become placeholders such as `[redacted-phone]`
  (ADR 0025). Names are not redacted by rule: testimonials keep customers' initials only, and
  people check this when adding them. Other document kinds keep the brand's own contact details.
- Deleting a document (PDPA erasure request) removes its chunks and embeddings:
  `DELETE /v1/tenants/{tenantId}/brands/{brandId}/documents/{documentId}?reason=…` (permission
  `brand.erase`: `client_admin`, or `agency_owner` on the client's written instruction). The
  audit event records only the document id, the closed-list reason and the chunk count (ADR 0024).
  A profile that relied on the erased text is re-extracted and re-approved by hand; backups age
  out with their retention window.
