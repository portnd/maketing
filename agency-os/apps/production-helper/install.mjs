#!/usr/bin/env node
// node install.mjs <helper.json>      keeps the settings, makes macOS start the helper at login
//   tokens come in on stdin, one "tenantId token" per line, and go straight to the Keychain
// node install.mjs --remove           stops the helper and takes it out of the login items
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { home, KEYCHAIN_SERVICE, parseConfig, supportDir, TOKEN } from './lib.mjs';

export const LABEL = 'th.co.how.agency-os.helper';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const xml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The launchd job: started at login, started again when it stops, output to its log. */
export function plist({ node, helper, config, logDir }) {
  const args = [node, helper, config].map((a) => `    <string>${xml(a)}</string>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
${args}
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>ThrottleInterval</key>
  <integer>30</integer>
  <key>ProcessType</key>
  <string>Background</string>
  <key>StandardOutPath</key>
  <string>${xml(path.join(logDir, 'helper.log'))}</string>
  <key>StandardErrorPath</key>
  <string>${xml(path.join(logDir, 'helper.log'))}</string>
</dict>
</plist>
`;
}

/** "tenantId token" lines, checked; a token never reaches the screen. */
export function parseTokens(text) {
  return text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const [tenantId, token] = l.split(/\s+/);
      if (!/^[0-9a-f-]{36}$/.test(tenantId ?? '') || !TOKEN.test(token ?? ''))
        throw new Error('each line must be "<tenantId> <token>"');
      return { tenantId, token };
    });
}

const plistPath = () => path.join(home(), 'Library', 'LaunchAgents', `${LABEL}.plist`);
const uid = () => String(process.getuid());

function remove() {
  try {
    execFileSync('launchctl', ['bootout', `gui/${uid()}/${LABEL}`], { stdio: 'ignore' });
  } catch {}
  fs.rmSync(plistPath(), { force: true });
  console.log('helper stopped and removed from login items');
}

function install(source) {
  const config = parseConfig(fs.readFileSync(source, 'utf8'));
  const dir = supportDir();
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const kept = path.join(dir, 'helper.json');
  if (path.resolve(source) !== kept) fs.copyFileSync(source, kept);
  fs.chmodSync(kept, 0o600);
  const input = fs.readFileSync(0, 'utf8');
  for (const { tenantId, token } of parseTokens(input))
    execFileSync(
      'security',
      ['add-generic-password', '-U', '-s', KEYCHAIN_SERVICE, '-a', tenantId, '-w', token],
      { stdio: 'ignore' },
    );
  fs.mkdirSync(config.logDir, { recursive: true });
  fs.mkdirSync(path.dirname(plistPath()), { recursive: true });
  fs.writeFileSync(
    plistPath(),
    plist({
      node: process.execPath,
      helper: path.join(HERE, 'helper.mjs'),
      config: kept,
      logDir: config.logDir,
    }),
  );
  try {
    execFileSync('launchctl', ['bootout', `gui/${uid()}/${LABEL}`], { stdio: 'ignore' });
  } catch {}
  execFileSync('launchctl', ['bootstrap', `gui/${uid()}`, plistPath()]);
  console.log(
    `helper installed; it starts at login. Log: ${path.join(config.logDir, 'helper.log')}`,
  );
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === '--remove') remove();
  else if (process.argv[2]) install(process.argv[2]);
  else console.log('node install.mjs <helper.json> < tokens   |   node install.mjs --remove');
}
