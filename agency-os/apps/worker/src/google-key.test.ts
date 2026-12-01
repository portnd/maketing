import { Secret } from '@agency-os/config';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { loadGoogleServiceAccountKey, type ReadTextFile } from './google-key.js';

const PRIVATE_KEY = '-----BEGIN PRIVATE KEY-----\nMIIfixture\n-----END PRIVATE KEY-----\n';
const KEY_FILE = JSON.stringify({
  type: 'service_account',
  client_email: 'sync@agency-os.iam.gserviceaccount.com',
  private_key_id: 'abc123',
  private_key: PRIVATE_KEY,
});

const unreachable: ReadTextFile = () => {
  throw new Error('the loader must not touch the disk here');
};
const reading =
  (contents: string): ReadTextFile =>
  () =>
    contents;
const failing =
  (code: unknown): ReadTextFile =>
  () => {
    throw Object.assign(new Error('fs said no'), { code });
  };

describe('loadGoogleServiceAccountKey', () => {
  it('returns nothing when no key is configured', () => {
    expect(loadGoogleServiceAccountKey({}, unreachable)).toEqual({ ok: true, value: undefined });
  });

  it('parses a key given in the environment without reading a file', () => {
    const loaded = loadGoogleServiceAccountKey(
      { GOOGLE_SERVICE_ACCOUNT_KEY: new Secret(KEY_FILE) },
      unreachable,
    );
    expect(loaded.ok && loaded.value?.clientEmail).toBe('sync@agency-os.iam.gserviceaccount.com');
  });

  it('reads and parses the key file at the configured path', () => {
    const paths: string[] = [];
    const loaded = loadGoogleServiceAccountKey(
      { GOOGLE_SERVICE_ACCOUNT_KEY_FILE: '/run/secrets/google-service-account' },
      (path) => {
        paths.push(path);
        return KEY_FILE;
      },
    );
    expect(paths).toEqual(['/run/secrets/google-service-account']);
    expect(loaded.ok && loaded.value).toMatchObject({
      clientEmail: 'sync@agency-os.iam.gserviceaccount.com',
      privateKeyId: 'abc123',
    });
    expect(loaded.ok && String(loaded.value?.privateKey)).toBe('[REDACTED]');
  });

  it.each([
    ['ENOENT', 'ENOENT'],
    ['EACCES', 'EACCES'],
    [undefined, 'unknown'],
    [42, 'unknown'],
  ])('reports an unreadable file (%s) by path and reason', (code, reason) => {
    const loaded = loadGoogleServiceAccountKey(
      { GOOGLE_SERVICE_ACCOUNT_KEY_FILE: '/run/secrets/missing' },
      failing(code),
    );
    expect(loaded.ok).toBe(false);
    expect(!loaded.ok && loaded.error.code).toBe('CONFIG_INVALID');
    expect(!loaded.ok && loaded.error.details).toEqual({ path: '/run/secrets/missing', reason });
  });

  it('survives a reader that throws something other than an Error', () => {
    const loaded = loadGoogleServiceAccountKey({ GOOGLE_SERVICE_ACCOUNT_KEY_FILE: '/k' }, () => {
      // eslint-disable-next-line @typescript-eslint/only-throw-error -- the case under test
      throw null;
    });
    expect(!loaded.ok && loaded.error.details).toEqual({ path: '/k', reason: 'unknown' });
  });

  it.each([
    ['not JSON', 'not json'],
    ['another credential type', '{"type":"authorized_user","refresh_token":"1//secret"}'],
  ])('rejects a file holding %s, naming the path but never the contents', (_case, contents) => {
    const loaded = loadGoogleServiceAccountKey(
      { GOOGLE_SERVICE_ACCOUNT_KEY_FILE: '/run/secrets/google-service-account' },
      reading(contents),
    );
    expect(!loaded.ok && loaded.error.code).toBe('CONFIG_INVALID');
    expect(!loaded.ok && loaded.error.details?.['path']).toBe(
      '/run/secrets/google-service-account',
    );
    const serialised = JSON.stringify(
      loaded.ok ? null : [loaded.error.message, loaded.error.details],
    );
    expect(serialised).not.toContain('1//secret');
    expect(serialised).not.toContain('not json');
  });

  describe('against a real file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'agency-os-google-key-'));
    afterAll(() => {
      rmSync(dir, { recursive: true, force: true });
    });

    it('loads a key file from disk', () => {
      const path = join(dir, 'key.json');
      writeFileSync(path, KEY_FILE, { mode: 0o400 });
      const loaded = loadGoogleServiceAccountKey({ GOOGLE_SERVICE_ACCOUNT_KEY_FILE: path }, (p) =>
        readFileSync(p, 'utf8'),
      );
      expect(loaded.ok && loaded.value?.clientEmail).toBe('sync@agency-os.iam.gserviceaccount.com');
    });

    it('reports a missing file as ENOENT', () => {
      const loaded = loadGoogleServiceAccountKey(
        { GOOGLE_SERVICE_ACCOUNT_KEY_FILE: join(dir, 'absent.json') },
        (p) => readFileSync(p, 'utf8'),
      );
      expect(!loaded.ok && loaded.error.details?.['reason']).toBe('ENOENT');
    });
  });
});
