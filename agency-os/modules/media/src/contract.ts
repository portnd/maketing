/**
 * The Media Engine contract for clients (ADR 0042): windows, statuses, reasons and the limits the
 * API enforces, with no database code behind them. The API route schemas and the MCP server use
 * it, so what a chat drafts is refused before the call when it would be refused after it.
 */
export {
  MAX_CHANGE_BP_LIMIT,
  MAX_ALLOWED_CAMPAIGNS,
  MAX_PROPOSAL_VALIDITY_DAYS,
  MAX_SPEND_CAPS,
  KILL_SWITCH_STATES,
  RESUME_REASONS,
  STOP_REASONS,
  type KillSwitchState,
  type ResumeReason,
  type StopReason,
} from './domain/guardrails.js';
export {
  MAX_CHANGES,
  MAX_NOTE_CHARS,
  MAX_RATIONALE_CHARS,
  PROPOSAL_ACTIONS,
  PROPOSAL_STATUSES,
  VIOLATION_CODES,
  exceedsMaxChange,
  type ProposalAction,
  type ProposalStatus,
  type ViolationCode,
} from './domain/budget-proposal.js';
export { MAX_MONEY_MINOR } from './domain/arithmetic.js';
export { DEFAULT_WINDOW_DAYS, PERFORMANCE_WINDOWS, type WindowDays } from './domain/performance.js';
