import { describe, expect, it } from 'vitest';
import {
  createLocalHashEmbeddingGateway,
  hashEmbedding,
  hashFeatures,
} from './local-hash-embedding-gateway.js';

const cosine = (a: readonly number[], b: readonly number[]) =>
  a.reduce((sum, value, index) => sum + value * (b[index] ?? 0), 0);

describe('hashFeatures', () => {
  it('uses Latin words and character trigrams without spaces or punctuation', () => {
    expect(hashFeatures('Sound, bath!')).toEqual([
      'w:sound',
      'w:bath',
      'g:sou',
      'g:oun',
      'g:und',
      'g:ndb',
      'g:dba',
      'g:bat',
      'g:ath',
    ]);
  });

  it('builds trigrams for Thai, which has no spaces between words', () => {
    expect(hashFeatures('ราคา')).toEqual(['g:ราค', 'g:าคา']);
  });

  it('keeps a text shorter than a trigram as a single feature', () => {
    expect(hashFeatures('ab')).toEqual(['w:ab', 'g:ab']);
  });

  it('has no features for punctuation only', () => {
    expect(hashFeatures('?!')).toEqual([]);
  });
});

describe('hashEmbedding', () => {
  it('is deterministic, 1024-dimensional and unit length', () => {
    const vector = hashEmbedding('เสียงบำบัดสำหรับองค์กร');
    expect(vector).toHaveLength(1024);
    expect(hashEmbedding('เสียงบำบัดสำหรับองค์กร')).toEqual(vector);
    expect(cosine(vector, vector)).toBeCloseTo(1, 10);
  });

  it('scores texts that share words higher than unrelated texts', () => {
    const query = hashEmbedding('ราคา session ที่บ้าน');
    const related = hashEmbedding('Session ที่บ้าน ราคา 3,500 บาท');
    const unrelated = hashEmbedding('เวิร์กช็อปสำหรับทีมองค์กร');
    expect(cosine(query, related)).toBeGreaterThan(cosine(query, unrelated));
  });

  it('gives punctuation-only text a fixed unit vector', () => {
    const vector = hashEmbedding('?!');
    expect(vector[0]).toBe(1);
    expect(cosine(vector, vector)).toBe(1);
  });
});

describe('createLocalHashEmbeddingGateway', () => {
  it('embeds every text and estimates tokens at four characters each', async () => {
    const result = await createLocalHashEmbeddingGateway().embed({
      model: 'local-hash-v1',
      inputType: 'document',
      texts: ['abcd', 'abcde'],
    });
    expect(result.ok && result.value.vectors).toHaveLength(2);
    expect(result.ok && result.value.totalTokens).toBe(3);
  });
});
