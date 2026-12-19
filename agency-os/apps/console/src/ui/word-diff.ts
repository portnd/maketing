/**
 * What changed between two versions of a caption, word by word. Thai has no spaces between words,
 * so words come from the platform's word breaker (`Intl.Segmenter`), not from spaces.
 */

export interface DiffPart {
  readonly kind: 'same' | 'added' | 'removed';
  readonly text: string;
}

/** Past this many token pairs the caption counts as rewritten: no word-by-word comparison. */
const MOST_PAIRS = 2_000_000;

const SEGMENTER = new Intl.Segmenter('th', { granularity: 'word' });

/** Words, spaces and marks, in order; together they are the text again. */
export function tokens(text: string): string[] {
  return Array.from(SEGMENTER.segment(text), ({ segment }) => segment);
}

/** Neighbouring parts of one kind as one part. */
function merged(parts: readonly DiffPart[]): DiffPart[] {
  const out: DiffPart[] = [];
  for (const part of parts) {
    const last = out.at(-1);
    if (last?.kind === part.kind)
      out[out.length - 1] = { kind: part.kind, text: last.text + part.text };
    else if (part.text !== '') out.push(part);
  }
  return out;
}

/**
 * The second text as the first with words taken out and put in (a longest common subsequence of
 * words). Within a change, what was taken out comes before what was put in.
 */
export function wordDiff(before: string, after: string): DiffPart[] {
  const a = tokens(before);
  const b = tokens(after);
  if (a.length * b.length > MOST_PAIRS) {
    return merged([
      { kind: 'removed', text: before },
      { kind: 'added', text: after },
    ]);
  }
  // Lengths of the longest common run from each pair of positions to the end.
  const width = b.length + 1;
  const runs = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      runs[i * width + j] =
        a[i] === b[j]
          ? (runs[(i + 1) * width + j + 1] ?? 0) + 1
          : Math.max(runs[(i + 1) * width + j] ?? 0, runs[i * width + j + 1] ?? 0);
    }
  }
  const parts: DiffPart[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      parts.push({ kind: 'same', text: a[i] ?? '' });
      i += 1;
      j += 1;
    } else if (
      j >= b.length ||
      (i < a.length && (runs[(i + 1) * width + j] ?? 0) >= (runs[i * width + j + 1] ?? 0))
    ) {
      parts.push({ kind: 'removed', text: a[i] ?? '' });
      i += 1;
    } else {
      parts.push({ kind: 'added', text: b[j] ?? '' });
      j += 1;
    }
  }
  // Group each change: everything taken out, then everything put in, between unchanged words.
  const grouped: DiffPart[] = [];
  let out = '';
  let put = '';
  const flush = () => {
    grouped.push({ kind: 'removed', text: out }, { kind: 'added', text: put });
    out = '';
    put = '';
  };
  for (const part of parts) {
    if (part.kind === 'same') {
      flush();
      grouped.push(part);
    } else if (part.kind === 'removed') out += part.text;
    else put += part.text;
  }
  flush();
  return merged(grouped);
}

/** A changed piece of text as it reads in a note: one line, trimmed. */
const quoted = (text: string): string => `"${text.trim().replace(/\s*\n\s*/g, ' / ')}"`;

/**
 * The changes as lines a person reads: `แก้ "790" เป็น "750"`, `ลบ "…"`, `เพิ่ม "…"`. Changes of
 * spacing alone are left out.
 */
export function changeLines(before: string, after: string): string[] {
  const parts = wordDiff(before, after);
  const lines: string[] = [];
  for (let at = 0; at < parts.length; at += 1) {
    const part = parts[at];
    if (part === undefined || part.kind === 'same') continue;
    const next = parts[at + 1];
    const out = part.kind === 'removed' ? part.text : '';
    const put = part.kind === 'added' ? part.text : next?.kind === 'added' ? next.text : '';
    if (part.kind === 'removed' && next?.kind === 'added') at += 1;
    if (out.trim() === '' && put.trim() === '') continue;
    lines.push(
      out.trim() === ''
        ? `เพิ่ม ${quoted(put)}`
        : put.trim() === ''
          ? `ลบ ${quoted(out)}`
          : `แก้ ${quoted(out)} เป็น ${quoted(put)}`,
    );
  }
  return lines;
}
