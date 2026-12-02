/**
 * The Feedback Loop contract for AI clients (ADR 0038): channels, kinds, statuses and the limits
 * the API enforces, with no database code behind them. The MCP server imports this subpath so a
 * chat's call is refused before it is sent when it would be refused after.
 */
export {
  GAP_DOCUMENT_KINDS,
  GAP_DOCUMENT_STATUSES,
  MAX_DOCUMENT_BODY_CHARS,
  MAX_DOCUMENT_TITLE_CHARS,
  MAX_SOURCE_QUESTIONS,
  type GapDocumentKind,
} from './domain/gap-document.js';
export { MAX_CONTEXT_CHARS, MAX_QUESTION_CHARS, QUESTION_CHANNELS } from './domain/question.js';
export { MAX_TOPIC_NAME_CHARS, MAX_TOPIC_NOTES_CHARS, TOPIC_STATUSES } from './domain/topic.js';
