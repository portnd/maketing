// The house worlds for node: one list, read from house.js, which the stage reads in the browser too.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

/** world id -> file in engine/, as house.js lists them. */
export const readHouse = (text) => {
  const ctx = {};
  vm.runInNewContext(text, ctx);
  const h = ctx.HOUSE_WORLDS;
  if (!h || typeof h !== 'object') throw new Error('house.js lists no HOUSE_WORLDS');
  return Object.freeze({ ...h });
};

export const HOUSE_WORLDS = readHouse(readFileSync(new URL('./house.js', import.meta.url), 'utf8'));

/** Whether a post's world is drawn by the engine from the post's own cut. */
export const isHouse = (world, house = HOUSE_WORLDS) =>
  typeof world === 'string' && Object.hasOwn(house, world);

/**
 * What the house world `world` found when it was tried on the picture once (library `houseLook`): { fits, why } or
 * null. `houseLook` is kept per world (`houseLook.doodle`); a bare { fits, why } is the first world's, `cut`.
 */
export const houseLookOf = (picture, world) => {
  const h = picture?.houseLook;
  if (!h || typeof h !== 'object') return null;
  if ('fits' in h) return world === 'cut' ? h : (h[world] ?? null);
  return h[world] ?? null;
};
