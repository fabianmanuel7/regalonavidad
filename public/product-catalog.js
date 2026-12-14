// Public product references, never wishes or participant IDs. No external lookups.
const amazon = new Map([
  ['B0DMNDCNNJ', {
    title: 'JOREST · Juego de 59 destornilladores de precisión con puntas Torx',
    photo: '/products/jorest-59.png',
    rating: '★ 4,7 · 4,5 mil valoraciones',
    price: 'COP 45.331,20'
  }]
]);

const hmColombia = new Map([
  ['1322575002', {
    title: 'Pack de 5 medias',
    photo: '/products/hm-1322575002.jpg',
    price: 'COP 39.900'
  }]
]);

const mercadoLibre = new Map([
  ['MCO59383338', { title: 'Abrazos blanditos · Coco Wyo, vol. 1', photo: '/products/mco59383338.webp', price: 'COP 29.900' }],
  ['MCO2109197871', { title: 'Fideos ramen Arih BTS de trufa y bulgogi · 130 g', photo: '/products/mco2109197871.webp', price: 'COP 19.949' }]
]);
// Fingerprints of known public short links; the original link remains in each note.
const mercadoShort = new Map([
  ['caf1233627aea15b', 'MCO59383338'],
  ['a73f385706e5acc8', 'MCO2109197871']
]);
function shortKey(s) {
  return [...s].reduce((h,c) => BigInt.asUintN(64,(h ^ BigInt(c.charCodeAt(0))) * 1099511628211n), 14695981039346656037n).toString(16);
}

export function lookupProduct(url) {
  if (url.port) return;
  const host = url.hostname.replace(/^www\./, '');
  if (host === 'amazon.com') {
    const asin = url.pathname.match(/^\/(?:[^/]+\/)?(?:dp|gp\/product|gp\/aw\/d)\/([A-Z0-9]{10})(?:\/|$)/i)?.[1];
    if (asin) return amazon.get(asin.toUpperCase());
  }
  if (host === 'meli.la') {
    const slug = url.pathname.match(/^\/([A-Za-z0-9]{3,25})\/?$/)?.[1];
    if (slug) return mercadoLibre.get(mercadoShort.get(shortKey(slug)));
  }
  if (host === 'mercadolibre.com.co') {
    const code = url.pathname.match(/\/p\/(MCO\d+)\/?$/i)?.[1];
    if (code) return mercadoLibre.get(code.toUpperCase());
  }
  if (host === 'co.hm.com') {
    const ref = url.pathname.match(/^\/(\d{10})(?:-\d+)?\/p\/?$/)?.[1];
    if (ref) return hmColombia.get(ref);
  }
}
