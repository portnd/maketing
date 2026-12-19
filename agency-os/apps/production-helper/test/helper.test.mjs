import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { keychainToken, start, wait } from '../helper.mjs';
import { plist, parseTokens } from '../install.mjs';

const T = '01938f3e-0000-7000-8000-000000000001';
const J = '01938f3e-0000-7000-8000-0000000000a1';
const TOKEN = 'A'.repeat(43);

/** A stand-in API: answers the first poll with one order, the next ones with none. */
function api() {
  const calls = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      calls.push({ url: req.url, auth: req.headers.authorization, body: JSON.parse(body) });
      res.setHeader('content-type', 'application/json');
      if (req.headers.authorization !== `Helper ${TOKEN}`) return res.writeHead(401).end('{}');
      const jobs = calls.length === 1 ? [{ id: J, kind: 'make', brandId: T }] : [];
      setTimeout(() => res.end(JSON.stringify({ jobs })), calls.length === 1 ? 0 : 100);
    });
  });
  return new Promise((r) =>
    server.listen(0, '127.0.0.1', () =>
      r({ server, calls, url: `http://127.0.0.1:${server.address().port}` }),
    ),
  );
}

test('starts Claude in its own folder the moment an order waits, and clears the folder after', async () => {
  const { server, calls, url } = await api();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'helper-'));
  // a stand-in for Claude Code: notes where it ran and what it was told, then ends
  const fake = path.join(tmp, 'claude');
  fs.writeFileSync(
    fake,
    `#!/bin/sh\necho "$PWD" > "${tmp}/ran"\necho "$@" > "${tmp}/args"\nenv > "${tmp}/env"\n`,
  );
  fs.chmodSync(fake, 0o755);
  const stop = new AbortController();
  const config = {
    apiUrl: url,
    tenants: [{ tenantId: T, name: 'Agency' }],
    mcpConfig: '/x/mcp.json',
    maxJobs: 2,
    jobsDir: path.join(tmp, 'jobs'),
    logDir: path.join(tmp, 'logs'),
  };
  const { running, done } = start(config, {
    token: () => TOKEN,
    claude: fake,
    free: () => 50,
    signal: stop.signal,
  });
  for (let i = 0; i < 50 && !fs.existsSync(path.join(tmp, 'ran')); i++)
    await new Promise((r) => setTimeout(r, 50));
  for (let i = 0; i < 50 && running.size > 0; i++) await new Promise((r) => setTimeout(r, 50));
  stop.abort();
  await done;
  server.close();
  assert.equal(
    fs.readFileSync(path.join(tmp, 'ran'), 'utf8').trim(),
    fs.realpathSync(path.join(tmp, 'jobs')) + `/${J}`,
  );
  assert.match(
    fs.readFileSync(path.join(tmp, 'args'), 'utf8'),
    /kinds \["make"\].*--strict-mcp-config/s,
  );
  assert.doesNotMatch(fs.readFileSync(path.join(tmp, 'env'), 'utf8'), new RegExp(TOKEN));
  assert.ok(!fs.existsSync(path.join(tmp, 'jobs', J)), 'the folder is removed when Claude ends');
  assert.equal(calls[0].auth, `Helper ${TOKEN}`);
  assert.deepEqual(calls[0].body, { running: 0, diskFreeGb: 50 });
  assert.ok(fs.existsSync(path.join(tmp, 'logs', `${J}.log`)));
  fs.rmSync(tmp, { recursive: true });
});

test('starts nothing on a nearly full disk, and says how full it is', async () => {
  const { server, calls, url } = await api();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'helper-'));
  const stop = new AbortController();
  let started = 0;
  const { done } = start(
    {
      apiUrl: url,
      tenants: [{ tenantId: T, name: 'A' }],
      mcpConfig: '/x',
      maxJobs: 2,
      jobsDir: path.join(tmp, 'j'),
      logDir: path.join(tmp, 'l'),
    },
    {
      token: () => TOKEN,
      claude: '/bin/true',
      free: () => 9.04,
      signal: stop.signal,
      spawnImpl: () => (started++, null),
    },
  );
  while (calls.length < 1) await new Promise((r) => setTimeout(r, 20));
  stop.abort();
  await done;
  server.close();
  assert.equal(started, 0);
  assert.equal(calls[0].body.diskFreeGb, 9);
  fs.rmSync(tmp, { recursive: true });
});

test('a refused token is an error the loop can tell apart', async () => {
  const { server, url } = await api();
  await assert.rejects(
    wait(url, 'B'.repeat(43), { running: 0, diskFreeGb: 1 }),
    (e) => e.refused === true,
  );
  server.close();
});

test('reads the token from the Keychain and refuses anything that is not one', () => {
  assert.equal(
    keychainToken(T, () => `${TOKEN}\n`),
    TOKEN,
  );
  assert.throws(() => keychainToken(T, () => 'short'), /no helper token/);
});

test('installs as a login item that restarts, and takes tokens only as "tenant token" lines', () => {
  const p = plist({
    node: '/n/node',
    helper: '/h/helper.mjs',
    config: '/c/helper.json',
    logDir: '/l',
  });
  assert.match(p, /<key>RunAtLoad<\/key>\s*<true\/>/);
  assert.match(p, /<key>KeepAlive<\/key>\s*<true\/>/);
  assert.match(p, /<string>\/h\/helper.mjs<\/string>/);
  assert.deepEqual(parseTokens(`${T} ${TOKEN}\n`), [{ tenantId: T, token: TOKEN }]);
  assert.throws(() => parseTokens(`${T} short`), /each line/);
});
