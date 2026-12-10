// Recognize ordinary web links without interpreting the description as HTML.
export function splitGiftDescription(description) {
  const parts = [];
  let cursor = 0;
  for (const match of description.matchAll(/(?:https?:\/\/|www\.)[^\s<>"'\x00-\x1f]+/gi)) {
    const start = match.index;
    if (start && /[\w:@/.-]/.test(description[start - 1])) continue;
    let label = match[0].replace(/[.,!?;:]+$/, '');
    for (const [open, close] of [['(', ')'], ['[', ']'], ['{', '}']]) {
      const count = (mark) => label.split(mark).length - 1;
      while (label.endsWith(close) && count(close) > count(open)) label = label.slice(0, -1);
    }
    label = label.replace(/[.,!?;:]+$/, '');
    let url;
    try { url = new URL(/^www\./i.test(label) ? 'https://' + label : label); } catch { continue; }
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) continue;
    if (start > cursor) parts.push({ text: description.slice(cursor, start) });
    parts.push({ text: label, href: url.href });
    cursor = start + label.length;
  }
  if (cursor < description.length) parts.push({ text: description.slice(cursor) });
  return parts;
}

export function renderGiftDescription(element, description) {
  const doc = element.ownerDocument;
  element.replaceChildren(...splitGiftDescription(description).map(({ text, href }) => {
    if (!href) return doc.createTextNode(text);
    const link = doc.createElement('a');
    link.href = href;
    link.textContent = text;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    return link;
  }));
}
