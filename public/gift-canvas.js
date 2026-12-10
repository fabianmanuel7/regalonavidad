const BOARD_WIDTH = 1000;
const BOARD_HEIGHT = 1250;
const MAX_LAYERS = 350;
const MAX_STROKE_POINTS = 40000;
const PAPER = '#fffaf1';
const COLORS = [
  ['Bosque', '#234b3b'], ['Baya', '#9b3f58'], ['Ocre', '#a65b14'],
  ['Azul', '#375988'], ['Negro', '#211e1b'], ['Blanco', '#ffffff'],
];
const WIDTHS = [['Fino', .004, 3], ['Medio', .009, 6], ['Grueso', .018, 10]];
const HANDLES = [['smaller', 'Reducir tamaño', '−'], ['larger', 'Aumentar tamaño', '+'], ['rotate', 'Girar capa', '↻'], ['delete', 'Quitar capa', '🗑️']];
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

async function loadImages(layers, images = []) {
  const sourceImages = new Map();
  const imageSources = new Set([...layers.filter(({ type }) => type === 'image').map(({ src }) => src), ...images]);
  await Promise.all(Array.from(imageSources, async (src) => {
    const image = new Image();
    image.src = src;
    await image.decode();
    sourceImages.set(src, image);
  }));

  return sourceImages;
}

function textMetrics(target, text) {
  const fontSize = 58;
  const lineHeight = 71;
  const maxWidth = BOARD_WIDTH * .66;
  const lines = [];
  target.font = `700 ${fontSize}px system-ui, sans-serif`;
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const word of paragraph.split(/\s+/)) {
      const next = line ? `${line} ${word}` : word;
      if (line && target.measureText(next).width > maxWidth) {
        lines.push(line);
        line = word;
      } else {
        line = next;
      }
    }
    lines.push(line);
  }
  const width = Math.min(maxWidth, Math.max(...lines.map((line) => target.measureText(line).width)));
  return { lines, lineHeight, w: Math.max(24, width), h: lineHeight * lines.length };
}

function frame(target, layer, sourceImages) {
  if (layer.type === 'text') return textMetrics(target, layer.text);
  const image = sourceImages.get(layer.src);
  const scale = Math.min(BOARD_WIDTH * .45 / image.naturalWidth, BOARD_HEIGHT * .45 / image.naturalHeight);
  return { w: image.naturalWidth * scale, h: image.naturalHeight * scale };
}

function paintStroke(target, { points, color, width }) {
  if (!points.length) return;
  const [startX, startY] = points[0];
  target.beginPath();
  target.lineCap = 'round';
  target.lineJoin = 'round';
  target.lineWidth = width * BOARD_WIDTH;
  target.moveTo(startX * BOARD_WIDTH, startY * BOARD_HEIGHT);
  if (points.length === 1) {
    target.fillStyle = color;
    target.arc(startX * BOARD_WIDTH, startY * BOARD_HEIGHT, target.lineWidth / 2, 0, Math.PI * 2);
    target.fill();
    return;
  }
  for (let i = 1; i < points.length - 1; i++) {
    const [x, y] = points[i];
    const [nextX, nextY] = points[i + 1];
    target.quadraticCurveTo(x * BOARD_WIDTH, y * BOARD_HEIGHT,
      (x + nextX) * BOARD_WIDTH / 2, (y + nextY) * BOARD_HEIGHT / 2);
  }
  const [endX, endY] = points[points.length - 1];
  target.lineTo(endX * BOARD_WIDTH, endY * BOARD_HEIGHT);
  target.strokeStyle = color;
  target.stroke();
}

function drawBoard(target, width, height, layers, sourceImages, selected = -1) {
  target.setTransform(width / BOARD_WIDTH, 0, 0, height / BOARD_HEIGHT, 0, 0);
  target.fillStyle = PAPER;
  target.fillRect(0, 0, BOARD_WIDTH, BOARD_HEIGHT);
  layers.forEach((layer, index) => {
    if (layer.type === 'stroke') {
      paintStroke(target, layer);
      return;
    }
    target.save();
    target.translate(layer.x * BOARD_WIDTH, layer.y * BOARD_HEIGHT);
    target.rotate(layer.rotation);
    target.scale(layer.scale, layer.scale);
    const bounds = frame(target, layer, sourceImages);
    if (layer.type === 'image') {
      target.drawImage(sourceImages.get(layer.src), -bounds.w / 2, -bounds.h / 2, bounds.w, bounds.h);
    } else {
      target.fillStyle = layer.color;
      target.textAlign = 'center';
      target.textBaseline = 'middle';
      bounds.lines.forEach((line, i) => {
        target.fillText(line, 0, (i + .5) * bounds.lineHeight - bounds.h / 2, bounds.w);
      });
    }
    if (selected === index) {
      const padding = 7 / layer.scale;
      const outline = [-(bounds.w / 2 + padding), -(bounds.h / 2 + padding), bounds.w + padding * 2, bounds.h + padding * 2];
      target.strokeStyle = '#fffaf1';
      target.lineWidth = 7 / layer.scale;
      target.strokeRect(...outline);
      target.strokeStyle = '#932e55';
      target.lineWidth = 3 / layer.scale;
      target.strokeRect(...outline);
    }
    target.restore();
  });
}

function makePreview(layers, sourceImages) {
  if (!layers.length) return null;
  const exported = document.createElement('canvas');
  exported.width = BOARD_WIDTH;
  exported.height = BOARD_HEIGHT;
  drawBoard(exported.getContext('2d'), BOARD_WIDTH, BOARD_HEIGHT, layers, sourceImages);
  return exported.toDataURL('image/jpeg', .9);
}

export async function renderGiftCanvasPreview(scene) {
  return makePreview(scene.layers, await loadImages(scene.layers));
}

/** Edit the portrait board, preserving layers on apply and flattening them for the recipient. */
export async function openGiftCanvas(scene, { images = [], audio = null, onCheckpoint } = {}) {
  let layers = Array.isArray(scene?.layers) ? structuredClone(scene.layers) : [];
  if (layers.length + images.length > MAX_LAYERS) throw new Error('El lienzo llegó al límite de capas.');
  const sourceImages = await loadImages(layers, images);

  const undoStack = [];
  let selected = -1;
  if (images.length) {
    undoStack.push({ layers: layers.slice(), selected });
    for (const src of images) {
      const count = layers.filter(({ type }) => type === 'image').length;
      layers.push({
        type: 'image', src, x: .37 + (count % 3) * .13,
        y: .30 + (Math.floor(count / 3) % 3) * .20 + (count % 3) * .07,
        scale: 1, rotation: 0,
      });
    }
    selected = layers.length - 1;
  }

  let mode = 'move';
  let ink = COLORS[1][1];
  let textColor = COLORS[0][1];
  let inkWidth = WIDTHS[1][1];
  let drawing = null;
  let pointCount = layers.reduce((total, layer) => total + (layer.type === 'stroke' ? layer.points.length : 0), 0);
  let gesture = null;
  let pendingFrame = 0;
  let finished = false;
  const contacts = new Map();
  const previousFocus = document.activeElement;
  const palette = () => `<div class="gift-canvas__palette" role="group" aria-label="Color">
    ${COLORS.map(([label, value]) => `<button type="button" data-color="${value}" aria-label="${label}" aria-pressed="false" style="--swatch:${value}"></button>`).join('')}
    <label class="gift-canvas__custom-color"><input type="color" aria-label="Color personalizado"></label>
  </div>`;

  const dialog = document.createElement('dialog');
  dialog.className = 'gift-canvas';
  dialog.setAttribute('aria-labelledby', 'gift-canvas-title');
  dialog.innerHTML = `
    <div class="gift-canvas__sheet">
      <header class="gift-canvas__header">
        <button type="button" class="gift-canvas__icon" data-action="apply" aria-label="Guardar y cerrar lienzo" autofocus>×</button>
        <h2 id="gift-canvas-title">Lienzo del regalo</h2>
        <button type="button" class="gift-canvas__icon" data-action="undo" aria-label="Deshacer último cambio">↶</button>
      </header>
      <div class="gift-canvas__stage" data-mode="move">
        <canvas aria-label="Lienzo editable" aria-describedby="gift-canvas-gestures" tabindex="0"></canvas>
        <p class="gift-canvas__empty">Los dibujos, fotos y textos que añadas aparecerán aquí.</p>
      </div>
      <div class="gift-canvas__controls">
        ${audio ? '<audio class="gift-canvas__audio" controls preload="metadata" aria-label="Audio del regalo"></audio>' : ''}
        <p class="gift-canvas__notice" role="status" hidden></p>
        <div class="gift-canvas__panel" data-panel="move">
          <div class="gift-canvas__selection">
            <select aria-label="Seleccionar capa"></select>
            <div class="gift-canvas__transforms" role="group" aria-label="Ajustar capa">
              ${HANDLES.map(([name, label, glyph]) => `<button class="gift-canvas__icon" type="button" data-action="${name}" aria-label="${label}" title="${label}">${glyph}</button>`).join('')}
            </div>
          </div>
          <p id="gift-canvas-gestures">Arrastra para mover. Usa dos dedos para cambiar el tamaño o girar.</p>
        </div>
        <div class="gift-canvas__panel" data-panel="draw" hidden>
          ${palette()}
          <div class="gift-canvas__widths" role="group" aria-label="Grosor del trazo">
            ${WIDTHS.map(([label, value, size]) => `<button type="button" data-width="${value}" aria-pressed="false"><span style="--dot:${size}px"></span>${label}</button>`).join('')}
          </div>
        </div>
        <form class="gift-canvas__panel" data-panel="text" hidden>
          <div class="gift-canvas__text-row">
            <textarea rows="1" maxlength="140" placeholder="Escribe en el lienzo" aria-label="Texto en el lienzo" required></textarea>
            <button class="gift-canvas__pill" type="submit">Añadir</button>
            <button class="gift-canvas__pill" type="button" data-action="new-text" hidden>Nuevo</button>
          </div>
          ${palette()}
        </form>
        <footer class="gift-canvas__footer">
          <div class="gift-canvas__tools" role="group" aria-label="Herramientas del lienzo">
            <button type="button" data-mode="move"><span aria-hidden="true">✥</span>Mover</button>
            <button type="button" data-mode="draw"><span aria-hidden="true">✎</span>Dibujar</button>
            <button type="button" data-mode="text"><span aria-hidden="true">Aa</span>Texto</button>
          </div>
          <button type="button" class="gift-canvas__apply" data-action="apply">Guardar</button>
        </footer>
      </div>
    </div>`;

  document.body.append(dialog);
  const stage = dialog.querySelector('.gift-canvas__stage');
  const canvas = stage.querySelector('canvas');
  const ctx = canvas.getContext('2d');
  const textForm = dialog.querySelector('form');
  const textInput = textForm.querySelector('textarea');
  const selector = dialog.querySelector('select');
  const emptyHint = stage.querySelector('p');
  const notice = dialog.querySelector('.gift-canvas__notice');
  const viewport = window.visualViewport;
  if (audio) dialog.querySelector('audio').src = audio;

  function saveUndo() {
    undoStack.push({ layers: layers.slice(), selected });
    if (undoStack.length > 32) undoStack.shift();
    dialog.querySelector('[data-action="undo"]').disabled = false;
  }

  function replaceLayer(index, values) {
    layers[index] = { ...layers[index], ...values };
  }

  function select(index) {
    selected = index;
    const layer = layers[selected];
    textInput.value = layer?.type === 'text' ? layer.text : '';
    textColor = layer?.type === 'text' ? layer.color : COLORS[0][1];
    updateControls();
    queueRender();
  }

  function setMode(next) {
    if (mode === 'text' && next !== mode && !applyText()) return;
    mode = next;
    stage.dataset.mode = mode;
    if (mode === 'text' && layers[selected]?.type !== 'text') select(-1);
    else updateControls();
    queueRender();
  }

  function updateControls() {
    const layer = layers[selected];
    const isText = layer?.type === 'text';
    emptyHint.hidden = layers.length > 0;
    dialog.querySelector('[data-action="undo"]').disabled = !undoStack.length;
    dialog.querySelectorAll('.gift-canvas__tools [data-mode]').forEach((button) => {
      button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
    });
    dialog.querySelectorAll('[data-panel]').forEach((panel) => { panel.hidden = panel.dataset.panel !== mode; });
    dialog.querySelectorAll('.gift-canvas__palette').forEach((group) => {
      const color = group.closest('[data-panel]').dataset.panel === 'draw' ? ink : textColor;
      group.querySelector('input').value = color;
      group.querySelectorAll('[data-color]').forEach((button) => {
        button.setAttribute('aria-pressed', String(button.dataset.color === color));
      });
    });
    dialog.querySelectorAll('[data-width]').forEach((button) => {
      button.setAttribute('aria-pressed', String(Number(button.dataset.width) === inkWidth));
    });
    textForm.querySelector('button[type="submit"]').textContent = isText ? 'Actualizar' : 'Añadir';
    textForm.querySelector('[data-action="new-text"]').hidden = !isText;
    dialog.querySelectorAll('.gift-canvas__transforms button').forEach((button) => {
      button.disabled = !layer || (layer.type === 'stroke' && button.dataset.action !== 'delete');
    });
    selector.replaceChildren(new Option(layers.length ? 'Selecciona una capa' : 'Sin capas', '-1'));
    let photo = 0;
    let stroke = 0;
    layers.forEach((item, index) => {
      let name;
      if (item.type === 'image') name = `Foto ${++photo}`;
      if (item.type === 'stroke') name = `Trazo ${++stroke}`;
      if (item.type === 'text') name = item.text.length > 24 ? `${item.text.slice(0, 23)}…` : item.text;
      selector.add(new Option(name, String(index)));
    });
    selector.value = String(selected);
    selector.disabled = !layers.length;
  }

  function queueRender() {
    if (pendingFrame) return;
    pendingFrame = requestAnimationFrame(() => {
      pendingFrame = 0;
      if (canvas.width && canvas.height) drawBoard(ctx, canvas.width, canvas.height, layers, sourceImages, mode === 'draw' ? -1 : selected);
    });
  }

  function resize() {
    const style = getComputedStyle(stage);
    const availableWidth = stage.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const availableHeight = stage.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
    const width = Math.min(availableWidth, availableHeight * BOARD_WIDTH / BOARD_HEIGHT);
    if (width <= 0) return;
    const height = width * BOARD_HEIGHT / BOARD_WIDTH;
    const density = Math.min(window.devicePixelRatio || 1, 2);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    canvas.width = Math.round(width * density);
    canvas.height = Math.round(height * density);
    queueRender();
  }

  function fitViewport() {
    if (!viewport) return;
    dialog.style.setProperty('--viewport-height', `${viewport.height}px`);
    dialog.style.setProperty('--viewport-top', `${viewport.offsetTop}px`);
  }

  function newTextLayer(text) {
    const count = layers.filter(({ type }) => type === 'text').length;
    return { type: 'text', text, color: textColor, x: .5, y: .49 + (count % 4) * .10, scale: 1, rotation: 0 };
  }

  function checkpoint() {
    if (!onCheckpoint || finished) return;
    const copy = layers.slice();
    const text = mode === 'text' ? textInput.value.trim() : '';
    if (text && copy[selected]?.type === 'text') copy[selected] = { ...copy[selected], text, color: textColor };
    else if (text && copy.length < MAX_LAYERS) copy.push(newTextLayer(text));
    onCheckpoint({ layers: copy });
  }

  function applyText() {
    const text = textInput.value.trim();
    if (!text) return true;
    const layer = layers[selected];
    if (layer?.type === 'text') {
      if (layer.text !== text || layer.color !== textColor) {
        saveUndo();
        replaceLayer(selected, { text, color: textColor });
      }
    } else {
      if (layers.length >= MAX_LAYERS) {
        showNotice('Quita una capa para añadir más texto.');
        return false;
      }
      saveUndo();
      layers.push(newTextLayer(text));
      select(layers.length - 1);
    }
    textInput.blur();
    updateControls();
    queueRender();
    return true;
  }

  function showNotice(message) {
    notice.textContent = message;
    notice.hidden = !message;
  }

  function applyColor(color, panel) {
    if (panel === 'draw') {
      ink = color;
    } else {
      textColor = color;
      const layer = layers[selected];
      if (layer?.type === 'text' && layer.color !== color) {
        saveUndo();
        replaceLayer(selected, { color });
      }
    }
    updateControls();
    queueRender();
  }

  function undo() {
    if (!undoStack.length || contacts.size) return;
    const snapshot = undoStack.pop();
    layers = snapshot.layers;
    pointCount = layers.reduce((total, layer) => total + (layer.type === 'stroke' ? layer.points.length : 0), 0);
    showNotice('');
    select(snapshot.selected);
  }

  const observer = new ResizeObserver(resize);
  let resolveEditor;
  const result = new Promise((resolve) => { resolveEditor = resolve; });
  function finish(value) {
    if (finished) return;
    finished = true;
    observer.disconnect();
    cancelAnimationFrame(pendingFrame);
    viewport?.removeEventListener('resize', fitViewport);
    viewport?.removeEventListener('scroll', fitViewport);
    dialog.querySelector('audio')?.pause();
    dialog.close();
    dialog.remove();
    if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
    resolveEditor(value);
  }

  function apply() {
    if (mode === 'text' && !applyText()) return;
    finish({ scene: { layers }, preview: makePreview(layers, sourceImages) });
  }

  dialog.addEventListener('click', (event) => {
    const button = event.target.closest('button');
    if (!button || contacts.size) return;
    if (button.dataset.mode) setMode(button.dataset.mode);
    if (button.dataset.color) applyColor(button.dataset.color, button.closest('[data-panel]').dataset.panel);
    if (button.dataset.width) {
      inkWidth = Number(button.dataset.width);
      updateControls();
    }
    const action = button.dataset.action;
    if (action === 'apply') apply();
    if (action === 'undo') undo();
    if (action === 'new-text') {
      select(-1);
      textInput.focus();
    }
    if (action === 'delete') {
      saveUndo();
      const layer = layers[selected];
      if (layer.type === 'stroke') pointCount -= layer.points.length;
      layers.splice(selected, 1);
      showNotice('');
      select(-1);
    }
    if (['larger', 'smaller', 'rotate'].includes(action)) {
      const layer = layers[selected];
      if (!layer || layer.type === 'stroke') return;
      saveUndo();
      if (action === 'rotate') replaceLayer(selected, { rotation: normalizeRotation(layer.rotation + Math.PI / 12) });
      else replaceLayer(selected, { scale: clamp(layer.scale * (action === 'larger' ? 1.15 : 1 / 1.15), .16, 4) });
      queueRender();
    }
    if (button.dataset.mode || button.dataset.color || ['undo', 'new-text', 'delete', 'larger', 'smaller', 'rotate'].includes(action)) checkpoint();
  });
  textInput.addEventListener('input', checkpoint);
  textForm.addEventListener('submit', (event) => {
    event.preventDefault();
    setMode('move');
    if (mode === 'move') canvas.focus({ preventScroll: true });
    checkpoint();
  });
  selector.addEventListener('change', () => select(Number(selector.value)));
  dialog.querySelectorAll('input[type="color"]').forEach((input) => {
    input.addEventListener('change', () => {
      applyColor(input.value, input.closest('[data-panel]').dataset.panel);
      checkpoint();
    });
  });

  function position(event) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: (event.clientX - rect.left) / rect.width * BOARD_WIDTH,
      y: (event.clientY - rect.top) / rect.height * BOARD_HEIGHT,
    };
  }

  function hitLayer(point) {
    for (let i = layers.length - 1; i >= 0; i--) {
      const layer = layers[i];
      if (layer.type === 'stroke' || (mode === 'text' && layer.type !== 'text')) continue;
      const dx = point.x - layer.x * BOARD_WIDTH;
      const dy = point.y - layer.y * BOARD_HEIGHT;
      const cos = Math.cos(layer.rotation);
      const sin = Math.sin(layer.rotation);
      const x = (dx * cos + dy * sin) / layer.scale;
      const y = (-dx * sin + dy * cos) / layer.scale;
      const { w, h } = frame(ctx, layer, sourceImages);
      const margin = 12 / layer.scale;
      if (Math.abs(x) <= w / 2 + margin && Math.abs(y) <= h / 2 + margin) return i;
    }
    return -1;
  }

  function gestureGeometry() {
    const [first, second] = contacts.values();
    if (!second) return { x: first.x, y: first.y, distance: 1, angle: 0 };
    const dx = second.x - first.x;
    const dy = second.y - first.y;
    return {
      x: (first.x + second.x) / 2, y: (first.y + second.y) / 2,
      distance: Math.max(1, Math.hypot(dx, dy)), angle: Math.atan2(dy, dx),
    };
  }

  function beginGesture(index, recorded = false) {
    gesture = { layer: layers[index], index, start: gestureGeometry(), recorded };
  }

  function appendPoint(event) {
    if (pointCount >= MAX_STROKE_POINTS) {
      showNotice('Quita un trazo para seguir dibujando.');
      return;
    }
    const point = position(event);
    const x = clamp(point.x / BOARD_WIDTH, 0, 1);
    const y = clamp(point.y / BOARD_HEIGHT, 0, 1);
    const [lastX, lastY] = drawing.points[drawing.points.length - 1];
    if (Math.hypot(x - lastX, y - lastY) >= .0013) {
      drawing.points.push([x, y]);
      pointCount++;
    }
  }

  canvas.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || contacts.size >= 2 || (mode === 'draw' && contacts.size)) return;
    if (mode === 'draw' && (layers.length >= MAX_LAYERS || pointCount >= MAX_STROKE_POINTS)) {
      showNotice('Quita una capa o un trazo para seguir dibujando.');
      return;
    }
    const point = position(event);
    if (!contacts.size && mode !== 'draw') {
      const index = hitLayer(point);
      if (mode === 'text') {
        if (index >= 0 && index !== selected && applyText()) { select(index); checkpoint(); }
        return;
      }
      if (index !== selected) select(index);
      if (index < 0) return;
    }
    canvas.setPointerCapture(event.pointerId);
    contacts.set(event.pointerId, point);
    if (mode === 'draw') {
      saveUndo();
      drawing = { type: 'stroke', color: ink, width: inkWidth,
        points: [[clamp(point.x / BOARD_WIDTH, 0, 1), clamp(point.y / BOARD_HEIGHT, 0, 1)]] };
      layers.push(drawing);
      pointCount++;
      emptyHint.hidden = true;
      queueRender();
    } else {
      beginGesture(selected, gesture?.recorded);
    }
  });

  canvas.addEventListener('pointermove', (event) => {
    if (!contacts.has(event.pointerId)) return;
    if (drawing) {
      const samples = event.getCoalescedEvents?.();
      (samples?.length ? samples : [event]).forEach(appendPoint);
    } else if (gesture) {
      contacts.set(event.pointerId, position(event));
      const current = gestureGeometry();
      const { start, layer, index } = gesture;
      const angle = current.angle - start.angle;
      const scale = clamp(layer.scale * current.distance / start.distance, .16, 4);
      const dx = (layer.x * BOARD_WIDTH - start.x) * scale / layer.scale;
      const dy = (layer.y * BOARD_HEIGHT - start.y) * scale / layer.scale;
      const x = clamp((current.x + dx * Math.cos(angle) - dy * Math.sin(angle)) / BOARD_WIDTH, 0, 1);
      const y = clamp((current.y + dx * Math.sin(angle) + dy * Math.cos(angle)) / BOARD_HEIGHT, 0, 1);
      const rotation = normalizeRotation(layer.rotation + angle);
      if (!gesture.recorded) {
        if (Math.abs(layer.x - x) + Math.abs(layer.y - y) + Math.abs(layer.scale - scale)
          + Math.abs(layer.rotation - rotation) < .002) return;
        saveUndo();
        gesture.recorded = true;
      }
      replaceLayer(index, { x, y, scale, rotation });
    }
    queueRender();
  });

  for (const eventName of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    canvas.addEventListener(eventName, (event) => {
      if (!contacts.has(event.pointerId)) return;
      if (drawing && eventName === 'pointerup') appendPoint(event);
      contacts.delete(event.pointerId);
      if (drawing) {
        drawing = null;
        updateControls();
        queueRender();
      }
      if (!contacts.size) { gesture = null; checkpoint(); }
      else if (gesture) beginGesture(gesture.index, gesture.recorded);
    });
  }

  canvas.addEventListener('keydown', (event) => {
    const directions = { ArrowLeft: [-1, 0], ArrowUp: [0, -1], ArrowRight: [1, 0], ArrowDown: [0, 1] };
    const step = directions[event.key];
    const layer = layers[selected];
    if (!step || mode !== 'move' || !layer || layer.type === 'stroke') return;
    event.preventDefault();
    saveUndo();
    replaceLayer(selected, { x: clamp(layer.x + .02 * step[0], 0, 1), y: clamp(layer.y + .02 * step[1], 0, 1) });
    queueRender();
    checkpoint();
  });
  dialog.addEventListener('keydown', (event) => {
    if (event.target === textInput || !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'z') return;
    event.preventDefault();
    undo();
    checkpoint();
  });
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    if (!contacts.size) apply();
  });

  select(selected);
  dialog.showModal();
  fitViewport();
  viewport?.addEventListener('resize', fitViewport);
  viewport?.addEventListener('scroll', fitViewport);
  observer.observe(stage);
  if (images.length) checkpoint();
  return result;
}

function normalizeRotation(rotation) {
  return Math.atan2(Math.sin(rotation), Math.cos(rotation));
}
