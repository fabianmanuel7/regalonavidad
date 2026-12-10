/** The caller owns drafts, media and persistence. This is a gift selector. */
export function mountGiftOptionsDeck(container, { onSelect, onAdd, onRemove } = {}) {
  const doc = container.ownerDocument;
  function el(tag, className, label) {
    const node = doc.createElement(tag);
    if (className) node.className = 'gift-deck-' + className;
    if (label !== undefined) node.textContent = label;
    if (tag === 'button') node.type = 'button';
    return node;
  }
  function setText(node, value) {
    if (node.textContent !== value) node.textContent = value;
  }

  const root = el('section', 'root');
  const heading = el('div', 'header');
  const count = el('span', 'count');
  count.setAttribute('aria-live', 'polite');
  heading.append(el('span', 'title', 'Opciones de regalo'), count);
  const tray = el('div', 'tray');
  const viewport = el('div', 'viewport');
  const rail = el('div', 'rail');
  rail.setAttribute('role', 'group');
  rail.setAttribute('aria-label', 'Elegir una opción de regalo');
  viewport.append(rail);
  const add = el('button', 'add');
  const plus = el('span', 'plus', '+');
  plus.setAttribute('aria-hidden', 'true');
  add.append(plus, el('span', 'add-label', 'Añadir opción'));
  add.addEventListener('click', () => onAdd?.());
  tray.append(viewport, add);
  const footer = el('div', 'footer');
  const remove = el('button', 'remove', 'Quitar esta opción');
  remove.addEventListener('click', () => activeId !== undefined && onRemove?.(activeId));
  footer.append(remove);
  root.append(heading, tray, footer);
  container.replaceChildren(root);

  const cards = new Map();
  const suits = ['♥', '♣', '♦', '♠'];
  let activeId;
  let lastActiveId;

  function makeCard(id) {
    const button = el('button', 'card');
    const face = el('span', 'face');
    face.setAttribute('aria-hidden', 'true');
    const rank = el('span', 'rank');
    const suit = el('span', 'suit');
    const badge = el('span', 'mark', '✓');
    const art = el('span', 'art');
    const img = el('img');
    img.alt = '';
    img.decoding = 'async';
    img.draggable = false;
    img.referrerPolicy = 'no-referrer';
    img.hidden = true;
    const symbol = el('span', 'symbol');
    const caption = el('span', 'caption');
    art.append(img, symbol);
    face.append(rank, suit, badge, art, caption);
    button.append(face);
    button.addEventListener('click', () => onSelect?.(id));
    img.addEventListener('error', () => {
      img.hidden = true;
      symbol.hidden = false;
    });
    img.addEventListener('load', () => {
      if (!img.hasAttribute('src')) return;
      img.hidden = false;
      symbol.hidden = true;
    });
    return { button, rank, suit, img, symbol, caption, previewUrl: null };
  }

  function reveal(button) {
    if (!button || !viewport.clientWidth) return;
    const area = viewport.getBoundingClientRect();
    const rect = button.getBoundingClientRect();
    const inset = 27;
    if (rect.left < area.left + inset) viewport.scrollLeft += rect.left - area.left - inset;
    else if (rect.right > area.right - inset) viewport.scrollLeft += rect.right - area.right + inset;
  }

  return {
    render({ options = [], activeId: selectedId, maxOptions = Infinity, readOnly = false, disabled = false } = {}) {
      const previousFocus = doc.activeElement;
      const focusedCard = [...cards.values()].find(({ button }) => button === previousFocus)?.button;
      const ids = new Set(options.map(({ id }) => id));
      for (const [id, card] of cards) {
        if (!ids.has(id)) {
          card.button.remove();
          cards.delete(id);
        }
      }
      activeId = ids.has(selectedId) ? selectedId : options[0]?.id;
      const activeIndex = options.findIndex(({ id }) => id === activeId);
      const midpoint = (options.length - 1) / 2;
      for (const [i, option] of options.entries()) {
        let card = cards.get(option.id);
        if (!card) {
          card = makeCard(option.id);
          cards.set(option.id, card);
        }
        const { button, rank, suit, img, symbol, caption } = card;
        const selected = option.id === activeId;
        const title = (typeof option.title === 'string' && option.title.trim()) || 'Opción ' + (i + 1);
        button.setAttribute('aria-label', title);
        button.setAttribute('aria-pressed', String(selected));
        button.disabled = disabled;
        const fan = Math.max(-2.25, Math.min(2.25, i - midpoint));
        button.style.setProperty('--gift-tilt', (fan * 6) + 'deg');
        button.style.setProperty('--gift-drop', (fan ** 2 * 1.6) + 'px');
        button.style.setProperty('--gift-layer', String(selected ? options.length + 1 : i));
        button.dataset.tone = String(i % suits.length);
        setText(rank, String(i + 1));
        setText(suit, suits[i % suits.length]);
        setText(caption, title);
        setText(symbol, option.hasAudio ? '♫' : '✦');
        const previewUrl = typeof option.previewUrl === 'string' && option.previewUrl ? option.previewUrl : null;
        if (previewUrl !== card.previewUrl) {
          card.previewUrl = previewUrl;
          img.hidden = true;
          symbol.hidden = false;
          if (previewUrl) img.src = previewUrl;
          else img.removeAttribute('src');
        }
        if (rail.children[i] !== button) rail.insertBefore(button, rail.children[i] ?? null);
      }

      setText(count, options.length ? (activeIndex + 1) + ' de ' + options.length : 'Sin opciones');
      const atLimit = options.length >= maxOptions;
      add.hidden = readOnly || !onAdd;
      add.disabled = disabled || atLimit;
      if (atLimit) add.setAttribute('aria-label', 'Añadir opción (máximo de ' + maxOptions + ')');
      else add.removeAttribute('aria-label');
      remove.disabled = disabled;
      footer.hidden = readOnly || !onRemove || options.length < 2;
      if (activeId !== undefined) remove.setAttribute('aria-label', 'Quitar opción ' + (activeIndex + 1));

      const current = cards.get(activeId)?.button;
      if (activeId !== lastActiveId) {
        reveal(current);
        if ((previousFocus === add || previousFocus === remove ||
            (focusedCard && !focusedCard.isConnected)) && current && !disabled) {
          current.focus({ preventScroll: true });
        }
      }
      lastActiveId = activeId;
    },
    destroy() {
      root.remove();
      cards.clear();
    }
  };
}
