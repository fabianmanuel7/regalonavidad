import test from 'node:test';
import assert from 'node:assert/strict';
import { linkedGift } from '../public/gift-product.js';

test('exact product reference keeps the original URL and does not modify the personal note', () => {
  for (const path of ['dp', 'JOREST-herramientas/dp', 'gp/product', 'gp/aw/d']) {
    const href = 'https://www.amazon.com/' + path + '/B0DMNDCNNJ/ref=abc?tag=example';
    const wish = Object.freeze({photos: [], text: href + '\nEn color naranja.'});
    const link = linkedGift(wish);
    assert.equal(link.href, href);
    assert.equal(wish.text, href + '\nEn color naranja.');
    assert.equal(link.product.photo, '/products/jorest-59.png');
  }
});

test('other links never borrow product data or expose tracking parameters in the title', () => {
  for (const href of ['https://amazon.com/dp/B0DMNDCNNJA', 'https://amazon.com.example/dp/B0DMNDCNNJ',
    'https://example.com/x?u=amazon.com/dp/B0DMNDCNNJ', 'https://example.org/%E2%9']) {
    const { product } = linkedGift({ text: href });
    assert.equal(product.photo, undefined);
    assert.equal(product.price, undefined);
    assert.equal(product.title, 'Enlace compartido');
  }
  assert.equal(linkedGift({text: 'www.example.org/kit-de-precisi%C3%B3n?x=123'}).product.title, 'Kit de precisión');
});

test('photos, plain notes, audio-only, and unsupported URLs keep their original view', () => {
  for (const wish of [{ photos:['local'], text:'www.example.com' },
    { text:'Un regalo' }, {audio:'audio'}, { text:'javascript:alert(1)' }, undefined]) {
    assert.equal(linkedGift(wish), undefined);
  }
});

test('H&M fallback displays the article and store, without inventing a price', () => {
  const href = 'https://co.hm.com/0000000000-2/p?sku=123';
  const link = linkedGift({text: 'En azul: ' + href});
  assert.equal(link.store, 'H&M');
  assert.equal(link.product.title, 'Artículo 0000000000-2');
  assert.equal(link.product.price, undefined);
  assert.equal(link.href, href);
  assert.equal(linkedGift({text:'https://co.hm.com.example/0000000000-2/p'}).store, 'co.hm.com.example');
});

test('multiple links prefer a known product, then the first valid link', () => {
  const product = 'https://amazon.com/dp/B0DMNDCNNJ';
  assert.equal(linkedGift({text: 'www.example.org y ' + product}).href, product);
  assert.equal(linkedGift({text: 'www.example.org y www.example.com'}).href, 'https://www.example.org/');
});

test('H&M Colombia product metadata matches the exact article and host only', () => {
  for (const path of ['1322575002-244548/p', '1322575002/p/?test=true']) {
    const href = 'https://co.hm.com/' + path;
    const {product} = linkedGift({text: href});
    assert.equal(product.title, 'Pack de 5 medias');
    assert.equal(product.price, 'COP 39.900');
    assert.equal(product.photo, '/products/hm-1322575002.jpg');
  }
  for (const href of ['https://co.hm.com.ejemplo.org/1322575002-244548/p', 'https://co.hm.com/1322575003-244548/p']) {
    assert.equal(linkedGift({text:href}).product.photo, undefined);
  }
});
