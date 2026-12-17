/** Characters a file name may not hold on some system, and control characters. */
const UNSAFE = /[\p{Cc}\p{Cf}/\\:*?"<>|]+/gu;
const MAX_NAME_CHARS = 120;

/**
 * A `Content-Disposition` that saves the body under `name` (RFC 6266): the real name in UTF-8 for
 * every current browser and an ASCII one for the rest. A Thai title never reaches the header raw.
 */
export function attachment(name: string): string {
  const dot = name.lastIndexOf('.');
  const extension = dot > 0 ? name.slice(dot).replace(UNSAFE, '') : '';
  const words = (dot > 0 ? name.slice(0, dot) : name).replace(UNSAFE, ' ').split(/\s+/);
  const stem = Array.from(words.join(' ').trim()).slice(0, MAX_NAME_CHARS).join('');
  const encoded = encodeURIComponent(`${stem === '' ? 'content' : stem}${extension}`).replace(
    /['()]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="content${extension}"; filename*=UTF-8''${encoded}`;
}
