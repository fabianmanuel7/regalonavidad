import test from 'node:test';
import assert from 'node:assert/strict';
import { splitGiftDescription } from '../public/gift-links.js';

test('gift links are clickable without swallowing the surrounding description', () => {
  const value = 'Quiero este (https://example.com/regalo_(rojo)).\nO www.example.org/taza.';
  const parts = splitGiftDescription(value);
  assert.equal(parts.map(({ text }) => text).join(''), value);
  assert.deepEqual(parts.filter(({ href }) => href).map(({ href }) => href), [
    'https://example.com/regalo_(rojo)', 'https://www.example.org/taza',
  ]);
});

test('markup, credentials, and non-web protocols stay plain text', () => {
  for (const value of ['<img src=x onerror=alert(1)>', 'javascript:alert(1)', 'ftp://www.example.org',
    'https://shop.example@evil.example/product', 'me@www.example.org']) {
    assert.deepEqual(splitGiftDescription(value), [{ text: value }]);
  }
});
