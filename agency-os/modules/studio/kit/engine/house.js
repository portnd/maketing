// The house worlds: drawn by the engine itself from a post's `cut`, in the brand's own look, so every worker's piece
// in a world comes out the same way. A post names one in `world`; any other name is a world of the workshop's own
// (worlds/<name>.js). world id -> file in engine/. Read by stage.html in the browser and by house.mjs in node.
globalThis.HOUSE_WORLDS = {
  cut: 'scenes.js',
  doodle: 'doodle.js',
  cover: 'cover.js',
  swatch: 'swatch.js',
  pinboard: 'pinboard.js',
  grid: 'grid.js',
  type: 'type.js',
  chat: 'chat.js',
  filmstrip: 'filmstrip.js',
};
