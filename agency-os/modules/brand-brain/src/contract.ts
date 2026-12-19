/**
 * The Brand Brain contract for AI clients (ADR 0030): the BrandProfile shape, the drafting
 * instructions and the document limits, with no database or model code behind them. The MCP
 * server imports this subpath so what a chat drafts or imports is checked against the same
 * schema the API enforces.
 */
export { brandProfileSchema, type BrandProfile } from './domain/brand-profile.js';
// The document limits the API enforces, so a chat importing pages is refused before the call.
export {
  DOCUMENT_KINDS,
  MAX_DOCUMENT_CHARS,
  MAX_SOURCE_URI_LENGTH,
  MAX_TITLE_LENGTH,
  type DocumentKind,
} from './domain/document.js';
// The promotion limits and words the API enforces (ADR 0058), so a chat is refused before the call.
export {
  MAX_PROMOTION_NAME_LENGTH,
  MAX_PROMOTION_OFFER_LENGTH,
  MAX_PROMOTION_SOURCE_URL_LENGTH,
  PROMOTION_ORIGINS,
  PROMOTION_STATES,
} from './domain/promotion.js';
export {
  PROFILE_EXTRACT_INSTRUCTIONS,
  profileExtractInstructions,
} from './application/profile-extractor.js';
// Pure text rules other modules apply before they store words from customers (the Feedback
// Loop's unanswered questions, ADR 0038): the same redaction and normalisation as ingestion.
export { redactPersonalData, type RedactionResult } from './domain/redaction.js';
export { normalizeText } from './domain/text.js';
