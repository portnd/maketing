export {
  MAX_METADATA_BYTES,
  validateAuditEvent,
  type ActorType,
  type AuditEventInput,
} from './domain/audit-event.js';
export {
  canonicalJson,
  type JsonObject,
  type JsonPrimitive,
  type JsonValue,
} from './domain/canonical-json.js';
export {
  CHAIN_START,
  computeEventHash,
  GENESIS_HASH,
  HASH_BYTES,
  HASH_FORMAT_VERSION,
  verifyChain,
  type ChainBreak,
  type ChainBreakReason,
  type ChainedAuditEvent,
  type ChainPosition,
} from './domain/hash-chain.js';
export {
  appendAuditEvent,
  readAuditEvents,
  verifyAuditChain,
  type RecordedAuditEvent,
} from './infrastructure/audit-log-repository.js';
