/** Show every gift in a single hand with the selected card lifted in front. */
export function mountGiftOptionsDeck(container, { onSelect, onAdd, onRemove, onOpen } = {}) {
  const doc = container.ownerDocument;
  function el(tag, part, text) {
    const node = doc.createElement(tag);
    node.className = 'gift-deck-' + part;
    if (text) node.textContent = text;
    if (tag === 'button') node.type = 'button';
    return node;
  }

  const root = el('section', 'root');
  root.setAttribute('aria-label', 'Opciones de regalo');
  const heading = el('p', 'title');
  heading.setAttribute('aria-live', 'polite');
  const stage = el('div', 'stage');
  const rail = el('div', 'rail');
  rail.setAttribute('role', 'group');
  rail.setAttribute('aria-label', 'Elegir una opción de regalo');
  const add = el('button', 'add', '+');
  add.setAttribute('aria-label', 'Añadir opción');
  add.title = 'Añadir opción';
  add.addEventListener('click', () => onAdd?.());
  const remove = el('button', 'remove', 'Quitar esta opción');
  remove.addEventListener('click', () => activeId !== undefined && onRemove?.(activeId));
  stage.append(rail, add);
  root.append(heading, stage, remove);
  container.replaceChildren(root);

  const cards = new Map();
  let activeId;

  function makeCard(id, store) {
    const button = el('button', store ? 'product-photo' : 'card');
    const outer = store ? el('div', 'card') : button;
    if (store) outer.append(button);
    const image = el('img', 'image');
    image.alt = '';
    image.draggable = false;
    image.decoding = 'async';
    image.hidden = true;
    const placeholder = el('span', 'placeholder');
    const number = el('span', 'number');
    number.setAttribute('aria-hidden', 'true');
    placeholder.setAttribute('aria-hidden', 'true');
    image.addEventListener('load', () => {
      if (!image.hasAttribute('src')) return;
      image.hidden = false;
      placeholder.hidden = true;
    });
    image.addEventListener('error', () => {
      image.hidden = true;
      placeholder.hidden = false;
    });
    const zoom = el('span', 'zoom', '⊕ Ampliar');
    zoom.setAttribute('aria-hidden', 'true');
    zoom.hidden = true;
    button.append(image, placeholder, number, zoom);
    button.addEventListener('click', () => {
      if (activeId !== id) return onSelect?.(id);
      if (onOpen && image.hasAttribute('src')) return onOpen(id);
      if (store) outer.querySelector('.product-link')?.click();
    });
    if (store) outer.addEventListener('click', event => {
      if (event.target === outer && activeId !== id) onSelect?.(id);
    });
    rail.append(outer);
    return { button, outer, image, placeholder, number, zoom, preview: undefined };
  }

  return {
    render({ options = [], activeId: selectedId, maxOptions = Infinity, readOnly = false, disabled = false } = {}) {
      const lastId = activeId;
      const previousFocus = doc.activeElement;
      const ids = new Set(options.map(({ id }) => id));
      for (const [id, card] of cards) {
        if (!ids.has(id)) {
          card.outer.remove();
          cards.delete(id);
        }
      }
      activeId = ids.has(selectedId) ? selectedId : options[0]?.id;
      const activeIndex = options.findIndex(({ id }) => id === activeId);
      const title = options[activeIndex]?.title || (activeIndex < 0 ? '' : 'Opción ' + (activeIndex + 1));
      if (heading.textContent !== title) heading.textContent = title;
      root.hidden = options.length === 0;
      const gaps = Math.max(0, options.length - 1);
      rail.style.setProperty('--fan-gaps', String(Math.max(1, gaps)));
      rail.style.setProperty('--fan-count', String(options.length));
      rail.style.setProperty('--fan-reserved', (14 + 26 * gaps) + 'px');
      stage.classList.toggle('has-product', options.some(option => option.detail));
      const active = options[activeIndex];
      stage.classList.toggle('compact-product', Boolean(active?.detail && !active.previewUrl));
      options.forEach((option, index) => {
        const old = cards.get(option.id);
        if (old && Boolean(option.detail) !== (old.outer !== old.button)) {
          old.outer.remove();
          cards.delete(option.id);
        }
        if (!cards.has(option.id)) cards.set(option.id, makeCard(option.id, Boolean(option.detail)));
        const card = cards.get(option.id);
        const offset = index - activeIndex;
        const distance = Math.abs(offset);
        const side = Math.sign(offset);
        const name = option.title || 'Opción ' + (index + 1);
        card.outer.dataset.side = String(side);
        card.outer.style.setProperty('--fan-index', String(index));
        card.outer.style.setProperty('--fan-depth', String(options.length + 1 - distance));
        card.outer.style.setProperty('--fan-tilt', side * Math.min(8, 4.5 + distance * .8) + 'deg');
        card.outer.style.setProperty('--fan-drop', Math.min(13, distance * 2.2) + 'px');
        card.button.disabled = disabled;
        card.button.setAttribute('aria-pressed', String(offset === 0));
        const canZoom = offset === 0 && Boolean(onOpen && option.previewUrl);
        card.button.setAttribute('aria-label', canZoom ? name + ': ampliar imagen' : name);
        card.button.dataset.zoom = String(canZoom);
        card.zoom.hidden = !canZoom;
        card.number.textContent = String(index + 1);
        card.outer.toggleAttribute('data-store', Boolean(option.store));
        card.outer.toggleAttribute('data-no-photo', Boolean(option.store && !option.previewUrl));
        if (option.detail) {
          card.outer.querySelector('.product-link')?.remove();
          option.detail.inert = offset !== 0;
          card.outer.append(option.detail);
          if (!option.previewUrl && !offset) card.button.setAttribute('aria-label', name + ': abrir ' + option.store);
        }
        const placeholder = option.store || (option.hasAudio ? 'Nota de voz' : 'Vista previa');
        if (card.placeholder.textContent !== placeholder) card.placeholder.textContent = placeholder;
        const preview = option.previewUrl || null;
        if (preview !== card.preview) {
          card.preview = preview;
          card.image.hidden = true;
          card.placeholder.hidden = false;
          if (preview) card.image.src = preview;
          else card.image.removeAttribute('src');
        }
        if (rail.children[index] !== card.outer) rail.insertBefore(card.outer, rail.children[index] ?? null);
      });
      add.hidden = readOnly || !onAdd;
      stage.dataset.hasAdd = String(!add.hidden);
      add.disabled = disabled || options.length >= maxOptions;
      remove.hidden = readOnly || !onRemove || options.length < 2;
      remove.disabled = disabled;
      if (activeId !== lastId && !disabled && (previousFocus === add || previousFocus === remove)) {
        cards.get(activeId)?.button.focus({ preventScroll: true });
      }
    },
    destroy() {
      root.remove();
      cards.clear();
    }
  };
}
