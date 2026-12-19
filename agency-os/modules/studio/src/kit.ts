import { createHash } from 'node:crypto';
import { createReadStream, readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/** One file of the house studio, as it lies in the repository. */
export interface KitFile {
  /** Relative, with forward slashes, e.g. `guide/START.md`. */
  readonly path: string;
  readonly byteSize: number;
  /** Lower-case hex. */
  readonly sha256: string;
  open(): AsyncIterable<Uint8Array>;
}

const KIT = fileURLToPath(new URL('../kit/', import.meta.url));

/**
 * The guide and the tools every brand's worker gets (ADR 0063). They are reviewed and shipped with
 * the code, so a worker never runs a tool that somebody merely uploaded.
 */
export function studioKit(root = KIT): readonly KitFile[] {
  return (
    readdirSync(root, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name))
      // `bin` holds tools built on the computer that uses them.
      .filter((file) => !relative(root, file).split(sep).includes('bin'))
      .sort()
      .map((file) => {
        const bytes = readFileSync(file);
        return {
          path: relative(root, file).split(sep).join('/'),
          byteSize: bytes.length,
          sha256: createHash('sha256').update(bytes).digest('hex'),
          open: () => createReadStream(file) as AsyncIterable<Uint8Array>,
        };
      })
  );
}
