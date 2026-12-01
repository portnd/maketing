export {
  associatedData,
  CREDENTIAL_PURPOSES,
  MAX_SECRET_BYTES,
  ROTATION_INTERVAL_DAYS,
  rotationDue,
  type CredentialBinding,
  type CredentialPurpose,
} from './domain/credential.js';
export {
  rewrapCredentials,
  revealCredential,
  revokeCredential,
  storeCredential,
  type Actor,
  type CredentialId,
  type CredentialRef,
  type RevealedCredential,
  type StoreCredentialInput,
} from './infrastructure/credential-vault.js';
export {
  open,
  rewrap,
  seal,
  type SealedSecret,
  type VaultPrivateKeys,
  type VaultPublicKey,
} from './infrastructure/envelope.js';
export {
  activePublicKey,
  generateVaultKey,
  MIN_MODULUS_BITS,
  parsePrivateKeys,
  parsePublicKeys,
  vaultPrivateKeysSchema,
  vaultPublicKeysSchema,
  type GeneratedVaultKey,
} from './infrastructure/keys.js';
