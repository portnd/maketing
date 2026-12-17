// An example to learn from, never to use: message "we open early", thing "a circle that is a clock, then the sun".
// A world says what it needs, then draws itself at any beat. Copy the shape, not the idea.
W.example = (() => {
  const U = '800 1px Unbounded',
    TH = "700 1px 'Kodchasan'",
    INK = '#0d1b3e'; // faces belong to the thing: round letters, round sun
  const R = 430,
    cx = 540; // one circle that never moves is the whole film
  const clock = (b, cy) => {
    const minutes = lerp(300, 480, inOut(b / 3.6)); // the hands run from five to eight, then rest while people read
    const hand = (deg, long, thick, colour) =>
      `<line x1="${cx}" y1="${cy}" x2="${cx + long * Math.sin((deg * Math.PI) / 180)}" y2="${cy - long * Math.cos((deg * Math.PI) / 180)}" stroke="${colour}" stroke-width="${thick}" stroke-linecap="round"/>`;
    const marks = Array.from({ length: 12 }, (_, i) => {
      const a = (i * Math.PI) / 6,
        from = i % 3 ? 372 : 350;
      return `<line x1="${cx + from * Math.sin(a)}" y1="${cy - from * Math.cos(a)}" x2="${cx + 396 * Math.sin(a)}" y2="${cy - 396 * Math.cos(a)}" stroke="${INK}" stroke-width="${i % 3 ? 8 : 18}" stroke-linecap="round"/>`;
    }).join('');
    return (
      box(cx - R, cy - R, 2 * R, 2 * R, 'border-radius:50%;background:#f7f3ee') +
      svg(marks + hand(minutes / 2, 205, 30, INK) + hand(minutes * 6, 300, 16, '#ec695c'))
    );
  };
  return {
    google: ['Unbounded:wght@700..900', 'Kodchasan:wght@700'],
    faces: [
      ['800 100px Unbounded', 'Ag8'],
      ['700 100px Kodchasan', 'กั้'],
    ],
    pictures: [], // ids in pictures/library.json; a real film shows the product within 3 seconds
    scenes: [
      [6, 0, 4, { rate: 0.6 }],
      [8, 4, 8],
      [10, 8, 14],
    ], // [beats of the song, from, to, options]
    keys: [3, 7, 12.5],
    feed: [3, 7],
    draw(b, f) {
      const cy = F.y0 + 640; // lay out from F.y0: the same drawing serves the feed and the story
      const head = (t) =>
        text(t, 540, F.y0 + 20, Math.min(170, fit(t, U, 968, -0.05)), U, '#f7f3ee', {
          align: 'c',
          ls: -0.05,
          role: 'headline',
        });
      const line = (t, at) =>
        say(t, '#f7f3ee', { font: TH, size: 58, in: go(b, at) }) + shop('#f7f3ee'); // the Thai line and the brand's name
      if (b < 4)
        return fill('#3c81e4') + head('TOO EARLY?') + clock(b, cy) + line('ร้านเปิดหรือยัง', 0.2);
      if (b < 8)
        return (
          fill('#3c81e4') +
          head('GOOD MORNING') +
          box(
            cx - R,
            cy - R,
            2 * R,
            2 * R,
            `border-radius:50%;background:#fbe571;transform:scale(${lerp(0.6, 1, back((b - 4) / 0.7))})`,
          ) +
          line('เปิดแล้ว', 4.1)
        );
      return sign(b - 8, { bg: '#89ddfa', ink: INK, accent: '#c4331f', dot: '#fbe571' }); // every film closes on the same sign
    },
  };
})();
