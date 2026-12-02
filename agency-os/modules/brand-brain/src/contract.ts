/**
 * The Brand Brain contract for AI clients (ADR 0030): the BrandProfile shape and the drafting
 * instructions, with no database or model code behind them. The MCP server imports this subpath
 * so the profile a chat drafts is checked against the same schema the API enforces.
 */
export { brandProfileSchema, type BrandProfile } from './domain/brand-profile.js';
export { PROFILE_EXTRACT_INSTRUCTIONS } from './application/profile-extractor.js';
