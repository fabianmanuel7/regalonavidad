const INKS = [
  ['Crema', '#fffaf4'], ['Sol', '#ffd268'], ['Coral', '#ff8da2'],
  ['Baya', '#a52b55'], ['Menta', '#77dfad'], ['Azul', '#8ebaff'], ['Negro', '#171c19'],
];
const STROKE_WIDTHS = [['Fino', .004, 3], ['Medio', .009, 6], ['Grueso', .018, 11]];

/** Open a touch-friendly photo and collage editor. Resolves to a JPEG data URL, or null on cancel. */
export async function openPhotoEditor(images) {
  if (!Array.isArray(images) || images.length === 0) return null;

  const photos = await Promise.all(images.map((src) => new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('No se pudo abrir una de las fotos.'));
    image.src = src;
  })));

  const tiles = getTiles(photos.length);
  const edits = photos.map(() => ({ zoom: 1, x: 0, y: 0, angle: 0, strokes: [], labels: [] }));
  const undoStack = [];
  let ratioChoice = 'original';
  let active = 0;
  let tool = 'move';
  let ink = INKS[2][1];
  let strokeWidth = STROKE_WIDTHS[1][1];
  let selectedLabel = -1;
  let pointer = null;
  let zooming = false;
  let finished = false;

  const palette = (mode) => `<div class="photo-editor__palette" role="group" aria-label="Color de ${mode}">
    ${INKS.map(([name, color]) => `<button type="button" data-color="${color}" aria-label="${name}" aria-pressed="false" style="--swatch:${color}"></button>`).join('')}
    <label class="photo-editor__custom-color" title="Color personalizado"><input type="color" aria-label="Color personalizado de ${mode}"></label>
  </div>`;

  const previousFocus = document.activeElement;
  const dialog = document.createElement('dialog');
  dialog.className = 'photo-editor';
  dialog.setAttribute('aria-labelledby', 'photo-editor-title');
  dialog.innerHTML = `
    <div class="photo-editor__sheet">
      <header class="photo-editor__header">
        <button class="photo-editor__icon" type="button" data-action="cancel" aria-label="Cerrar editor" autofocus>×</button>
        <h2 id="photo-editor-title">${photos.length > 1 ? 'Tu collage' : 'Tu foto'}</h2>
        <button class="photo-editor__icon" type="button" data-action="undo" aria-label="Deshacer último cambio" disabled>↶</button>
      </header>
      <div class="photo-editor__stage" data-tool-mode="move"><canvas aria-label="Vista previa editable de las fotos"></canvas></div>
      ${photos.length > 1 ? '<div class="photo-editor__thumbs" role="group" aria-label="Fotos del collage"></div>' : ''}
      <div class="photo-editor__controls">
        <div class="photo-editor__panel" data-panel="move">
          <div class="photo-editor__crop-options">
            ${photos.length === 1 ? '<label for="photo-editor-ratio">Proporción</label><select id="photo-editor-ratio"><option value="original">Original</option><option value="square">Cuadrado 1:1</option><option value="portrait">Retrato 4:5</option></select>' : '<span>Encuadre de la foto seleccionada</span>'}
            <button class="photo-editor__pill" type="button" data-action="rotate">↻ Girar</button>
          </div>
          <div class="photo-editor__zoom">
            <label for="photo-editor-zoom">Zoom <span class="photo-editor__zoom-value">100%</span></label>
            <input id="photo-editor-zoom" type="range" min="100" max="250" value="100">
          </div>
        </div>
        <div class="photo-editor__panel" data-panel="draw" hidden>
          ${palette('dibujo')}
          <div class="photo-editor__widths" role="group" aria-label="Grosor del trazo">
            ${STROKE_WIDTHS.map(([label, width, size]) => `<button type="button" data-width="${width}" aria-pressed="false"><span style="--dot:${size}px"></span>${label}</button>`).join('')}
          </div>
        </div>
        <form class="photo-editor__panel" data-panel="text" hidden>
          <div class="photo-editor__text-row">
            <input id="photo-editor-text" type="text" maxlength="60" placeholder="Escribe sobre la foto" aria-label="Texto en la foto" autocomplete="off" required>
            <button class="photo-editor__pill" type="submit">Añadir</button>
            <button class="photo-editor__icon" type="button" data-action="remove-label" aria-label="Quitar texto" hidden>×</button>
          </div>
          ${palette('texto')}
          <div class="photo-editor__text-style">
            <label for="photo-editor-text-style">Estilo</label>
            <select id="photo-editor-text-style"><option value="box">Con fondo</option><option value="plain">Sin fondo</option><option value="serif">Serif</option></select>
            <button class="photo-editor__pill" type="button" data-action="new-label" hidden>Nuevo</button>
          </div>
        </form>
        <footer class="photo-editor__footer">
          <div class="photo-editor__tools" role="group" aria-label="Herramientas para editar">
            <button type="button" data-tool="move" aria-pressed="true"><span aria-hidden="true">⌗</span>Recorte</button>
            <button type="button" data-tool="draw" aria-pressed="false"><span aria-hidden="true">✎</span>Dibujo</button>
            <button type="button" data-tool="text" aria-pressed="false"><span aria-hidden="true">Aa</span>Texto</button>
          </div>
          <button class="photo-editor__save" type="button" data-action="save">Guardar</button>
        </footer>
      </div>
    </div>`;
  document.body.append(dialog);

  const stage = dialog.querySelector('.photo-editor__stage');
  const canvas = dialog.querySelector('canvas');
  const ctx = canvas.getContext('2d');
  const thumbs = dialog.querySelector('.photo-editor__thumbs');
  const zoom = dialog.querySelector('#photo-editor-zoom');
  const zoomValue = dialog.querySelector('.photo-editor__zoom-value');
  const undoButton = dialog.querySelector('[data-action="undo"]');
  const textForm = dialog.querySelector('[data-panel="text"]');
  const textInput = textForm.querySelector('#photo-editor-text');
  const textStyle = textForm.querySelector('#photo-editor-text-style');
  const ratio = dialog.querySelector('#photo-editor-ratio');
  let textColor = INKS[0][1];

  function singlePhotoDimensions() {
    const photo = photos[0];
    return edits[0].angle % 180 ? [photo.naturalHeight, photo.naturalWidth] : [photo.naturalWidth, photo.naturalHeight];
  }

  function aspectRatio() {
    if (photos.length !== 1) return 4 / 5;
    if (ratioChoice === 'square') return 1;
    if (ratioChoice === 'portrait') return 4 / 5;
    const [width, height] = singlePhotoDimensions();
    return width / height;
  }

  function saveUndo() {
    undoStack.push(JSON.stringify({ edits, active, ratioChoice, selectedLabel }));
    if (undoStack.length > 24) undoStack.shift();
    undoButton.disabled = false;
  }

  function restoreUndo() {
    if (pointer || !undoStack.length) return;
    const prior = JSON.parse(undoStack.pop());
    prior.edits.forEach((state, i) => Object.assign(edits[i], state));
    active = prior.active;
    ratioChoice = prior.ratioChoice;
    if (ratio) ratio.value = ratioChoice;
    selectLabel(prior.selectedLabel);
    undoButton.disabled = !undoStack.length;
    resize();
  }

  function updateControls() {
    zoom.value = String(Math.round(edits[active].zoom * 100));
    zoomValue.textContent = `${zoom.value}%`;
    stage.dataset.toolMode = tool;
    dialog.querySelectorAll('[data-tool]').forEach((button) => {
      button.setAttribute('aria-pressed', String(button.dataset.tool === tool));
    });
    dialog.querySelectorAll('[data-panel]').forEach((panel) => { panel.hidden = panel.dataset.panel !== tool; });
    dialog.querySelectorAll('[data-width]').forEach((button) => {
      button.setAttribute('aria-pressed', String(Number(button.dataset.width) === strokeWidth));
    });
    dialog.querySelectorAll('.photo-editor__palette').forEach((palette) => {
      const color = palette.closest('[data-panel]').dataset.panel === 'draw' ? ink : textColor;
      palette.querySelector('input').value = color;
      palette.querySelectorAll('[data-color]').forEach((button) => {
        button.setAttribute('aria-pressed', String(button.dataset.color === color));
      });
    });
    thumbs?.querySelectorAll('button').forEach((button, i) => button.setAttribute('aria-pressed', String(i === active)));
  }

  function selectLabel(index) {
    const label = edits[active].labels[index];
    selectedLabel = label ? index : -1;
    textInput.value = label?.text ?? '';
    textStyle.value = label?.style ?? 'box';
    textColor = label?.color ?? INKS[0][1];
    textForm.querySelector('button[type="submit"]').textContent = label ? 'Aplicar' : 'Añadir';
    textForm.querySelector('[data-action="remove-label"]').hidden = !label;
    textForm.querySelector('[data-action="new-label"]').hidden = !label;
    updateControls();
  }

  function tileRect(index, width = canvas.width, height = canvas.height) {
    const [x, y, w, h] = tiles[index];
    return { x: x * width, y: y * height, w: w * width, h: h * height };
  }

  function photoFrame(photo, state, width, height) {
    const rotated = state.angle % 180 !== 0;
    const frameW = rotated ? height : width;
    const frameH = rotated ? width : height;
    const scale = Math.max(frameW / photo.naturalWidth, frameH / photo.naturalHeight) * state.zoom;
    return { w: photo.naturalWidth * scale, h: photo.naturalHeight * scale, rotated };
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function constrainFrame(index, width, height) {
    const state = edits[index];
    const frame = photoFrame(photos[index], state, width, height);
    const maxX = Math.max(0, ((frame.rotated ? frame.h : frame.w) - width) / (2 * width));
    const maxY = Math.max(0, ((frame.rotated ? frame.w : frame.h) - height) / (2 * height));
    state.x = clamp(state.x, -maxX, maxX);
    state.y = clamp(state.y, -maxY, maxY);
  }

  function constrainActiveFrame() {
    const [,, w, h] = tiles[active];
    constrainFrame(active, w * aspectRatio(), h);
  }

  function labelBounds(target, label, rect) {
    const size = Math.min(rect.w, rect.h) * .064;
    const font = label.style === 'serif' ? 'Georgia, serif' : 'system-ui, sans-serif';
    target.font = `700 ${size}px ${font}`;
    const measuredWidth = target.measureText(label.text).width;
    const w = Math.min(rect.w, measuredWidth + size);
    return { x: rect.x + label.x * rect.w, y: rect.y + label.y * rect.h, w, h: size * 1.5 };
  }

  function drawScene(target, width, height, showSelection) {
    target.clearRect(0, 0, width, height);
    target.fillStyle = '#fffaf4';
    target.fillRect(0, 0, width, height);
    photos.forEach((photo, i) => {
      const r = tileRect(i, width, height);
      const state = edits[i];
      target.save();
      target.beginPath();
      target.rect(r.x, r.y, r.w, r.h);
      target.clip();

      const frame = photoFrame(photo, state, r.w, r.h);
      target.save();
      target.translate(r.x + r.w / 2 + state.x * r.w, r.y + r.h / 2 + state.y * r.h);
      target.rotate(state.angle * Math.PI / 180);
      target.drawImage(photo, -frame.w / 2, -frame.h / 2, frame.w, frame.h);
      target.restore();

      state.strokes.forEach((stroke) => {
        const [x, y] = stroke.points[0];
        const lineWidth = Math.min(width, height) * stroke.width;
        target.beginPath();
        if (stroke.points.length === 1) {
          target.fillStyle = stroke.color;
          target.arc(r.x + x * r.w, r.y + y * r.h, lineWidth / 2, 0, Math.PI * 2);
          target.fill();
          return;
        }
        target.strokeStyle = stroke.color;
        target.lineWidth = lineWidth;
        target.lineCap = 'round';
        target.lineJoin = 'round';
        target.moveTo(r.x + x * r.w, r.y + y * r.h);
        for (let point = 1; point < stroke.points.length; point++) {
          const [px, py] = stroke.points[point];
          target.lineTo(r.x + px * r.w, r.y + py * r.h);
        }
        target.stroke();
      });

      state.labels.forEach((label, index) => {
        const { x, y, w, h } = labelBounds(target, label, r);
        if (label.style === 'box') {
          target.fillStyle = 'rgba(15, 32, 26, .86)';
          target.beginPath();
          if (target.roundRect) target.roundRect(x - w / 2, y - h / 2, w, h, h * .27);
          else target.rect(x - w / 2, y - h / 2, w, h);
          target.fill();
        }
        target.save();
        if (label.style !== 'box') {
          target.shadowColor = 'rgba(0, 0, 0, .8)';
          target.shadowBlur = h * .18;
          target.shadowOffsetY = h * .05;
        }
        target.fillStyle = label.color;
        target.textAlign = 'center';
        target.textBaseline = 'middle';
        target.fillText(label.text, x, y, w - h * .25);
        target.restore();
        if (showSelection && tool === 'text' && active === i && selectedLabel === index) {
          target.strokeStyle = '#fffaf4';
          target.lineWidth = Math.max(1, width * .003);
          target.strokeRect(x - w / 2, y - h / 2, w, h);
        }
      });
      target.restore();

      if (i < photos.length - 1) {
        target.strokeStyle = '#fffaf4';
        target.lineWidth = width * .009;
        target.strokeRect(r.x, r.y, r.w, r.h);
      }
      if (showSelection && i === active && photos.length > 1) {
        const inset = width * .006;
        target.strokeStyle = '#ff8da2';
        target.lineWidth = inset;
        target.strokeRect(r.x + inset, r.y + inset, r.w - 2 * inset, r.h - 2 * inset);
      }
    });
  }

  function render() {
    if (canvas.width && canvas.height) drawScene(ctx, canvas.width, canvas.height, true);
  }

  function resize() {
    const { paddingTop, paddingBottom, paddingLeft, paddingRight } = getComputedStyle(stage);
    const availableWidth = stage.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight);
    const availableHeight = stage.clientHeight - parseFloat(paddingTop) - parseFloat(paddingBottom);
    if (availableWidth <= 0 || availableHeight <= 0) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const aspect = aspectRatio();
    const displayWidth = Math.min(availableWidth, availableHeight * aspect);
    const displayHeight = displayWidth / aspect;
    canvas.style.width = `${displayWidth}px`;
    canvas.style.height = `${displayHeight}px`;
    canvas.width = Math.max(1, Math.round(displayWidth * dpr));
    canvas.height = Math.max(1, Math.round(displayHeight * dpr));
    render();
  }

  const viewport = window.visualViewport;
  function fitViewport() {
    if (!viewport) return;
    dialog.style.setProperty('--viewport-h', `${viewport.height}px`);
    dialog.style.setProperty('--viewport-top', `${viewport.offsetTop}px`);
  }

  let resolveEditor;
  const promise = new Promise((resolve) => { resolveEditor = resolve; });
  const resizeObserver = new ResizeObserver(resize);
  function finish(value) {
    if (finished) return;
    finished = true;
    resizeObserver.disconnect();
    viewport?.removeEventListener('resize', fitViewport);
    viewport?.removeEventListener('scroll', fitViewport);
    dialog.close();
    dialog.remove();
    if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
    resolveEditor(value);
  }

  if (thumbs) photos.forEach((_, i) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('aria-label', `Editar foto ${i + 1}`);
    const image = document.createElement('img');
    image.src = images[i];
    image.alt = '';
    button.append(image);
    button.addEventListener('click', () => {
      active = i;
      selectLabel(-1);
      render();
    });
    thumbs.append(button);
  });

  function setColor(color, mode) {
    if (mode === 'draw') {
      ink = color;
    } else {
      textColor = color;
      const label = edits[active].labels[selectedLabel];
      if (label && label.color !== color) {
        saveUndo();
        label.color = color;
      }
    }
    updateControls();
    render();
  }

  dialog.addEventListener('click', (event) => {
    const button = event.target.closest('button');
    if (!button || pointer) return;
    if (button.dataset.tool) {
      tool = button.dataset.tool;
      updateControls();
      render();
    }
    if (button.dataset.color) setColor(button.dataset.color, button.closest('[data-panel]').dataset.panel);
    if (button.dataset.width) {
      strokeWidth = Number(button.dataset.width);
      updateControls();
    }
    switch (button.dataset.action) {
      case 'cancel':
        finish(null);
        break;
      case 'undo':
        restoreUndo();
        break;
      case 'rotate':
        saveUndo();
        edits[active].angle = (edits[active].angle + 90) % 360;
        constrainActiveFrame();
        resize();
        break;
      case 'new-label':
        selectLabel(-1);
        textInput.focus();
        render();
        break;
      case 'remove-label':
        saveUndo();
        edits[active].labels.splice(selectedLabel, 1);
        selectLabel(-1);
        render();
        break;
      case 'save': {
        if (textInput.value.trim()) applyText();
        const out = document.createElement('canvas');
        if (photos.length === 1) {
          const aspect = aspectRatio();
          const [width, height] = singlePhotoDimensions();
          out.width = Math.max(1, Math.round(Math.min(width, height * aspect)));
          out.height = Math.max(1, Math.round(out.width / aspect));
        } else {
          out.width = 1200;
          out.height = 1500;
        }
        drawScene(out.getContext('2d'), out.width, out.height, false);
        finish(out.toDataURL('image/jpeg', .92));
        break;
      }
    }
  });

  dialog.querySelectorAll('input[type="color"]').forEach((input) => {
    input.addEventListener('change', () => setColor(input.value, input.closest('[data-panel]').dataset.panel));
  });
  textStyle.addEventListener('change', () => {
    const label = edits[active].labels[selectedLabel];
    if (!label || label.style === textStyle.value) return;
    saveUndo();
    label.style = textStyle.value;
    render();
  });
  function applyText() {
    const text = textInput.value.trim();
    if (!text) {
      textInput.focus();
      return;
    }
    const labels = edits[active].labels;
    const label = labels[selectedLabel];
    if (label) {
      if (label.text !== text) {
        saveUndo();
        label.text = text;
      }
    } else {
      saveUndo();
      labels.push({ text, x: .5, y: .77 - .12 * (labels.length % 5), color: textColor, style: textStyle.value });
      selectLabel(labels.length - 1);
    }
    textInput.blur();
    render();
  }
  textForm.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!pointer) applyText();
  });
  ratio?.addEventListener('change', () => {
    saveUndo();
    ratioChoice = ratio.value;
    constrainActiveFrame();
    resize();
  });
  zoom.addEventListener('input', () => {
    if (!zooming) saveUndo();
    zooming = true;
    edits[active].zoom = Number(zoom.value) / 100;
    zoomValue.textContent = `${zoom.value}%`;
    constrainActiveFrame();
    render();
  });
  ['change', 'blur', 'pointercancel'].forEach((event) => {
    zoom.addEventListener(event, () => { zooming = false; });
  });

  function canvasPoint(event) {
    const bounds = canvas.getBoundingClientRect();
    return [(event.clientX - bounds.left) / bounds.width, (event.clientY - bounds.top) / bounds.height];
  }

  canvas.addEventListener('pointerdown', (event) => {
    if (!event.isPrimary || event.button !== 0) return;
    const [x, y] = canvasPoint(event);
    const index = tiles.findIndex(([tx, ty, tw, th]) => x >= tx && x <= tx + tw && y >= ty && y <= ty + th);
    if (index < 0) return;
    if (active !== index) {
      active = index;
      selectLabel(-1);
    }
    const [tx, ty, tw, th] = tiles[index];
    const localX = (x - tx) / tw;
    const localY = (y - ty) / th;
    const state = edits[index];
    if (tool === 'text') {
      let hit = state.labels.length - 1;
      while (hit >= 0) {
        const box = labelBounds(ctx, state.labels[hit], tileRect(index));
        const padding = 8 * canvas.width / canvas.clientWidth;
        if (Math.abs(x * canvas.width - box.x) <= box.w / 2 + padding
          && Math.abs(y * canvas.height - box.y) <= box.h / 2 + padding) break;
        hit--;
      }
      if (hit !== selectedLabel) selectLabel(hit);
      render();
      if (hit < 0) return;
    }
    canvas.setPointerCapture(event.pointerId);
    pointer = { id: event.pointerId, index, tool, x: localX, y: localY, changed: false, label: selectedLabel };
    if (tool === 'draw') {
      saveUndo();
      const stroke = { color: ink, width: strokeWidth, points: [[localX, localY]] };
      state.strokes.push(stroke);
      pointer.stroke = stroke;
    }
    render();
  });

  canvas.addEventListener('pointermove', (event) => {
    if (pointer?.id !== event.pointerId) return;
    const [x, y] = canvasPoint(event);
    const [tx, ty, tw, th] = tiles[pointer.index];
    const localX = (x - tx) / tw;
    const localY = (y - ty) / th;
    const state = edits[pointer.index];
    if (pointer.tool === 'draw') {
      pointer.stroke.points.push([localX, localY]);
    } else {
      const deltaX = localX - pointer.x;
      const deltaY = localY - pointer.y;
      if (!pointer.changed && (deltaX || deltaY)) {
        saveUndo();
        pointer.changed = true;
      }
      if (pointer.tool === 'text') {
        const label = state.labels[pointer.label];
        const rect = tileRect(pointer.index);
        const box = labelBounds(ctx, label, rect);
        const marginX = Math.min(.5, box.w / rect.w / 2);
        const marginY = Math.min(.5, box.h / rect.h / 2);
        label.x = clamp(label.x + deltaX, marginX, 1 - marginX);
        label.y = clamp(label.y + deltaY, marginY, 1 - marginY);
      } else {
        state.x += deltaX;
        state.y += deltaY;
        constrainFrame(pointer.index, tw * aspectRatio(), th);
      }
    }
    pointer.x = localX;
    pointer.y = localY;
    render();
  });
  ['pointerup', 'pointercancel', 'lostpointercapture'].forEach((eventName) => {
    canvas.addEventListener(eventName, (event) => {
      if (pointer?.id === event.pointerId) pointer = null;
    });
  });

  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    finish(null);
  });
  dialog.addEventListener('keydown', (event) => {
    if (event.target === textInput) return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      restoreUndo();
    }
  });
  updateControls();
  dialog.showModal();
  fitViewport();
  viewport?.addEventListener('resize', fitViewport);
  viewport?.addEventListener('scroll', fitViewport);
  resizeObserver.observe(stage);
  return promise;
}

function getTiles(count) {
  if (count === 1) return [[0, 0, 1, 1]];
  if (count === 2) return [[0, 0, .5, 1], [.5, 0, .5, 1]];
  if (count === 3) return [[0, 0, 1, .5], [0, .5, .5, .5], [.5, .5, .5, .5]];
  const columns = count > 4 ? 3 : 2;
  const rows = Math.ceil(count / columns);
  return Array.from({ length: count }, (_, i) => [(i % columns) / columns, Math.floor(i / columns) / rows, 1 / columns, 1 / rows]);
}
