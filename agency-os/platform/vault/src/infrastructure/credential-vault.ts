import { appendAuditEvent, type ActorType } from '@agency-os/audit';
import { Secret } from '@agency-os/config';
import type { ScopedTransaction } from '@agency-os/db';
import {
  AppError,
  err,
  ok,
  type Clock,
  type Id,
  type IdGenerator,
  type Result,
  type TenantId,
} from '@agency-os/kernel';
import {
  associatedData,
  CREDENTIAL_PURPOSES,
  MAX_LABEL_LENGTH,
  MAX_SECRET_BYTES,
  PROVIDER_FORMAT,
  rotationDue,
  type CredentialPurpose,
} from '../domain/credential.js';
import {
  open,
  rewrap,
  seal,
  type SealedSecret,
  type VaultPrivateKeys,
  type VaultPublicKey,
} from './envelope.js';

export type CredentialId = Id<'CredentialId'>;

export interface Actor {
  readonly type: ActorType;
  readonly id: string;
}

export interface StoreCredentialInput {
  readonly tenantId: TenantId;
  readonly provider: string;
  readonly purpose: CredentialPurpose;
  /** Human-readable, non-secret: "Meta system user (ads_read)". */
  readonly label: string;
  readonly secret: Secret;
  readonly createdBy: Actor;
}

export interface RevealedCredential {
  readonly id: CredentialId;
  readonly provider: string;
  readonly purpose: CredentialPurpose;
  readonly secret: Secret;
}

export interface CredentialRef {
  readonly tenantId: TenantId;
  readonly credentialId: CredentialId;
}

interface Deps {
  readonly ids: IdGenerator;
  readonly clock: Clock;
}

/**
 * Every vault operation is audited in the same transaction, or not at all: a failed audit write
 * throws, which rolls the transaction back (nothing stored, revoked or revealed without a record).
 */
async function audit(
  trx: ScopedTransaction,
  event: Parameters<typeof appendAuditEvent>[1],
  ids: IdGenerator,
): Promise<void> {
  const recorded = await appendAuditEvent(trx, event, ids);
  if (!recorded.ok) throw recorded.error;
}

function validation(field: string, message: string): AppError {
  return new AppError('VALIDATION_FAILED', `Invalid credential: ${message}`, {
    details: { field },
  });
}

function validate(input: StoreCredentialInput): AppError | undefined {
  if (!PROVIDER_FORMAT.test(input.provider))
    return validation('provider', 'unknown provider format');
  if (!CREDENTIAL_PURPOSES.includes(input.purpose)) return validation('purpose', 'unknown purpose');
  const label = input.label.trim();
  if (label.length === 0 || label.length > MAX_LABEL_LENGTH) {
    return validation('label', `label must be 1 to ${String(MAX_LABEL_LENGTH)} characters`);
  }
  if (input.createdBy.id.length === 0 || input.createdBy.id.length > 200) {
    return validation('createdBy', 'actor id must be 1 to 200 characters');
  }
  // Buffer.byteLength counts UTF-8 bytes.
  const bytes = Buffer.byteLength(input.secret.reveal());
  if (bytes === 0 || bytes > MAX_SECRET_BYTES) {
    return validation('secret', `secret must be 1 to ${String(MAX_SECRET_BYTES)} bytes`);
  }
  return undefined;
}

/**
 * Encrypts and stores a credential, and records who stored it. Needs only the vault's public key:
 * the API can store a credential but can never read one back.
 */
export async function storeCredential(
  trx: ScopedTransaction,
  input: StoreCredentialInput,
  deps: Deps & { readonly key: VaultPublicKey },
): Promise<Result<CredentialId, AppError>> {
  const invalid = validate(input);
  if (invalid !== undefined) return err(invalid);

  const id = deps.ids.next<'CredentialId'>();
  const now = deps.clock.now();
  const sealed = seal(
    input.secret.reveal(),
    associatedData({
      tenantId: input.tenantId,
      credentialId: id,
      provider: input.provider,
      purpose: input.purpose,
    }),
    deps.key,
  );
  await trx
    .insertInto('vault.credentials')
    .values({
      id,
      tenant_id: input.tenantId,
      provider: input.provider,
      purpose: input.purpose,
      label: input.label.trim(),
      key_id: sealed.keyId,
      wrapped_key: sealed.wrappedKey,
      iv: sealed.iv,
      ciphertext: sealed.ciphertext,
      auth_tag: sealed.authTag,
      rotate_after: rotationDue(now),
      created_by_type: input.createdBy.type,
      created_by_id: input.createdBy.id,
    })
    .execute();

  await audit(
    trx,
    {
      tenantId: input.tenantId,
      occurredAt: now,
      actor: input.createdBy,
      action: 'vault.credential_stored',
      target: { type: 'credential', id },
      metadata: { provider: input.provider, purpose: input.purpose },
    },
    deps.ids,
  );
  return ok(id);
}

/**
 * Decrypts a credential for one use, inside the worker, and records that it happened and why.
 * Refuses revoked credentials. The plaintext comes back wrapped in `Secret`, so it cannot reach
 * a log or a serialised object by accident.
 */
export async function revealCredential(
  trx: ScopedTransaction,
  ref: CredentialRef,
  use: { readonly actor: Actor; readonly reason: string },
  deps: Deps & { readonly keys: VaultPrivateKeys },
): Promise<Result<RevealedCredential, AppError>> {
  const row = await trx
    .selectFrom('vault.credentials')
    .select([
      'provider',
      'purpose',
      'key_id',
      'wrapped_key',
      'iv',
      'ciphertext',
      'auth_tag',
      'revoked_at',
    ])
    .where('tenant_id', '=', ref.tenantId)
    .where('id', '=', ref.credentialId)
    .executeTakeFirst();
  if (row === undefined) return err(new AppError('NOT_FOUND', 'Credential not found'));
  if (row.revoked_at !== null) return err(new AppError('FORBIDDEN', 'Credential has been revoked'));

  const purpose = row.purpose as CredentialPurpose;
  const plaintext = open(
    {
      keyId: row.key_id,
      wrappedKey: row.wrapped_key,
      iv: row.iv,
      ciphertext: row.ciphertext,
      authTag: row.auth_tag,
    },
    associatedData({
      tenantId: ref.tenantId,
      credentialId: ref.credentialId,
      provider: row.provider,
      purpose,
    }),
    deps.keys,
  );
  if (!plaintext.ok) return plaintext;

  await audit(
    trx,
    {
      tenantId: ref.tenantId,
      occurredAt: deps.clock.now(),
      actor: use.actor,
      action: 'vault.credential_decrypted',
      target: { type: 'credential', id: ref.credentialId },
      metadata: { provider: row.provider, purpose, reason: use.reason.slice(0, 200) },
    },
    deps.ids,
  );
  return ok({
    id: ref.credentialId,
    provider: row.provider,
    purpose,
    secret: new Secret(plaintext.value),
  });
}

/** Revokes a credential: it never decrypts again. Revoking twice keeps the first record. */
export async function revokeCredential(
  trx: ScopedTransaction,
  ref: CredentialRef,
  revocation: { readonly actor: Actor; readonly reason: string },
  deps: Deps,
): Promise<Result<void, AppError>> {
  const reason = revocation.reason.trim();
  if (reason.length === 0 || reason.length > 500) {
    return err(validation('reason', 'reason must be 1 to 500 characters'));
  }
  const now = deps.clock.now();
  const updated = await trx
    .updateTable('vault.credentials')
    .set({ revoked_at: now, revoked_reason: reason })
    .where('tenant_id', '=', ref.tenantId)
    .where('id', '=', ref.credentialId)
    .where('revoked_at', 'is', null)
    .executeTakeFirst();
  if (updated.numUpdatedRows === 0n) {
    const exists = await trx
      .selectFrom('vault.credentials')
      .select('id')
      .where('tenant_id', '=', ref.tenantId)
      .where('id', '=', ref.credentialId)
      .executeTakeFirst();
    return exists === undefined
      ? err(new AppError('NOT_FOUND', 'Credential not found'))
      : ok(undefined);
  }
  await audit(
    trx,
    {
      tenantId: ref.tenantId,
      occurredAt: now,
      actor: revocation.actor,
      action: 'vault.credential_revoked',
      target: { type: 'credential', id: ref.credentialId },
      metadata: { reason: reason.slice(0, 200) },
    },
    deps.ids,
  );
  return ok(undefined);
}

/**
 * After a vault key rotation: moves up to `limit` of this tenant's credentials still on an older
 * key to `to`, without decrypting the secrets. Returns how many moved; call until it returns 0.
 */
export async function rewrapCredentials(
  trx: ScopedTransaction,
  tenantId: TenantId,
  to: VaultPublicKey,
  deps: Deps & { readonly keys: VaultPrivateKeys; readonly limit: number },
): Promise<Result<number, AppError>> {
  const rows = await trx
    .selectFrom('vault.credentials')
    .select(['id', 'key_id', 'wrapped_key', 'iv', 'ciphertext', 'auth_tag'])
    .where('tenant_id', '=', tenantId)
    .where('key_id', '<>', to.keyId)
    .orderBy('id')
    .limit(deps.limit)
    .forUpdate()
    .execute();

  for (const row of rows) {
    const sealed: SealedSecret = {
      keyId: row.key_id,
      wrappedKey: row.wrapped_key,
      iv: row.iv,
      ciphertext: row.ciphertext,
      authTag: row.auth_tag,
    };
    const moved = rewrap(sealed, deps.keys, to);
    if (!moved.ok) return moved;
    await trx
      .updateTable('vault.credentials')
      .set({ key_id: moved.value.keyId, wrapped_key: moved.value.wrappedKey })
      .where('tenant_id', '=', tenantId)
      .where('id', '=', row.id)
      .execute();
    await audit(
      trx,
      {
        tenantId,
        occurredAt: deps.clock.now(),
        actor: { type: 'system', id: 'vault-rewrap' },
        action: 'vault.credential_rewrapped',
        target: { type: 'credential', id: row.id },
        metadata: { from_key: row.key_id, to_key: to.keyId },
      },
      deps.ids,
    );
  }
  return ok(rows.length);
}
