import type { Secret } from '@agency-os/config';
import { withAccessScope, type Database } from '@agency-os/db';
import { type AppError, type IdGenerator, type Clock, map, type Result } from '@agency-os/kernel';
import { revealCredential, type CredentialId, type VaultPrivateKeys } from '@agency-os/vault';
import type { CredentialReader } from '../application/ports.js';

/**
 * Reveals a connection's credential in the worker, inside the tenant's scope: the vault checks
 * the binding (tenant, credential, provider, purpose), refuses revoked credentials and audits
 * every reveal with the workflow that asked (ADR 0028 §4).
 */
export function createVaultCredentialReader(deps: {
  readonly db: Database;
  readonly keys: VaultPrivateKeys;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}): CredentialReader {
  return {
    reveal(ref, use): Promise<Result<Secret, AppError>> {
      return withAccessScope(deps.db, { tenantId: ref.tenantId }, async (trx) =>
        map(
          await revealCredential(
            trx,
            { tenantId: ref.tenantId, credentialId: ref.credentialId as CredentialId },
            {
              actor: { type: 'system', id: 'analytics-sync' },
              reason: `sync of connection ${use.connectionId} (${use.workflowId})`,
            },
            { ids: deps.ids, clock: deps.clock, keys: deps.keys },
          ),
          (credential) => credential.secret,
        ),
      );
    },
  };
}
