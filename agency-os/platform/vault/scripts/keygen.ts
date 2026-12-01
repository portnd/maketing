/**
 * Generates a vault key pair (RSA-3072) and appends it to an env file, so key material never
 * passes through a terminal or a chat:
 *
 *   pnpm --filter @agency-os/vault keygen <key id> <env file>
 *
 * It adds the public key to VAULT_PUBLIC_KEYS and the private key to VAULT_PRIVATE_KEYS (creating
 * them if needed) and sets VAULT_ACTIVE_KEY_ID. The file is written with mode 600.
 */
import { chmod, readFile, writeFile } from 'node:fs/promises';
import { generateVaultKey } from '../src/index.js';

const [keyId, envFile] = process.argv.slice(2);
if (keyId === undefined || envFile === undefined) {
  console.error('usage: keygen <key id> <env file>');
  process.exit(64);
}

const key = generateVaultKey(keyId);
const current = await readFile(envFile, 'utf8').catch(() => '');
const lines = current.split('\n').filter((line) => line !== '');
const value = (name: string): string | undefined =>
  lines.find((line) => line.startsWith(`${name}=`))?.slice(name.length + 1);
const set = (name: string, next: string): void => {
  const index = lines.findIndex((line) => line.startsWith(`${name}=`));
  if (index === -1) lines.push(`${name}=${next}`);
  else lines[index] = `${name}=${next}`;
};
const append = (name: string, entry: string): void => {
  const existing = value(name);
  if (existing?.split(',').some((item) => item.startsWith(`${keyId}:`)) === true) {
    console.error(`${name} already has a key ${keyId}`);
    process.exit(65);
  }
  set(name, existing === undefined || existing === '' ? entry : `${existing},${entry}`);
};

append('VAULT_PUBLIC_KEYS', `${keyId}:${key.publicKey}`);
append('VAULT_PRIVATE_KEYS', `${keyId}:${key.privateKey}`);
set('VAULT_ACTIVE_KEY_ID', keyId);
await writeFile(envFile, `${lines.join('\n')}\n`, { mode: 0o600 });
await chmod(envFile, 0o600);
console.log(`added vault key ${keyId} to ${envFile} and made it active`);
