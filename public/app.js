import { openGiftCanvas, renderGiftCanvasPreview } from './gift-canvas.js';
import { createGiftDraftBackup, giftDraftBase } from './gift-draft-backup.js';
import { mountGiftOptionsDeck } from './gift-options-deck.js';
import { linkedGift, productCard } from './gift-product.js';
import { renderGiftDescription } from './gift-links.js';
import { createGiftAlert } from './gift-alert.js';
import { createIphoneReminder } from './iphone-reminder.js';
import { createGiftPhotoViewer } from './gift-photo-viewer.js';
import { createGiftReel, portraitSource } from './gift-reel.js';
import { celebrateDraw, stopDrawCelebration } from './draw-celebration.js';

const $ = (selector) => document.querySelector(selector);
const identityView = $('#identity-view');
const dashboardView = $('#dashboard-view');
const participantAvatar = $('#participant-avatar');
participantAvatar.addEventListener('load', () => { participantAvatar.hidden = false; });
participantAvatar.addEventListener('error', () => { participantAvatar.hidden = true; });
const wishesView = $('#wishes-view');
const drawView = $('#draw-view');
const participantsTrack = $('#participants');
const confirmParticipant = $('#confirm-participant');
const identityConfirm = $('#identity-confirm');
const identityConfirmYes = $('#identity-confirm-yes');
const identityConfirmNo = $('#identity-confirm-no');
const identityConfirmError = $('#identity-confirm-error');
const identityDeviceNotice = $('#identity-device-notice');
const identityDeviceEmail = $('#identity-device-email');
let pendingParticipant;
let checkingSession = true;
const wishForm = $('#wish-form');
const recordButton = $('#record-gift');
const recordLabel = $('#record-label');
const audioStatus = $('#gift-audio-status');
const audioTimer = document.createElement('p');
audioTimer.className = audioStatus.className;
audioTimer.setAttribute('role', 'timer');
audioStatus.after(audioTimer);
const recordingLimitMs = 60_000;
const removeAudio = $('#remove-gift-audio');
const galleryButton = $('#attach-gift-image');
const descriptionButton = $('#add-gift-description');
const descriptionField = $('#gift-description');
const descriptionPanel = $('#gift-description-panel');
const descriptionDone = $('#done-gift-description');
let descriptionOpen = false;
const canvasButton = $('#open-gift-canvas');
const saveButton = $('#save-wishes');
const revealButton = $('#reveal-button');
const reelElement = $('#gift-reel');
const giftReel = createGiftReel(reelElement);
const drawCard = reelElement.closest('.draw-card');
const showGiftPhoto = createGiftPhotoViewer($('#gift-photo-dialog'));
let participants = [];
let selectedParticipant = -1;
let dashboard;
let draft;
let drafts = [];
const draftBackup = createGiftDraftBackup();
let draftBase;
let canvasCheckpoint;
const maxOptions = 6;
let recorder;
let busy = false;
let editingCanvas = false;
const giftAlert = createGiftAlert({
  panel: $('#gift-alert'), button: $('#gift-alert-enable'), status: $('#gift-alert-status'),
  api, refresh: () => refreshRecipient({ force: true })
});
const iphoneReminder = createIphoneReminder({
  panel: $('#iphone-reminder'), button: $('#iphone-reminder-enable'), status: $('#iphone-reminder-status'),
  api, refresh: () => refreshRecipient({ force: true })
});

async function api(url, method = 'GET', body, extraHeaders) {
  const response = await fetch('/api' + url, {
    method,
    cache: url === '/participants' ? 'default' : 'no-store',
    headers: url === '/participants' ? undefined : {
      'X-Gift-Delivery': 'compact-v1',
      ...extraHeaders,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
  const data = await response.json();
  if (!response.ok) {
    const error = new Error(data.error || 'No pudimos completar la acción. Inténtalo de nuevo.');
    error.status = response.status;
    error.code = data.code;
    throw error;
  }
  return data;
}

function announce(message = '', type = 'error') {
  const status = $('#status');
  status.textContent = message;
  status.dataset.type = type;
  status.hidden = !message;
}

function hasContent(wish) {
  return Boolean(wish.text.trim() || wish.audio || wish.photos.length || wish.canvas?.layers.length);
}

function newGiftDraft() {
  return { id: crypto.randomUUID(), text: '', audio: null, photos: [], canvas: null };
}

function loadGiftDraft(wishes, activeId = draft?.id) {
  drafts = wishes.length ? structuredClone(wishes) : [newGiftDraft()];
  draft = drafts.find(({ id }) => id === activeId) || drafts[0];
  audioStatus.textContent = '';
  descriptionOpen = false;
  drawGiftDraft();
}

function saveDraftCheckpoint() {
  const scope = dashboard?.draftScope;
  const base = draftBase;
  if (!scope || !base || !draft) return;
  draftBackup.save({ scope, base, drafts, activeId: draft.id, canvasCheckpoint });
}

async function restoreDraftCheckpoint(saved) {
  if (!saved?.canvasCheckpoint) return;
  const { id, scene } = saved.canvasCheckpoint;
  const option = saved.drafts.find(draft => draft.id === id);
  if (!option) return;
  try {
    const preview = await renderGiftCanvasPreview(scene);
    option.canvas = scene;
    option.photos = preview ? [preview] : [];
  } catch {
    // If a cached asset is unreadable, keep the earlier committed option.
  }
}

const deck = mountGiftOptionsDeck($('#gift-options'), {
  onSelect(id) {
    if (busy || recorder || editingCanvas) return;
    const option = drafts.find((item) => item.id === id);
    if (!option || option === draft) return;
    draft = option;
    descriptionOpen = false;
    audioStatus.textContent = '';
    announce();
    drawGiftDraft();
  },
  onAdd() {
    if (busy || recorder || editingCanvas || drafts.length >= maxOptions) return;
    draft = newGiftDraft();
    drafts.push(draft);
    saveDraftCheckpoint();
    descriptionOpen = false;
    audioStatus.textContent = '';
    announce();
    drawGiftDraft();
  },
  onRemove(id) {
    if (busy || recorder || editingCanvas) return;
    const index = drafts.findIndex((item) => item.id === id);
    if (index < 0 || drafts.length < 2) return;
    if (hasContent(drafts[index]) && !window.confirm('¿Quitar esta opción de regalo de tu pedido?')) return;
    drafts.splice(index, 1);
    if (draft.id === id) draft = drafts[Math.min(index, drafts.length - 1)];
    saveDraftCheckpoint();
    descriptionOpen = false;
    audioStatus.textContent = '';
    announce();
    drawGiftDraft();
  }
});

function renderGiftOptions() {
  deck.render({
    options: drafts.map(({ id, photos, audio }) => ({ id, previewUrl: photos[0], hasAudio: Boolean(audio) })),
    activeId: draft?.id,
    maxOptions,
    disabled: busy || Boolean(recorder) || editingCanvas
  });
}

function renderDescription() {
  descriptionField.value = draft?.text || '';
  descriptionPanel.hidden = !descriptionOpen;
  descriptionButton.setAttribute('aria-expanded', String(descriptionOpen));
  const text = draft?.text.trim() || '';
  descriptionButton.querySelector('span').textContent = text ? 'Editar texto o enlaces' : 'Añadir texto o enlaces';
  const summary = $('#gift-description-preview');
  summary.hidden = descriptionOpen || !text;
  renderGiftDescription($('#gift-description-summary'), text);
}

// Bind playback to the option, not just its bytes: two options may share a recording.
function syncNote(player, owner, src) {
  if (player.dataset.noteOwner === owner && player.getAttribute('src') === src) return;
  player.pause();
  player.dataset.noteOwner = owner;
  if (src) player.setAttribute('src', src);
  else player.removeAttribute('src');
  player.load();
}

function drawGiftDraft() {
  renderDescription();
  const audio = $('#gift-audio-preview');
  const note = draft?.audio;
  syncNote(audio, draft?.id || '', note || null);
  $('#gift-audio').hidden = !note;
  renderGiftOptions();
}

function buildParticipantPicker() {
  const options = participants.map(({ name }, index) => {
    const option = document.createElement('div');
    option.className = 'participant-option';
    option.id = 'participant-option-' + index;
    option.setAttribute('role', 'option');
    option.setAttribute('aria-selected', 'false');
    option.title = name;
    const label = document.createElement('span');
    label.className = 'participant-text';
    label.textContent = name;
    option.append(label);
    option.addEventListener('click', () => {
      centerParticipant(index);
      participantsTrack.focus({ preventScroll: true });
    });
    return option;
  });
  participantsTrack.replaceChildren(...options);
  $('.participant-picker').hidden = !options.length;
  if (options.length) centerParticipant(0);
}

function highlightParticipant(index) {
  const option = participantsTrack.children[index];
  if (!option || selectedParticipant === index) return;
  participantsTrack.children[selectedParticipant]?.setAttribute('aria-selected', 'false');
  selectedParticipant = index;
  option.setAttribute('aria-selected', 'true');
  participantsTrack.setAttribute('aria-activedescendant', option.id);
  confirmParticipant.setAttribute('aria-label', 'Continuar como ' + participants[index].name);
  confirmParticipant.disabled = busy || checkingSession;
}

function centerParticipant(index) {
  const option = participantsTrack.children[index];
  if (!option) return;
  const top = option.offsetTop - participantsTrack.firstElementChild.offsetTop;
  participantsTrack.scrollTo({ top, behavior: 'instant' });
  highlightParticipant(index);
}

function updateParticipantSelection() {
  const rowHeight = participantsTrack.firstElementChild?.getBoundingClientRect().height;
  if (!rowHeight) return;
  const index = Math.round(participantsTrack.scrollTop / rowHeight);
  highlightParticipant(Math.max(0, Math.min(index, participants.length - 1)));
}

participantsTrack.addEventListener('scroll', updateParticipantSelection, { passive: true });
participantsTrack.addEventListener('keydown', (event) => {
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  const destinations = {
    ArrowUp: selectedParticipant - 1,
    ArrowDown: selectedParticipant + 1,
    Home: 0,
    End: participants.length - 1
  };
  if (Object.hasOwn(destinations, event.key)) {
    event.preventDefault();
    centerParticipant(destinations[event.key]);
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    confirmParticipant.click();
  }
});

function setIdentityDeviceNotice(show) {
  $('#identity-confirm-question').hidden = show;
  $('#identity-device-title').hidden = !show;
  $('#identity-confirm-warning').textContent = show
    ? 'Introduce tu correo para continuar desde este dispositivo.'
    : 'No lo podrás cambiar después.';
  identityDeviceNotice.hidden = !show;
  identityDeviceEmail.value = '';
  identityDeviceEmail.required = show;
  identityConfirmYes.textContent = show ? 'Continuar' : 'Sí';
  identityConfirmNo.textContent = show ? 'Volver' : 'No, volver';
}

confirmParticipant.addEventListener('click', () => {
  updateParticipantSelection();
  const participant = participants[selectedParticipant];
  if (busy || checkingSession || dashboard || !participant || identityConfirm.open) return;
  pendingParticipant = participant;
  setIdentityDeviceNotice(false);
  $('#identity-confirm-name').textContent = participant.name;
  identityConfirmError.textContent = '';
  identityConfirmError.hidden = true;
  identityConfirm.showModal();
});

identityConfirmNo.addEventListener('click', () => identityConfirm.close());
identityConfirm.addEventListener('cancel', (event) => {
  if (busy) event.preventDefault();
});
identityConfirm.addEventListener('close', () => {
  if (identityConfirm.open) return;
  pendingParticipant = undefined;
  setIdentityDeviceNotice(false);
  if (!dashboard) confirmParticipant.focus({ preventScroll: true });
});

identityConfirm.querySelector('form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (busy || !identityConfirm.open || !pendingParticipant) return;
  busy = true;
  identityConfirmYes.disabled = true;
  identityConfirmNo.disabled = true;
  identityConfirmError.hidden = true;
  identityConfirm.setAttribute('aria-busy', 'true');
  announce();
  // This field is a deterrent only. Clear it; the request carries just a boolean.
  const acknowledged = !identityDeviceNotice.hidden;
  identityDeviceEmail.value = '';
  try {
    const data = await api('/session', 'POST', {
      participantId: pendingParticipant.id,
      ...(acknowledged ? { acknowledgeDeviceNotice: true } : {})
    });
    identityConfirm.close();
    await showDashboard(data);
  } catch (error) {
    if (error.code === 'DEVICE_NOTICE') {
      setIdentityDeviceNotice(true);
    } else {
      identityConfirmError.textContent = error.message;
      identityConfirmError.hidden = false;
    }
  } finally {
    announceBusy(false);
    identityConfirmYes.disabled = false;
    identityConfirmNo.disabled = false;
    identityConfirm.removeAttribute('aria-busy');
    if (identityConfirm.open) (identityDeviceNotice.hidden ? identityConfirmYes : identityDeviceEmail).focus();
  }
});

async function showDashboard(data) {
  draftBase = await giftDraftBase(data.wishes);
  const saved = await draftBackup.read(data.draftScope, draftBase);
  await restoreDraftCheckpoint(saved);
  const step = !saved && (data.recipient || data.wishes.some(hasContent)) ? 'draw' : 'wishes';
  if (step === 'draw') await giftReel.waitForPortraits();
  dashboard = data;
  canvasCheckpoint = undefined;
  loadGiftDraft(saved?.drafts ?? data.wishes, saved?.activeId);
  identityView.hidden = true;
  dashboardView.hidden = false;
  $('#participant-name').textContent = data.participant.name;
  $('#participant-avatar-initial').textContent = Array.from(data.participant.name.trim())[0]?.toLocaleUpperCase('es') ?? '';
  const portrait = portraitSource(data.participant);
  if (participantAvatar.getAttribute('src') !== portrait) {
    participantAvatar.hidden = true;
    if (portrait) {
      participantAvatar.src = portrait;
      if (participantAvatar.complete && participantAvatar.naturalWidth) participantAvatar.hidden = false;
    } else participantAvatar.removeAttribute('src');
  }
  giftReel.show(data.recipient);
  showResult();
  showStep(step);
}

function showStep(step) {
  if (step !== 'draw') stopDrawCelebration(drawCard);
  recipientDetailTransition?.skipTransition();
  $(step === 'wishes' ? '#recipient-audio-player' : '#gift-audio-preview').pause();
  dashboardView.dataset.step = step;
  wishesView.hidden = step !== 'wishes';
  drawView.hidden = step !== 'draw';
  syncRecipientTimer();
  window.scrollTo(0, 0);
  $(step === 'draw' ? '#draw-heading' : '#wish-heading').focus({ preventScroll: true });
}

function announceBusy(active) {
  busy = active;
  const editing = active || Boolean(recorder) || editingCanvas;
  saveButton.disabled = editing;
  galleryButton.disabled = editing;
  descriptionButton.disabled = editing;
  descriptionField.disabled = editing;
  descriptionDone.disabled = editing;
  canvasButton.disabled = editing;
  removeAudio.disabled = editing;
  recordButton.disabled = active || editingCanvas || Boolean(recorder && recorder.media?.state !== 'recording');
  $('#edit-wishes').disabled = active;
  revealButton.disabled = active || !dashboard?.wishes?.some(hasContent) || Boolean(dashboard.recipient);
  renderGiftOptions();
}

function initialGiftScene(option) {
  if (option.canvas) return structuredClone(option.canvas);
  const layers = option.photos.map((src) => ({ type: 'image', src }));
  const columns = layers.length <= 2 ? 1 : Math.ceil(Math.sqrt(layers.length));
  const rows = Math.ceil(layers.length / columns);
  return { layers: layers.map((layer, index) => ({
    ...layer, x: ((index % columns) + .5) / columns,
    y: (Math.floor(index / columns) + .5) / rows,
    scale: Math.min(1, 1.65 / Math.max(columns, rows)), rotation: 0
  })) };
}

async function editGiftCanvas(origin, files = []) {
  if (busy || recorder || editingCanvas) return;
  if (files.length > 10) {
    announce('Puedes añadir hasta 10 fotos a la vez.');
    return;
  }
  $('#gift-audio-preview').pause();
  editingCanvas = true;
  announce();
  announceBusy(busy);
  try {
    const photos = await Promise.allSettled(files.map(normalizePhoto));
    const images = photos.flatMap(result => result.status === 'fulfilled' ? [result.value] : []);
    const failedImages = images.length < files.length;
    if (files.length && !images.length) {
      announce('No pudimos abrir las fotos. Prueba con una imagen JPG, PNG o WebP.');
      return;
    }
    const scene = initialGiftScene(draft);
    const result = await openGiftCanvas(scene, {
      images, audio: draft.audio,
      onCheckpoint(updatedScene) {
        canvasCheckpoint = { id: draft.id, scene: updatedScene };
        saveDraftCheckpoint();
      }
    });
    if (result) {
      canvasCheckpoint = undefined;
      draft.canvas = result.scene;
      draft.photos = result.preview && result.scene.layers.length ? [result.preview] : [];
      saveDraftCheckpoint();
      drawGiftDraft();
    }
    if (failedImages) announce('Alguna foto no se pudo abrir. Prueba con una imagen JPG, PNG o WebP.');
  } catch {
    announce('No pudimos abrir el editor. Inténtalo de nuevo.');
  } finally {
    editingCanvas = false;
    announceBusy(busy);
    origin.focus({ preventScroll: true });
  }
}

function asDataURL(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

async function resizePhoto(src, maxEdge, quality) {
  const image = new Image();
  image.src = src;
  await image.decode();
  const scale = Math.min(1, maxEdge / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const context = canvas.getContext('2d');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', quality);
}

async function normalizePhoto(file) {
  const url = URL.createObjectURL(file);
  try {
    return await resizePhoto(url, 1200, 0.78);
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function fitWishes(wishes) {
  const compact = structuredClone(wishes);
  for (const wish of compact) {
    for (const layer of wish.canvas?.layers ?? []) {
      if (layer.type === 'stroke') {
        layer.points = layer.points.map((point) => point.map((value) => Math.round(value * 10_000) / 10_000));
      }
    }
  }

  const fits = () => new Blob([JSON.stringify(compact)]).size <= 1_900_000;
  if (fits()) return compact;

  // Keep the original in the draft until the compressed version is saved successfully.
  const images = new Map();
  for (const wish of compact) {
    for (const [index, src] of wish.photos.entries()) {
      if (!images.has(src)) images.set(src, []);
      images.get(src).push((image) => { wish.photos[index] = image; });
    }
    for (const layer of wish.canvas?.layers ?? []) {
      if (layer.type !== 'image') continue;
      if (!images.has(layer.src)) images.set(layer.src, []);
      images.get(layer.src).push((image) => { layer.src = image; });
    }
  }

  for (const [maxEdge, quality] of [[900, 0.72], [680, 0.60], [480, 0.50]]) {
    for (const [original, replace] of images) {
      const smaller = await resizePhoto(original, maxEdge, quality);
      replace.forEach((setSource) => setSource(smaller.length < original.length ? smaller : original));
    }
    if (fits()) return compact;
  }

  throw new Error('El pedido es muy grande. Quita alguna foto o acorta la nota de voz.');
}

async function recordAudio() {
  if (busy || editingCanvas) return;
  if (recorder) {
    if (recorder.media?.state === 'recording') {
      recorder.media.stop();
    }
    return;
  }
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
    audioStatus.textContent = 'La grabación requiere un navegador compatible y una conexión segura.';
    return;
  }
  let stream;
  let clock;
  const clearRecordingClock = () => {
    clearInterval(clock);
    audioTimer.textContent = '';
  };
  recorder = {};
  announceBusy(busy);
  audioStatus.textContent = 'Esperando permiso del micrófono…';
  try {
    $('#gift-audio-preview').pause();
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const media = new MediaRecorder(stream, { audioBitsPerSecond: 48_000 });
    recorder.media = media;
    const chunks = [];
    let timeout;
    media.addEventListener('dataavailable', ({ data }) => {
      if (data.size) chunks.push(data);
    });
    media.addEventListener('stop', async () => {
      clearTimeout(timeout);
      clearRecordingClock();
      announceBusy(busy);
      stream.getTracks().forEach((track) => track.stop());
      recordLabel.textContent = 'Grabar nota de voz';
      try {
        if (!chunks.length) throw new Error();
        const audio = new Blob(chunks, { type: (media.mimeType || chunks[0].type || 'audio/webm').split(';')[0] });
        draft.audio = await asDataURL(audio);
        saveDraftCheckpoint();
        drawGiftDraft();
        audioStatus.textContent = 'Nota lista para guardar.';
      } catch {
        audioStatus.textContent = 'No pudimos guardar la grabación.';
      } finally {
        recorder = null;
        announceBusy(busy);
        recordButton.focus({ preventScroll: true });
      }
    });
    media.addEventListener('error', () => {
      clearTimeout(timeout);
      clearRecordingClock();
      stream.getTracks().forEach((track) => track.stop());
      recorder = null;
      recordLabel.textContent = 'Grabar nota de voz';
      audioStatus.textContent = 'La grabación se interrumpió.';
      announceBusy(busy);
    }, { once: true });
    media.start();
    announceBusy(busy);
    recordButton.focus({ preventScroll: true });
    recordLabel.textContent = 'Detener grabación';
    audioStatus.textContent = '';
    const startedAt = performance.now();
    const elapsedLabel = (seconds) =>
      Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
    const limitSeconds = recordingLimitMs / 1000;
    const updateRecordingClock = () => {
      const seconds = Math.min(limitSeconds, Math.floor((performance.now() - startedAt) / 1000));
      const label = 'Grabando… ' + elapsedLabel(seconds) + ' / ' + elapsedLabel(limitSeconds);
      if (audioTimer.textContent !== label) audioTimer.textContent = label;
    };
    updateRecordingClock();
    clock = setInterval(updateRecordingClock, 250);
    timeout = setTimeout(() => {
      if (media.state === 'recording') media.stop();
    }, recordingLimitMs);
  } catch {
    clearRecordingClock();
    stream?.getTracks().forEach((track) => track.stop());
    recorder = null;
    audioStatus.textContent = 'No pudimos usar el micrófono. Revisa el permiso del navegador.';
    announceBusy(busy);
    recordButton.focus({ preventScroll: true });
  }
}

function showResult({ celebrate = false } = {}) {
  const hint = $('#roulette-hint');
  const result = $('#recipient-result');
  const recipient = dashboard.recipient;
  result.hidden = !recipient;
  revealButton.hidden = Boolean(recipient);
  announceBusy(busy);
  hint.hidden = true;
  $('#draw-person').textContent = dashboard.participant.name;
  const name = $('#recipient-name');
  const changedName = name.textContent !== recipient?.name;
  name.textContent = recipient?.name || '•••••';
  name.dataset.hiddenName = String(!recipient);
  if (recipient) name.removeAttribute('aria-label');
  else name.setAttribute('aria-label', 'por revelar');
  if (changedName) name.classList.toggle('draw-name-revealed', celebrate && Boolean(recipient));
  if (recipient?.id !== recipientDeckOwner) {
    recipientDeckOwner = recipient?.id;
    recipientOptionIndex = 0;
  }
  renderRecipientOption();
  syncRecipientTimer();
}

let recipientDeckOwner;
let recipientOptionIndex = 0;
let recipientDetailTransition;
let shownRecipientDetail;

function selectRecipientOption(id) {
  const current = dashboard?.recipient;
  const index = Number(id);
  if (!current?.wishes[index] || index === recipientOptionIndex) return;
  recipientOptionIndex = index;
  recipientDetailTransition?.skipTransition();
  const apply = () => {
    if (dashboard?.recipient?.id === current.id && recipientOptionIndex === index) renderRecipientOption();
  };
  if (!document.startViewTransition || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    apply();
    return;
  }
  // Stop the previous option immediately; only the visual snapshot crossfades.
  $('#recipient-audio-player').pause();
  document.documentElement.classList.add('recipient-detail-transition');
  const transition = document.startViewTransition(apply);
  transition.ready.catch(() => {}); // Skipping a stale snapshot rejects ready, not the update.
  recipientDetailTransition = transition;
  transition.finished.then(clear, clear);
  function clear() {
    if (recipientDetailTransition !== transition) return;
    recipientDetailTransition = undefined;
    document.documentElement.classList.remove('recipient-detail-transition');
  }
}

const recipientDeck = mountGiftOptionsDeck($('#recipient-options-deck'), {
  onSelect: selectRecipientOption,
  onOpen(id) {
    const wish = dashboard?.recipient?.wishes[Number(id)];
    const linked = linkedGift(wish);
    if (linked?.product.photo) return showGiftPhoto(linked.product.photo, linked.product.title || linked.host);
    if (wish?.photos[0]) showGiftPhoto(wish.photos[0], wish.canvasText || 'Imagen de la opción ' + (Number(id) + 1));
  }
});

const recipientAudioLabel = $('#recipient-audio-note .recipient-audio-pill');
const recipientAudioStart = document.createElement('button');
recipientAudioStart.type = 'button';
recipientAudioStart.className = 'recipient-audio-pill';
recipientAudioStart.textContent = '▶ Escuchar nota de voz';
recipientAudioStart.hidden = true;
recipientAudioLabel.after(recipientAudioStart);
let recipientNoteSource = null;
let recipientNoteOwner = '';

recipientAudioStart.addEventListener('click', () => {
  if (!recipientNoteSource || recipientAudioStart.hidden) return;
  const player = $('#recipient-audio-player');
  syncNote(player, recipientNoteOwner, recipientNoteSource);
  recipientAudioStart.hidden = true;
  recipientAudioLabel.hidden = false;
  player.hidden = false;
  player.focus();
  player.play().catch(() => {});
});

function renderRecipientOption() {
  const recipient = dashboard?.recipient;
  const options = recipient?.wishes ?? [];
  giftAlert.render(dashboard?.participant, recipient);
  iphoneReminder.render(dashboard?.participant, recipient);
  const title = $('#recipient-options-title');
  const copy = options.length === 1 ? 'Esta es su única opción' : 'Estas son sus opciones:';
  title.hidden = options.length === 0;
  if (!title.hidden && title.textContent !== copy) title.textContent = copy;
  const details = $('#recipient-wishes');
  const note = $('#recipient-audio-note');
  const audio = $('#recipient-audio-player');
  recipientOptionIndex = Math.min(recipientOptionIndex, Math.max(0, options.length - 1));
  const wish = options[recipientOptionIndex];
  note.hidden = !wish?.audio;
  const owner = wish ? recipient.id + ':' + wish.id : '';
  const source = wish?.audio || null;
  if (owner !== recipientNoteOwner || source !== recipientNoteSource) {
    recipientNoteOwner = owner;
    recipientNoteSource = source;
    const onDemand = source?.startsWith('/api/dashboard?view=media&') ?? false;
    syncNote(audio, owner, onDemand ? null : source);
    recipientAudioStart.hidden = !onDemand;
    recipientAudioLabel.hidden = onDemand;
    audio.hidden = onDemand;
  }
  recipientDeck.render({
    options: options.map((item, index) => {
      const link = linkedGift(item);
      return { id: String(index), previewUrl: item.photos[0] || link?.product.photo, hasAudio: Boolean(item.audio),
        store: link?.host, detail: link && productCard(link) };
    }),
    activeId: String(recipientOptionIndex),
    readOnly: true
  });
  // Don't rebuild or animate the active detail when only a different option changed in the background.
  const previous = shownRecipientDetail;
  shownRecipientDetail = { recipientId: recipient?.id, index: recipientOptionIndex, wish };
  if (previous && previous.recipientId === recipient?.id && previous.index === recipientOptionIndex) {
    if (previous.wish === wish || (previous.wish && wish &&
        previous.wish.id === wish.id && previous.wish.text === wish.text &&
        previous.wish.photos.length === wish.photos.length &&
        previous.wish.photos.every((photo, index) => photo === wish.photos[index]))) return;
  }
  const focused = details.contains(document.activeElement);
  details.replaceChildren();
  if (focused) $('#recipient-options-deck button[aria-pressed="true"]')?.focus({ preventScroll: true });
  if (!recipient) return;
  if (!wish) {
    const pending = document.createElement('p');
    pending.className = 'pending-wish';
    pending.textContent = recipient.name + ' aún no ha elegido su regalo. Puedes volver a consultar su pedido más tarde.';
    details.append(pending);
    return;
  }

  const item = document.createElement('article');
  item.className = 'recipient-wish';
  item.setAttribute('aria-label', 'Detalle de la opción ' + (recipientOptionIndex + 1));
  for (const [index, photo] of wish.photos.slice(1).entries()) {
    const alt = 'Foto ' + (index + 2) + ' de la opción ' + (recipientOptionIndex + 1);
    const image = document.createElement('img');
    image.loading = 'lazy';
    image.src = photo;
    image.alt = alt;
    const control = document.createElement('button');
    control.className = 'recipient-photo-button';
    control.type = 'button';
    control.setAttribute('aria-label', 'Ampliar ' + alt.toLowerCase());
    control.append(image);
    control.addEventListener('click', () => showGiftPhoto(photo, alt));
    item.append(control);
  }
  const link = linkedGift(wish);
  const noteText = link ? link.note : wish.text;
  if (noteText) {
    const box = document.createElement('div');
    box.className = 'wish-description';
    const label = document.createElement('p');
    label.className = 'wish-description-label';
    label.textContent = link ? 'Nota de ' + recipient.name : 'Texto y enlaces';
    const content = document.createElement('p');
    renderGiftDescription(content, noteText);
    box.append(label, content);
    item.append(box);
  }
  details.append(item);
}

recordButton.addEventListener('click', recordAudio);

removeAudio.addEventListener('click', () => {
  draft.audio = null;
  saveDraftCheckpoint();
  audioStatus.textContent = '';
  drawGiftDraft();
  recordButton.focus();
});

canvasButton.addEventListener('click', () => editGiftCanvas(canvasButton));

const galleryInput = $('#gift-gallery');
galleryButton.addEventListener('click', () => galleryInput.click());
galleryInput.addEventListener('change', () => {
  const files = Array.from(galleryInput.files);
  galleryInput.value = '';
  if (files.length) editGiftCanvas(galleryButton, files);
});

descriptionButton.addEventListener('click', () => {
  if (!draft || busy || recorder || editingCanvas) return;
  descriptionOpen = !descriptionOpen;
  renderDescription();
  if (descriptionOpen) descriptionField.focus();
});
descriptionDone.addEventListener('click', () => {
  descriptionOpen = false;
  renderDescription();
  descriptionButton.focus();
});
descriptionField.addEventListener('input', () => {
  if (!draft) return;
  draft.text = descriptionField.value;
  saveDraftCheckpoint();
});

wishForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (busy || recorder || editingCanvas) return;
  const wishes = drafts.filter(hasContent);
  if (!wishes.length && !dashboard.recipient) {
    announce('Añade texto, una imagen o una nota de voz para continuar.');
    canvasButton.focus();
    return;
  }
  announce();
  announceBusy(true);
  try {
    const scope = dashboard.draftScope;
    dashboard = await api('/wishes', 'PUT', { wishes: await fitWishes(wishes) });
    draftBackup.clear(scope, draftBase);
    draftBase = await giftDraftBase(dashboard.wishes);
    loadGiftDraft(dashboard.wishes);
    await giftReel.waitForPortraits();
    showResult();
    showStep('draw');
  } catch (error) {
    announce(error.message);
  } finally {
    announceBusy(false);
  }
});

$('#edit-wishes').addEventListener('click', () => {
  if (busy) return;
  announce();
  showStep('wishes');
});

revealButton.addEventListener('click', async () => {
  if (busy || !dashboard) return;
  announce();
  announceBusy(true);
  const hint = $('#roulette-hint');
  hint.textContent = 'Preparando el sorteo…';
  hint.hidden = false;
  try {
    const [result] = await Promise.all([api('/reveal', 'POST'), giftReel.waitForPortraits()]);
    const motion = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    hint.textContent = 'La ruleta está girando…';
    await giftReel.spinTo(result.recipient, { motion });
    dashboard = result;
    showResult({ celebrate: motion });
    if (motion) celebrateDraw(drawCard, reelElement);
    const heading = $('#draw-heading');
    heading.focus({ preventScroll: true });
    heading.scrollIntoView({ block: 'nearest', behavior: motion ? 'smooth' : 'instant' });
  } catch (error) {
    hint.hidden = true;
    giftReel.show(dashboard.recipient);
    announce(error.message);
  } finally {
    announceBusy(false);
    if (!dashboard.recipient) revealButton.focus({ preventScroll: true });
  }
});

const recipientPollMs = 15 * 60_000;
let refreshInFlight = false;
let lastRecipientRefresh = -Infinity;
let recipientTimer;
let queuedReadySignal = false;

function syncRecipientTimer() {
  clearTimeout(recipientTimer);
  recipientTimer = undefined;
  if (!document.hidden && !drawView.hidden && dashboard?.recipient && !dashboard.recipient.wishes.length) {
    recipientTimer = setTimeout(() => {
      recipientTimer = undefined;
      void refreshRecipient();
    }, recipientPollMs);
  }
}

async function refreshRecipient({ force = false, resume = false } = {}) {
  const current = dashboard;
  if (busy || document.hidden || !current?.recipient || (!force && drawView.hidden)) {
    if (!recipientTimer) syncRecipientTimer();
    return;
  }
  if (refreshInFlight) {
    if (force) queuedReadySignal = true;
    return;
  }
  const now = performance.now();
  if (!force && now - lastRecipientRefresh < (resume ? 15_000 : recipientPollMs - 250)) {
    if (!recipientTimer) syncRecipientTimer();
    return;
  }
  lastRecipientRefresh = now;
  refreshInFlight = true;
  try {
    const query = new URLSearchParams({ view: 'recipient' });
    if (current.revision) query.set('rev', current.revision);
    const headers = current.validator ? { 'X-Gift-Validator': current.validator } : undefined;
    const latest = await api('/dashboard?' + query, 'GET', undefined, headers);
    if (dashboard !== current || busy) return;
    if (latest.unchanged) {
      if (latest.validator) dashboard = { ...current, validator: latest.validator };
    } else if (latest.recipient?.id === current.recipient.id) {
      dashboard = { ...current, recipient: latest.recipient, revision: latest.revision, validator: latest.validator };
      showResult();
    }
  } catch {
    // Returning to the app or the next pending check can retry.
  } finally {
    refreshInFlight = false;
    syncRecipientTimer();
    const retryReady = queuedReadySignal && !force && dashboard?.recipient?.wishes.length === 0;
    queuedReadySignal = false;
    if (retryReady) void refreshRecipient({ force: true });
  }
}

async function start() {
  try {
    ({ participants } = await api('/participants'));
    giftReel.setParticipants(participants);
    buildParticipantPicker();
    try {
      const remembered = await api('/dashboard');
      if (!busy) await showDashboard(remembered);
    } catch (error) {
      if (error.status !== 401) throw error;
    }
    checkingSession = false;
    confirmParticipant.disabled = Boolean(dashboard) || selectedParticipant < 0;
    document.addEventListener('visibilitychange', () => {
      syncRecipientTimer();
      if (!document.hidden) void refreshRecipient({ resume: true });
    });
  } catch (error) {
    announce(error.message);
  }
}

start();
