import { test } from 'node:test';
import assert from 'node:assert/strict';
import { repeatOf } from '../repeat.mjs';

const posts = [
  { id: '03-eight-am', facts: ['open-8', 'place'] },
  { id: '04-give-nails', facts: ['gift-1000', 'place'] },
  { id: 'x-new', facts: ['gift-1000', 'service-lash'] },
];

test('facts said by earlier pieces taken together are a repeat, whatever the occasion', () => {
  assert.deepEqual(repeatOf(['gift-1000', 'open-8', 'place'], posts.slice(0, 2)).fresh, []);
});

test('one fact nobody said makes the offer new', () => {
  assert.deepEqual(repeatOf(['gift-1000', 'service-lash'], posts.slice(0, 2)).fresh, [
    'service-lash',
  ]);
});

test('a fix leaves itself out', () => {
  assert.deepEqual(repeatOf(['service-lash'], posts, 'x-new').fresh, ['service-lash']);
  assert.deepEqual(repeatOf(['service-lash'], posts).fresh, []);
});
