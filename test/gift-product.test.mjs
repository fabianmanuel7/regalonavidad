import test from 'node:test';
import assert from 'node:assert/strict';
import { linkedGift } from '../public/gift-product.js';

test('exact product reference keeps the original URL, separates the personal note', () => {
  for (const path of ['dp', 'JOREST-herramientas/dp', 'gp/product', 'gp/aw/d']) {
    const href = 'https://www.amazon.com/' + path + '/B0DMNDCNNJ/ref=abc?tag=example';
    const wish = Object.freeze({photos: [], text: href + '\nEn color naranja.'});
    const link = linkedGift(wish);
    assert.equal(link.href, href);
    assert.equal(link.note, 'En color naranja.');
    assert.equal(link.product.photo, '/products/jorest-59.png');
  }
});

test('other links never borrow product data or expose tracking parameters in the title', () => {
  for (const href of ['https://amazon.com/dp/B0DMNDCNNJA', 'https://amazon.com.example/dp/B0DMNDCNNJ',
    'https://example.com/x?u=amazon.com/dp/B0DMNDCNNJ', 'https://example.org/%E2%9']) {
    const { product, note } = linkedGift({ text: href });
    assert.equal(product.photo, undefined);
    assert.equal(product.price, undefined);
    assert.equal(note, '');
    assert.equal(product.title, 'Enlace compartido');
  }
  assert.equal(linkedGift({text: 'www.example.org/kit-de-precisi%C3%B3n?x=123'}).product.title, 'Kit de precisión');
});

test('photos, multiple links, plain notes, audio-only, and unsupported URLs keep their original view', () => {
  for (const wish of [{ photos:['local'], text:'www.example.com' }, { text:'www.example.com www.example.org' },
    { text:'Un regalo' }, {audio:'audio'}, { text:'javascript:alert(1)' }, undefined]) {
    assert.equal(linkedGift(wish), undefined);
  }
});
