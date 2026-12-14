import { splitGiftDescription } from './gift-links.js';

// Public product references, never wishes or participant IDs. No external lookups.
const amazon = new Map([
  ['B0DMNDCNNJ', {
    title: 'JOREST · Juego de 59 destornilladores de precisión con puntas Torx',
    photo: '/products/jorest-59.png',
    rating: '★ 4,7 · 4,5 mil valoraciones',
    price: 'COP 45.331,20'
  }]
]);

function pageLabel(path) {
  for (const part of path.split('/').reverse()) {
    let slug;
    try { slug = decodeURIComponent(part); } catch { continue; }
    const words = slug.replace(/\.(?:html?|aspx?|php)$/i, '').replace(/[-_+]+/g, ' ').trim();
    if (words.length > 120 || !/^[\p{L}\p{N} .()]+$/u.test(words) || !/\p{L}{2,} \p{L}/u.test(words)) continue;
    return words[0].toUpperCase() + words.slice(1);
  }
  return 'Enlace compartido';
}

export function linkedGift(wish) {
  if (!wish || wish.photos?.length) return;
  const parts = splitGiftDescription(wish.text?.trim() || '');
  const links = parts.filter(part => part.href);
  if (links.length !== 1) return;
  const href = links[0].href;
  const url = new URL(href);
  const host = url.hostname.replace(/^www\./, '');
  const asin = host === 'amazon.com' && !url.port &&
    url.pathname.match(/^\/(?:[^/]+\/)?(?:dp|gp\/product|gp\/aw\/d)\/([A-Z0-9]{10})(?:\/|$)/i)?.[1];
  const product = (asin && amazon.get(asin.toUpperCase())) || { title: pageLabel(url.pathname) };
  const note = parts.filter(part => !part.href).map(part => part.text).join('').trim();
  return { href, host, product, note };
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
  field('em', product.price && 'Precio y valoración de referencia');
  field('i', product.photo ? 'Ver en la tienda' : 'Abrir enlace');
  return link;
}
