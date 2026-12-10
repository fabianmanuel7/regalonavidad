/** Display the selected gift at its original preview position. */
export function mountGiftOptionsDeck(container, { onSelect, onAdd, onRemove } = {}) {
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

  function makeCard(id) {
    const button = el('button', 'card');
    const image = el('img', 'image');
    image.alt = '';
    image.draggable = false;
    image.decoding = 'async';
    image.hidden = true;
    const placeholder = el('span', 'placeholder');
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
    button.append(image, placeholder);
    button.addEventListener('click', () => onSelect?.(id));
    rail.append(button);
    return { button, image, placeholder, preview: undefined };
  }

  return {
    render({ options = [], activeId: selectedId, maxOptions = Infinity, readOnly = false, disabled = false } = {}) {
      const lastId = activeId;
      const previousFocus = doc.activeElement;
      const ids = new Set(options.map(({ id }) => id));
      for (const [id, card] of cards) {
        if (!ids.has(id)) {
          card.button.remove();
          cards.delete(id);
        }
      }
      activeId = ids.has(selectedId) ? selectedId : options[0]?.id;
      const activeIndex = options.findIndex(({ id }) => id === activeId);
      const title = options[activeIndex]?.title || (activeIndex < 0 ? '' : 'Opción ' + (activeIndex + 1));
      if (heading.textContent !== title) heading.textContent = title;
      root.hidden = options.length === 0;
      options.forEach((option, index) => {
        if (!cards.has(option.id)) cards.set(option.id, makeCard(option.id));
        const card = cards.get(option.id);
        const slot = Math.sign(index - activeIndex);
        const visible = Math.abs(index - activeIndex) <= 1;
        card.button.dataset.slot = String(slot);
        card.button.dataset.visible = String(visible);
        card.button.tabIndex = visible ? 0 : -1;
        card.button.disabled = disabled || !visible;
        card.button.setAttribute('aria-hidden', String(!visible));
        card.button.setAttribute('aria-pressed', String(slot === 0));
        card.button.setAttribute('aria-label', option.title || 'Opción ' + (index + 1));
        card.placeholder.textContent = option.hasAudio ? 'Nota de voz' : 'Vista previa';
        const preview = visible ? option.previewUrl || null : null;
        if (preview !== card.preview) {
          card.preview = preview;
          card.image.hidden = true;
          card.placeholder.hidden = false;
          if (preview) card.image.src = preview;
          else card.image.removeAttribute('src');
        }
      });
      add.hidden = readOnly || !onAdd;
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
