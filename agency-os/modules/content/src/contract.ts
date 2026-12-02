/**
 * The Content Engine contract for AI clients (ADR 0037): formats, channels, statuses and the
 * limits the API enforces, with no database code behind them. The MCP server imports this
 * subpath so a chat's draft is refused before the call when it would be refused after it.
 */
export {
  BODY_LIMITS,
  CONTENT_AUDIENCES,
  CONTENT_CHANNELS,
  CONTENT_FORMATS,
  CONTENT_LANGUAGES,
  CONTENT_STATUSES,
  EDITABLE_STATUSES,
  FORMAT_CHANNELS,
  MAX_HASHTAG_CHARS,
  MAX_HASHTAGS,
  MAX_MEDIA_LINKS,
  MAX_MEDIA_NOTES_CHARS,
  MAX_TITLE_CHARS,
  MAX_URL_LENGTH,
  type ContentChannel,
  type ContentFormat,
  type ContentStatus,
} from './domain/content-item.js';
export { MAX_METRIC_VALUE } from './domain/metrics.js';
