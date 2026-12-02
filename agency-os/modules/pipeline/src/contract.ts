/**
 * The pipeline contract for clients (ADR 0036): the closed lists and limits the API enforces,
 * with no database code behind them. The API route schemas, the Ops Console and the MCP server
 * use these, so what a person types or a chat drafts is checked against the same rules.
 */
export {
  ACCOUNT_STATUSES,
  DATA_SOURCES,
  MAX_ACCOUNT_NAME_CHARS,
  MAX_FIT_REASON_CHARS,
  MAX_LABEL_CHARS,
  MAX_SOURCE_NOTE_CHARS,
  type AccountStatus,
  type DataSource,
} from './domain/account.js';
export {
  MAX_CONTACT_NAME_CHARS,
  MAX_CONTACT_ROLE_CHARS,
  MAX_EMAIL_LENGTH,
  MAX_PHONE_LENGTH,
} from './domain/contact.js';
export {
  DEAL_STAGES,
  DEFAULT_STAGE_PROBABILITIES,
  LOST_REASONS,
  MAX_DEAL_TITLE_CHARS,
  MAX_LOST_NOTE_CHARS,
  MAX_OFFER_NAME_CHARS,
  MAX_OFFER_TEXT_CHARS,
  OPEN_STAGES,
  STAGE_TRANSITIONS,
  type DealStage,
  type LostReason,
  type OpenStage,
  type StageProbabilities,
} from './domain/deal.js';
export { ICP_LIMITS, SIZE_BANDS, type SizeBand } from './domain/icp.js';
export {
  MAX_BODY_CHARS,
  MAX_SUBJECT_CHARS,
  OUTREACH_CHANNELS,
  type OutreachChannel,
  type OutreachStatus,
} from './domain/outreach.js';
export {
  MAX_LINE_DESCRIPTION_CHARS,
  MAX_LINES,
  MAX_PROPOSAL_BODY_CHARS,
  MAX_PROPOSAL_TITLE_CHARS,
  MAX_QUANTITY,
  MAX_VALIDITY_DAYS,
  MAX_VAT_RATE_BP,
  PROPOSAL_OUTCOMES,
  PROPOSAL_STATUSES,
  THAI_VAT_RATE_BP,
  type ProposalOutcome,
  type ProposalStatus,
} from './domain/proposal.js';
export { MAX_DECISION_NOTE_CHARS, REVIEW_STATUSES, type ReviewStatus } from './domain/review.js';
export { MAX_MONEY_MINOR, MAX_URL_LENGTH } from './domain/validation.js';
