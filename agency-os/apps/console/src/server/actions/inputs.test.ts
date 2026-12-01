import { describe, expect, it } from 'vitest';
import { field, invalidForm } from './form-state';
import { parseBrandForm, parseDocumentForm } from './inputs';

describe('form inputs', () => {
  it('reads absent and file fields as empty text', () => {
    const data = new FormData();
    data.set('file', new Blob(['x']));
    expect(field(data, 'missing')).toBe('');
    expect(field(data, 'file')).toBe('');
  });

  it('enforces the API limits on lengths', () => {
    const name = new FormData();
    name.set('name', 'x'.repeat(201));
    expect(parseBrandForm(name).success).toBe(false);

    const document = new FormData();
    document.set('kind', 'note');
    document.set('title', 't'.repeat(301));
    document.set('text', 'x');
    const result = parseDocumentForm(document);
    expect(result.error && invalidForm(result.error)).toMatchObject({
      fieldErrors: { title: 'ชื่อเอกสารยาวได้ไม่เกิน 300 ตัวอักษร' },
    });
  });

  it('keeps only the first message per field', () => {
    const document = new FormData();
    const result = parseDocumentForm(document);
    const state = result.error && invalidForm(result.error);
    const fieldErrors = state?.status === 'error' ? state.fieldErrors : undefined;
    expect(Object.keys(fieldErrors ?? {}).sort()).toEqual(['kind', 'text', 'title']);
  });
});
