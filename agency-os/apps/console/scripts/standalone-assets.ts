/**
 * Completes the standalone build (`output: 'standalone'`): Next.js leaves the client assets out
 * of `.next/standalone` because a CDN usually serves them; here the server itself does.
 */
import { cp, rm } from 'node:fs/promises';
import path from 'node:path';

const consoleRoot = path.join(import.meta.dirname, '..');
const target = path.join(consoleRoot, '.next/standalone/apps/console/.next/static');

await rm(target, { recursive: true, force: true });
await cp(path.join(consoleRoot, '.next/static'), target, { recursive: true });
console.log('Copied client assets into the standalone server.');
