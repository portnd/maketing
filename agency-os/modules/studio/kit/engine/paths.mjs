// The paths the engine builds from what a workshop's files and a command line say: a post id, a picture id, a song
// file, a file a folder listed. Each must stay inside the folder it is built under, so a name like "../x" in a post,
// the library or songs.json can never make a tool read, write or delete outside the workshop.
import path from 'path';

/** `parts` joined under `root`, as an absolute path; a path that would leave `root` is refused. */
export function sanitizedPath(root, ...parts) {
  for (const p of parts)
    if (typeof p !== 'string' || !p)
      throw new Error(`a path part must be a name: ${JSON.stringify(p)}`);
  // nosemgrep: javascript.lang.security.audit.path-traversal.path-join-resolve-traversal.path-join-resolve-traversal -- this is the containment check: the result is refused below unless it lies inside root
  const base = path.resolve(root);
  // nosemgrep: javascript.lang.security.audit.path-traversal.path-join-resolve-traversal.path-join-resolve-traversal -- this is the containment check: the result is refused below unless it lies inside root
  const full = path.resolve(base, ...parts);
  if (full !== base && !full.startsWith(base + path.sep))
    throw new Error(`${parts.join('/')} is not inside ${base}`);
  return full;
}
