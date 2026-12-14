import { splitGiftDescription } from './gift-links.js';
import { lookupProduct } from './product-catalog.js';

const stores = new Map([
  ['hm.com', 'H&M'], ['co.hm.com', 'H&M'], ['amazon.com', 'Amazon'],
  ['amzn.to', 'Amazon'], ['a.co', 'Amazon'], ['mercadolibre.com.co', 'Mercado Libre'], ['meli.la', 'Mercado Libre'],
  ['articulo.mercadolibre.com.co', 'Mercado Libre'], ['falabella.com.co', 'Falabella'],
  ['aliexpress.com', 'AliExpress'], ['es.aliexpress.com', 'AliExpress']
]);

function pageLabel(path) {
  for (const part of path.split('/').reverse()) {
    let slug;
    try { slug = decodeURIComponent(part); } catch { continue; }
    const words = slug.replace(/^(?:mco|mla)-?\d+-/i, '').replace(/-\d{7,}(?=\.|$)/, '').replace(/\.(?:html?|aspx?|php)$/i, '').replace(/[-_+]+/g, ' ').trim();
    if (words.length > 120 || !/^[\p{L}\p{N} .()]+$/u.test(words) || !/\p{L}{2,} \p{L}/u.test(words)) continue;
    return words[0].toUpperCase() + words.slice(1);
  }
  return 'Enlace compartido';
}

export function linkedGift(wish) {
  if (!wish || wish.photos?.length) return;
  const parts = splitGiftDescription(wish.text?.trim() || '');
  const links = parts.filter(part => part.href);
  if (!links.length) return;
  // Prefer a known product among multiple links. All remain clickable in the original note.
  let first;
  for (const { href } of links) {
    const url = new URL(href);
    const host = url.hostname.replace(/^www\./, '');
    const store = stores.get(host) || host;
    const product = lookupProduct(url);
    if (product) return { href, host, store, product };
    if (!first) {
      const ref = host === 'co.hm.com' && url.pathname.match(/^\/(\d{10}(?:-\d+)?)\/p\/?$/)?.[1];
      const title = ref ? 'Artículo ' + ref : pageLabel(url.pathname);
      first = { href, host, store, product: { title } };
    }
  }
  return first;
}

export function productCard({ href, host, product }) {
  const link = document.createElement('a');
  link.className = 'product-link';
  link.href = href;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  function field(tag, value) {
    if (!value) return;
    const el = document.createElement(tag);
    el.textContent = value;
    link.append(el);
  }
  field('small', host);
  field('strong', product.title);
  field('span', product.rating);
  field('b', product.price);
  field('em', product.price && (product.rating ? 'Precio y valoración de referencia' : 'Precio de referencia'));
  field('i', product.photo ? 'Ver en la tienda' : 'Abrir enlace');
  return link;
}
