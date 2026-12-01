import type { SearchHit } from '../src/application/ports.js';
import type { BrandDocumentId, BrandId, ChunkId } from '../src/domain/document.js';
import { CORPUS, CORPUS_KEYS, type CorpusKey } from './answer-corpus.js';

/** Fixed synthetic ids: the eval has no database, only the answerer and the model. */
export const EVAL_BRAND = '00000000-0000-7000-8000-00000000b0a1' as BrandId;

const idFor = (key: CorpusKey, kind: 'c' | 'd') =>
  `00000000-0000-7000-8000-${kind === 'c' ? 'c' : 'd'}${String(CORPUS_KEYS.indexOf(key)).padStart(11, '0')}`;

/** The search hits retrieval would return for these corpus documents, closest first. */
export function hitsFor(sources: readonly CorpusKey[]): SearchHit[] {
  return sources.map((key, index) => ({
    chunkId: idFor(key, 'c') as ChunkId,
    documentId: idFor(key, 'd') as BrandDocumentId,
    documentTitle: CORPUS[key].title,
    documentKind: CORPUS[key].kind,
    content: CORPUS[key].content,
    score: 0.9 - index * 0.05,
  }));
}

/** Maps the answer's citations back to corpus keys for grading. */
export function citedKeys(citations: readonly SearchHit[]): CorpusKey[] {
  return citations.flatMap((hit) => {
    const key = CORPUS_KEYS.find((candidate) => idFor(candidate, 'c') === hit.chunkId);
    return key === undefined ? [] : [key];
  });
}
