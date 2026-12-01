import { ok } from '@agency-os/kernel';
import type { EmbeddingGateway } from '../application/ports.js';
import { EMBEDDING_MODELS } from '../domain/embeddings.js';

const DIMENSIONS = EMBEDDING_MODELS['local-hash-v1'].dimensions;

/** FNV-1a, 32-bit: fast, deterministic and well spread for feature hashing. */
function fnv1a(text: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * Features: whole words (Latin, digits) plus character trigrams of the text without spaces.
 * Trigrams make Thai, which has no spaces between words, match on shared word pieces.
 */
export function hashFeatures(text: string): string[] {
  const normalised = text.normalize('NFC').toLowerCase();
  const words = normalised.match(/[a-z0-9]+/g) ?? [];
  const compact = normalised.replace(/[\s\p{P}]+/gu, '');
  const trigrams: string[] = [];
  for (let index = 0; index + 3 <= compact.length; index += 1) {
    trigrams.push(compact.slice(index, index + 3));
  }
  if (trigrams.length === 0 && compact.length > 0) trigrams.push(compact);
  return [...words.map((word) => `w:${word}`), ...trigrams.map((gram) => `g:${gram}`)];
}

/** A unit-length 1024-d vector from signed feature hashing (the "hashing trick"). */
export function hashEmbedding(text: string): number[] {
  const vector = Array.from<number>({ length: DIMENSIONS }).fill(0);
  for (const feature of hashFeatures(text)) {
    const hash = fnv1a(feature);
    const index = hash % DIMENSIONS;
    vector[index] = (vector[index] ?? 0) + ((hash & 0x8000_0000) === 0 ? 1 : -1);
  }
  const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
  // Text with no features at all (only punctuation) gets a fixed unit vector.
  return norm === 0 ? vector.map((_, index) => (index === 0 ? 1 : 0)) : vector.map((v) => v / norm);
}

/**
 * Offline embedding gateway for local development and demos (model `local-hash-v1`). It needs
 * no key and costs nothing; retrieval quality is far below a real model. Never wired in
 * production: the worker uses Voyage or fails closed with CONFIG_INVALID.
 */
export function createLocalHashEmbeddingGateway(): EmbeddingGateway {
  return {
    embed: (request) =>
      Promise.resolve(
        ok({
          vectors: request.texts.map(hashEmbedding),
          totalTokens: request.texts.reduce((sum, text) => sum + Math.ceil(text.length / 4), 0),
        }),
      ),
  };
}
