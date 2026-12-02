import type { BrandDocumentId, DocumentTextPage } from '@agency-os/brand-brain';
import { describe, expect, it } from 'vitest';
import { toDocumentTextView } from './brand-brain.js';

const page = (overrides: Partial<DocumentTextPage> = {}): DocumentTextPage => ({
  documentId: '00000000-0000-7000-8000-0000000000c1' as BrandDocumentId,
  kind: 'faq',
  title: 'คำถามที่พบบ่อย',
  totalChunks: 3,
  chunks: [
    { ordinal: 0, content: 'ต้องเตรียมตัวอย่างไร' },
    { ordinal: 1, content: 'ใส่ชุดสบาย ๆ' },
  ],
  ...overrides,
});

describe('toDocumentTextView', () => {
  it('maps every field, including sourceUri and nextChunk when present', () => {
    expect(
      toDocumentTextView(page({ sourceUri: 'https://sonora.example/faq', nextChunk: 2 })),
    ).toEqual({
      documentId: '00000000-0000-7000-8000-0000000000c1',
      kind: 'faq',
      title: 'คำถามที่พบบ่อย',
      sourceUri: 'https://sonora.example/faq',
      totalChunks: 3,
      chunks: [
        { ordinal: 0, content: 'ต้องเตรียมตัวอย่างไร' },
        { ordinal: 1, content: 'ใส่ชุดสบาย ๆ' },
      ],
      nextChunk: 2,
    });
  });

  it('omits sourceUri and nextChunk when absent, rather than sending undefined', () => {
    const view = toDocumentTextView(page({ chunks: [] }));
    expect(view).not.toHaveProperty('sourceUri');
    expect(view).not.toHaveProperty('nextChunk');
    expect(view.chunks).toEqual([]);
  });
});
