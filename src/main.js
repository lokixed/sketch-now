import QRCode from 'qrcode';
import { createCanvasRenderer } from './canvas.js';
import { connectToRoom } from './collaboration.js';
import { PALM_CONTACT_SIZE } from './pointer.js';
import { createPadSecret, hostStylusPad } from './stylus-link.js';

const elements = {
  canvas: document.querySelector('#drawing-canvas'),
  roomInput: document.querySelector('#room-input'),
  qrButton: document.querySelector('#qr-button'),
  qrDialog: document.querySelector('#qr-dialog'),
  qrCanvas: document.querySelector('#qr-canvas'),
  qrRoomCode: document.querySelector('#qr-room-code'),
  qrCloseButton: document.querySelector('#qr-close-button'),
  stylusButton: document.querySelector('#stylus-button'),
  stylusDialog: document.querySelector('#stylus-dialog'),
  clearDialog: document.querySelector('#clear-dialog'),
  stylusQrCanvas: document.querySelector('#stylus-qr-canvas'),
  stylusStatus: document.querySelector('#stylus-status'),
  stylusLocalWarning: document.querySelector('#stylus-local-warning'),
  stylusDisconnectButton: document.querySelector('#stylus-disconnect-button'),
  stylusCloseButton: document.querySelector('#stylus-close-button'),
  joinButton: document.querySelector('#join-button'),
  copyButton: document.querySelector('#copy-button'),
  connectionStatus: document.querySelector('#connection-status'),
  retryButton: document.querySelector('#retry-button'),
  connectionLabel: document.querySelector('#connection-label'),
  participantLabel: document.querySelector('#participant-label'),
  canvasRoomLabel: document.querySelector('#canvas-room-label'),
  colorInputs: Array.from(document.querySelectorAll('input[type="color"]')),
  sizeInputs: Array.from(document.querySelectorAll('.size-slider')),
  sizeValues: Array.from(document.querySelectorAll('.size-value')),
  swatches: Array.from(document.querySelectorAll('.swatch')),
  undoButton: document.querySelector('#undo-button'),
  fullscreenUndoButton: document.querySelector('#fullscreen-undo-button'),
  redoButton: document.querySelector('#redo-button'),
  fullscreenRedoButton: document.querySelector('#fullscreen-redo-button'),
  brushCursor: document.querySelector('#brush-cursor'),
  remoteCursors: document.querySelector('#remote-cursors'),
  menus: Array.from(document.querySelectorAll('details')),
  downloadButton: document.querySelector('#download-button'),
  fullscreenDownloadButton: document.querySelector('#fullscreen-download-button'),
  clearButton: document.querySelector('#clear-button'),
  undoClearButton: document.querySelector('#undo-clear-button'),
  fullscreenUndoClearButton: document.querySelector('#fullscreen-undo-clear-button'),
  fullscreenClearButton: document.querySelector('#fullscreen-clear-button'),
  fullscreenMoreMenu: document.querySelector('#fullscreen-more-menu'),
  canvasCard: document.querySelector('.canvas-card'),
  eraserButton: document.querySelector('#eraser-button'),
  fullscreenButton: document.querySelector('#fullscreen-button'),
  themeToggle: document.querySelector('#theme-toggle'),
  toast: document.querySelector('#toast')
};

const renderer = createCanvasRenderer(elements.canvas);
let connection = null;
let currentRoomId = '';
const THEME_COLORS = {
  light: { paper: '#ffffff', ink: '#222222' },
  dark: { paper: '#212121', ink: '#f2f2f0' }
};
let themeColors = THEME_COLORS.light;
let selectedColor = 'ink';
let drawingStrokeId = null;
let drawingPointerId = null;
let drawingPointerType = null;
// Once a stylus is seen, touch stops drawing until the page is reloaded.
let stylusSeen = false;
let touchBlockedNoticeShown = false;
let queuedPoints = [];
let frameRequest = 0;
let toastTimer = null;
let joining = false;
let eraserSelected = false;
let hoverPoint = null;
let pendingCursor;
let cursorTimer = null;
let stylusPad = null;
let stylusPadSecret = '';
let stylusPadCount = 0;
let padStateQueued = false;
const remoteCursors = new Map();

// Peers reject larger batches of points.
const MAX_POINTS_PER_MESSAGE = 200;
const CURSOR_INTERVAL_MS = 50;

function getInitialTheme() {
  const savedTheme = localStorage.getItem('open-canvas-theme');
  if (savedTheme === 'light' || savedTheme === 'dark') return savedTheme;
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  themeColors = THEME_COLORS[theme];
  for (const swatch of elements.swatches) {
    if (!swatch.dataset.lightColor) continue;
    const color = theme === 'dark' ? swatch.dataset.darkColor : swatch.dataset.lightColor;
    const label = theme === 'dark' ? swatch.dataset.darkLabel : swatch.dataset.lightLabel;
    swatch.style.setProperty('--swatch', color);
    swatch.setAttribute('aria-label', label);
    swatch.title = label;
  }
  updateSelectedColor(selectedColor);
  elements.themeToggle.setAttribute('aria-label', `Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`);
  elements.themeToggle.title = `Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#1c1c1c' : '#f7f7f5');
  renderer.setTheme(themeColors);
}

applyTheme(getInitialTheme());

elements.themeToggle.addEventListener('click', () => {
  const nextTheme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  localStorage.setItem('open-canvas-theme', nextTheme);
  applyTheme(nextTheme);
});

function generateRoomId() {
  const values = crypto.getRandomValues(new Uint8Array(8));
  const digits = Array.from(values.slice(0, 6), (value) => value % 10).join('');
  const letters = Array.from(values.slice(6), (value) => String.fromCharCode(65 + value % 26)).join('');
  return `${digits.slice(0, 3)}-${digits.slice(3)}-${letters}`;
}

function normalizeRoomId(value) {
  const compactCode = value.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (/^\d{6}[A-Z]{2}$/.test(compactCode)) {
    return `${compactCode.slice(0, 3)}-${compactCode.slice(3, 6)}-${compactCode.slice(6)}`;
  }

  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '')
    .slice(0, 40);
}

function updatePageUrl(roomId) {
  const url = new URL(window.location.href);
  url.searchParams.set('room', roomId);
  window.history.replaceState({}, '', url);
}

function getInviteUrl() {
  const inviteUrl = new URL(window.location.href);
  inviteUrl.searchParams.set('room', currentRoomId);
  return inviteUrl.toString();
}

function showToast(message) {
  elements.toast.textContent = message;
  elements.toast.classList.add('is-visible');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => elements.toast.classList.remove('is-visible'), 2400);
}

function setConnectionStatus(message, state = 'waiting') {
  elements.connectionLabel.textContent = message;
  elements.connectionStatus.dataset.state = state;
  elements.retryButton.hidden = state !== 'error';
}

function updatePresence(presence) {
  const peers = presence?.peers ?? 0;
  const participants = presence?.users ?? peers + 1;
  elements.participantLabel.textContent = participants === 1 ? 'Just you' : `${participants} people here`;
  if (peers > 0) {
    setConnectionStatus(`Connected · ${peers} ${peers === 1 ? 'peer' : 'peers'}`, 'connected');
  } else if (!navigator.onLine) {
    setConnectionStatus('You’re offline', 'error');
  } else {
    setConnectionStatus('Room open · waiting for others', 'waiting');
  }
}

function updateCanvas(strokes = [], { canUndoClear = false, canRedo = false } = {}) {
  renderer.render(strokes);
  const hasOwnStroke = strokes.some((stroke) => stroke.userId === connection?.userId);
  elements.undoButton.disabled = !hasOwnStroke;
  elements.fullscreenUndoButton.disabled = !hasOwnStroke;
  elements.redoButton.disabled = !canRedo;
  elements.fullscreenRedoButton.disabled = !canRedo;
  elements.undoClearButton.hidden = !canUndoClear;
  elements.fullscreenUndoClearButton.hidden = !canUndoClear;
  sharePadState();
}

function updateSelectedColor(color) {
  selectedColor = color.toLowerCase();
  for (const colorInput of elements.colorInputs) colorInput.value = themeColors[selectedColor] ?? selectedColor;
  for (const swatch of elements.swatches) {
    swatch.classList.toggle('is-selected', swatch.dataset.color === selectedColor);
  }
  sharePadState();
}

function showRemoteCursor(peerId, point) {
  let cursor = remoteCursors.get(peerId);
  if (!point) {
    cursor?.remove();
    remoteCursors.delete(peerId);
    return;
  }
  if (!cursor) {
    cursor = document.createElement('div');
    cursor.className = 'remote-cursor';
    // Derived from the peer ID, so a device has the same color on every screen.
    let hash = 0;
    for (const character of peerId) hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
    cursor.style.setProperty('--cursor-color', `hsl(${hash % 360} 75% 48%)`);
    remoteCursors.set(peerId, cursor);
    elements.remoteCursors.append(cursor);
  }
  cursor.style.left = `${point[0] * 100}%`;
  cursor.style.top = `${point[1] * 100}%`;
}

function clearRemoteCursors() {
  remoteCursors.clear();
  elements.remoteCursors.replaceChildren();
}

async function joinRoom(rawRoomId, { reconnect = false } = {}) {
  const roomId = normalizeRoomId(rawRoomId) || generateRoomId();
  if (joining) return;
  if (roomId === currentRoomId && connection && !reconnect) {
    showToast('You are already in that room.');
    return;
  }

  joining = true;
  elements.joinButton.disabled = true;
  setConnectionStatus('Connecting to room…', 'waiting');
  elements.canvasRoomLabel.textContent = `/${roomId}`;

  clearRemoteCursors();
  const previousConnection = connection;
  connection = null;
  drawingStrokeId = null;
  queuedPoints = [];
  if (frameRequest) cancelAnimationFrame(frameRequest);
  try {
    await previousConnection?.leave();
  } catch (error) {
    console.error(error);
  }

  currentRoomId = roomId;
  elements.roomInput.value = roomId;
  updatePageUrl(roomId);
  updateCanvas([]);

  try {
    const nextConnection = await connectToRoom(roomId, {
      onChange: (strokes, state) => {
        if (drawingStrokeId && !strokes.some((stroke) => stroke.id === drawingStrokeId)) {
          drawingStrokeId = null;
          queuedPoints = [];
          if (frameRequest) cancelAnimationFrame(frameRequest);
          frameRequest = 0;
          delete elements.canvas.dataset.drawing;
        }
        updateCanvas(strokes, state);
      },
      onRemoteClear: (undone) => showToast(undone
        ? 'Someone brought the cleared canvas back.'
        : 'Someone cleared the canvas. Choose “Restore” to bring it back.'),
      onPresence: updatePresence,
      onCursor: showRemoteCursor,
      onError: (message) => {
        setConnectionStatus('Connection issue', 'error');
        showToast(message);
      },
      onDebug: (message) => console.debug('[Sketch Now]', message)
    });

    connection = nextConnection;
    updateCanvas(connection.getStrokes(), connection.getState());
    updatePresence(connection.getPresence());
    showToast(`Joined room “${roomId}”.`);
  } catch (error) {
    console.error(error);
    setConnectionStatus('Couldn’t join', 'error');
    showToast(`Could not join room: ${error.message}`);
  } finally {
    joining = false;
    elements.joinButton.disabled = false;
  }
}

function flushQueuedPoints() {
  frameRequest = 0;
  if (!drawingStrokeId || !connection || queuedPoints.length === 0) return;
  const batch = queuedPoints;
  queuedPoints = [];
  for (let start = 0; start < batch.length; start += MAX_POINTS_PER_MESSAGE) {
    connection.appendStrokePoints(drawingStrokeId, batch.slice(start, start + MAX_POINTS_PER_MESSAGE));
  }
}

function finishCurrentStroke() {
  if (!drawingStrokeId) return;
  if (frameRequest) {
    cancelAnimationFrame(frameRequest);
    frameRequest = 0;
  }
  flushQueuedPoints();
  connection?.endStroke(drawingStrokeId);
  drawingStrokeId = null;
  queuedPoints = [];
}

// Sends at most one position per interval, always ending on the latest one.
function shareCursor(point) {
  pendingCursor = point;
  if (cursorTimer === null) flushCursor();
}

function flushCursor() {
  cursorTimer = null;
  if (pendingCursor === undefined) return;
  connection?.sendCursor(pendingCursor);
  pendingCursor = undefined;
  cursorTimer = window.setTimeout(flushCursor, CURSOR_INTERVAL_MS);
}

function cancelCurrentStroke() {
  if (!drawingStrokeId) return;
  if (drawingPointerType === 'touch') shareCursor(null);
  if (frameRequest) cancelAnimationFrame(frameRequest);
  frameRequest = 0;
  connection?.cancelStroke(drawingStrokeId);
  drawingStrokeId = null;
  drawingPointerId = null;
  drawingPointerType = null;
  queuedPoints = [];
  delete elements.canvas.dataset.drawing;
}

function isPalm(event) {
  return event.pointerType === 'touch' && Math.max(event.width, event.height) > PALM_CONTACT_SIZE;
}

// Runs on hover too, so a palm that lands just before the stylus is ignored.
function noteStylus(event) {
  if (event.pointerType !== 'pen') return;
  stylusSeen = true;
  if (drawingPointerType === 'touch') cancelCurrentStroke();
}

// Outlines the area the pen or eraser will cover. Touch has no hover to show.
function updateBrushCursor() {
  elements.brushCursor.hidden = !hoverPoint;
  if (!hoverPoint) return;
  const rect = elements.canvas.getBoundingClientRect();
  const wrapRect = elements.canvas.parentElement.getBoundingClientRect();
  const diameter = renderer.getNormalizedBrushSize(Number(elements.sizeInputs[0].value)) * Math.min(rect.width, rect.height);
  elements.brushCursor.style.width = `${diameter}px`;
  elements.brushCursor.style.height = `${diameter}px`;
  elements.brushCursor.style.translate =
    `${rect.left - wrapRect.left + hoverPoint[0] * rect.width - diameter / 2}px ` +
    `${rect.top - wrapRect.top + hoverPoint[1] * rect.height - diameter / 2}px`;
}

function trackBrushCursor(event) {
  hoverPoint = event.pointerType === 'touch' ? null : renderer.getNormalizedPoint(event);
  updateBrushCursor();
  // Touch is shared only while it draws, so a resting palm never shows.
  if (event.pointerType !== 'touch') shareCursor(renderer.getNormalizedPoint(event));
}

elements.canvas.addEventListener('pointerenter', noteStylus);
elements.canvas.addEventListener('pointerenter', trackBrushCursor);
elements.canvas.addEventListener('pointermove', trackBrushCursor);
elements.canvas.addEventListener('pointerleave', (event) => {
  hoverPoint = null;
  updateBrushCursor();
  // A finger or pen leaves whenever it lifts, so its dot stays where it was.
  if (event.pointerType === 'mouse') shareCursor(null);
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) shareCursor(null);
});

function startStroke(point, pointerId, pointerType) {
  if (!connection && !joining) showToast('Not connected to the room. Choose Retry to start drawing.');
  if (!connection || joining || drawingStrokeId) return false;

  const size = Number(elements.sizeInputs[0].value);
  drawingStrokeId = connection.beginStroke({
    color: selectedColor,
    tool: eraserSelected ? 'eraser' : 'pen',
    size: renderer.getNormalizedBrushSize(size),
    point
  });
  if (!drawingStrokeId) {
    showToast('This canvas is full. Clear it to keep drawing.');
    return false;
  }
  drawingPointerId = pointerId;
  drawingPointerType = pointerType;
  shareCursor(point);
  elements.canvas.dataset.drawing = 'true';
  return true;
}

function queuePoints(points) {
  queuedPoints.push(...points);
  if (!frameRequest) frameRequest = requestAnimationFrame(flushQueuedPoints);
}

function endPointer() {
  finishCurrentStroke();
  drawingPointerId = null;
  drawingPointerType = null;
  delete elements.canvas.dataset.drawing;
}

elements.canvas.addEventListener('pointerdown', (event) => {
  noteStylus(event);
  if (isPalm(event)) return;
  if (event.pointerType === 'touch' && stylusSeen) {
    if (!touchBlockedNoticeShown) showToast('Stylus in use, so touch won’t draw. Reload to draw with a finger.');
    touchBlockedNoticeShown = true;
    return;
  }

  if (event.pointerType === 'mouse' && event.button !== 0) return;

  event.preventDefault();
  if (startStroke(renderer.getNormalizedPoint(event), event.pointerId, event.pointerType)) {
    elements.canvas.setPointerCapture(event.pointerId);
  }
});

elements.canvas.addEventListener('pointermove', (event) => {
  if (!drawingStrokeId || !connection || event.pointerId !== drawingPointerId) return;
  event.preventDefault();
  // A palm often lands small and spreads, so recheck its size as it moves.
  if (isPalm(event)) {
    cancelCurrentStroke();
    return;
  }
  if (event.pointerType === 'touch') shareCursor(renderer.getNormalizedPoint(event));
  // The browser merges fast movement into one event; use every position in it.
  const moves = event.getCoalescedEvents?.() ?? [];
  queuePoints((moves.length ? moves : [event]).map(renderer.getNormalizedPoint));
});

for (const eventName of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  elements.canvas.addEventListener(eventName, (event) => {
    if (event.pointerId === drawingPointerId) endPointer();
  });
}

// Input from a phone used as a stylus pad. It draws with this computer's
// selected color, size and tool, as if the pen were on the canvas itself.
function handlePadInput(peerId, { type, point, points }) {
  const pointerId = `pad:${peerId}`;
  const isDrawing = drawingStrokeId !== null && drawingPointerId === pointerId;
  const position = point ?? points?.at(-1);
  // While someone draws with another pointer, the pad must not move the outline.
  if (position && (isDrawing || !drawingStrokeId)) {
    hoverPoint = position;
    updateBrushCursor();
    shareCursor(position);
  }

  if (type === 'down') startStroke(point, pointerId, 'pad');
  else if (!isDrawing) return;
  else if (type === 'move') queuePoints(points);
  else if (type === 'up') endPointer();
  else if (type === 'cancel') cancelCurrentStroke();
}

// Sends the pad what its toolbar should show, once per batch of changes.
function sharePadState() {
  if (!stylusPad || padStateQueued) return;
  padStateQueued = true;
  queueMicrotask(() => {
    padStateQueued = false;
    stylusPad?.setState({
      color: selectedColor,
      ink: themeColors.ink,
      paper: themeColors.paper,
      size: Number(elements.sizeInputs[0].value),
      eraser: eraserSelected,
      canUndo: !elements.undoButton.disabled,
      canRedo: !elements.redoButton.disabled,
      canRestore: !elements.undoClearButton.hidden,
      fullscreen: document.fullscreenElement === elements.canvasCard
    });
  });
}

function handlePadCommand({ name, value }) {
  if (name === 'color') {
    updateSelectedColor(value);
    setEraser(false);
  } else if (name === 'size') setBrushSize(value);
  else if (name === 'eraser') setEraser(value);
  else if (name === 'undo') elements.undoButton.click();
  else if (name === 'redo') elements.redoButton.click();
  else if (name === 'download') elements.downloadButton.click();
  else if (name === 'restore') elements.undoClearButton.click();
  // The phone has already asked for confirmation.
  else if (name === 'clear') clearCanvas();
  else if (name === 'exit-fullscreen' && document.fullscreenElement) document.exitFullscreen().catch(console.error);
}

function handlePadLeave(peerId) {
  if (drawingPointerId === `pad:${peerId}`) endPointer();
  hoverPoint = null;
  updateBrushCursor();
  shareCursor(null);
}

function updateStylusPads(count) {
  if (count > stylusPadCount) {
    elements.stylusDialog.close();
    showToast('Phone connected. Draw on it with your stylus.');
  } else if (count < stylusPadCount && stylusPad) {
    showToast('The stylus phone disconnected.');
  }
  stylusPadCount = count;
  const connected = count > 0;
  elements.stylusButton.dataset.connected = String(connected);
  elements.stylusButton.setAttribute('aria-label', connected ? 'Stylus phone connected. Show options' : 'Connect a phone as a stylus pad');
  elements.stylusStatus.textContent = connected ? 'Phone connected' : 'Waiting for your phone…';
  elements.stylusStatus.dataset.state = connected ? 'connected' : 'waiting';
  elements.stylusDisconnectButton.hidden = !connected;
}

function getPadUrl() {
  const url = new URL('pad.html', window.location.href);
  // After the #, so the secret is never sent to the web server.
  url.hash = stylusPadSecret;
  return url.toString();
}

elements.swatches.forEach((swatch) => {
  swatch.addEventListener('click', () => {
    updateSelectedColor(swatch.dataset.color);
    setEraser(false);
  });
});

elements.colorInputs.forEach((colorInput) => {
  colorInput.addEventListener('click', () => setEraser(false));
  colorInput.addEventListener('input', (event) => updateSelectedColor(event.target.value));
});

function setBrushSize(size) {
  // The range input clamps the value to its own limits.
  for (const sizeInput of elements.sizeInputs) sizeInput.value = size;
  for (const sizeValue of elements.sizeValues) sizeValue.textContent = `${elements.sizeInputs[0].value} px`;
  showSliderFill();
  updateBrushCursor();
  sharePadState();
}

// The slider's track is shaded up to the thumb, like a pencil wash.
function showSliderFill() {
  for (const sizeInput of elements.sizeInputs) {
    const min = Number(sizeInput.min);
    const fill = ((Number(sizeInput.value) - min) / (Number(sizeInput.max) - min)) * 100;
    sizeInput.style.setProperty('--fill', `${fill}%`);
  }
}

elements.sizeInputs.forEach((sizeInput) => {
  sizeInput.addEventListener('input', () => setBrushSize(sizeInput.value));
});
showSliderFill();

function setEraser(selected) {
  eraserSelected = selected;
  elements.eraserButton.setAttribute('aria-pressed', String(eraserSelected));
  elements.canvas.dataset.tool = eraserSelected ? 'eraser' : 'pen';
  elements.eraserButton.setAttribute('aria-label', eraserSelected ? 'Switch to pen' : 'Select eraser');
  sharePadState();
}

elements.eraserButton.addEventListener('click', () => {
  setEraser(!eraserSelected);
  showToast(eraserSelected ? 'Eraser selected. Draw over marks to erase them.' : 'Pen selected.');
});

function updateFullscreenButton() {
  const isFullscreen = document.fullscreenElement === elements.canvasCard;
  const label = isFullscreen ? 'Exit full screen' : 'Expand canvas to full screen';
  elements.fullscreenButton.querySelector('span').textContent = isFullscreen ? 'Exit' : 'Full screen';
  elements.fullscreenButton.setAttribute('aria-label', label);
  elements.fullscreenButton.title = label;
  sharePadState();
}

elements.fullscreenButton.addEventListener('click', async () => {
  try {
    if (document.fullscreenElement === elements.canvasCard) {
      await document.exitFullscreen();
    } else {
      await elements.canvasCard.requestFullscreen();
    }
    updateFullscreenButton();
  } catch (error) {
    console.error(error);
    showToast(`Could not change canvas display: ${error.message}`);
  }
});

document.addEventListener('fullscreenchange', updateFullscreenButton);
elements.fullscreenButton.hidden = !elements.canvasCard.requestFullscreen;

elements.retryButton.addEventListener('click', () => joinRoom(currentRoomId, { reconnect: true }));
for (const eventName of ['online', 'offline']) {
  window.addEventListener(eventName, () => {
    if (connection) updatePresence(connection.getPresence());
  });
}

elements.joinButton.addEventListener('click', () => joinRoom(elements.roomInput.value));
elements.roomInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') joinRoom(elements.roomInput.value);
});

elements.qrButton.addEventListener('click', async () => {
  try {
    await QRCode.toCanvas(elements.qrCanvas, getInviteUrl(), {
      width: 256,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: { dark: '#222222', light: '#ffffff' }
    });
    elements.qrRoomCode.textContent = currentRoomId;
    elements.qrDialog.showModal();
  } catch (error) {
    console.error(error);
    showToast(`Could not create QR code: ${error.message}`);
  }
});

elements.qrCloseButton.addEventListener('click', () => elements.qrDialog.close());
elements.qrDialog.addEventListener('click', (event) => {
  if (event.target === elements.qrDialog) elements.qrDialog.close();
});

elements.stylusButton.addEventListener('click', async () => {
  try {
    if (!stylusPad) {
      stylusPadSecret = createPadSecret();
      stylusPad = hostStylusPad(stylusPadSecret, {
        onPads: updateStylusPads,
        onInput: handlePadInput,
        onCommand: handlePadCommand,
        onPadLeave: handlePadLeave,
        onDebug: (message) => console.debug('[Sketch Now]', message)
      });
      sharePadState();
    }
    await QRCode.toCanvas(elements.stylusQrCanvas, getPadUrl(), {
      width: 256,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: { dark: '#222222', light: '#ffffff' }
    });
    elements.stylusLocalWarning.hidden = !['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname);
    elements.stylusDialog.showModal();
  } catch (error) {
    console.error(error);
    showToast(`Could not start the stylus pad: ${error.message}`);
  }
});

// Ends the link for good: the next code has a new secret.
elements.stylusDisconnectButton.addEventListener('click', async () => {
  const pad = stylusPad;
  stylusPad = null;
  elements.stylusDialog.close();
  try {
    await pad?.close();
    showToast('Stylus phone disconnected.');
  } catch (error) {
    console.error(error);
  }
});

elements.stylusCloseButton.addEventListener('click', () => elements.stylusDialog.close());
elements.stylusDialog.addEventListener('click', (event) => {
  if (event.target === elements.stylusDialog) elements.stylusDialog.close();
});

elements.copyButton.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(getInviteUrl());
    showToast('Invite link copied to clipboard.');
  } catch {
    showToast('Clipboard access is unavailable in this browser context. Copy the page URL instead.');
  }
});

elements.undoButton.addEventListener('click', () => {
  if (!connection || drawingStrokeId) return;
  if (connection.undoLastMine()) showToast('Your last stroke was removed.');
});

elements.fullscreenUndoButton.addEventListener('click', () => {
  elements.fullscreenMoreMenu.open = false;
  elements.undoButton.click();
});

elements.redoButton.addEventListener('click', () => {
  if (!connection || drawingStrokeId) return;
  if (connection.redo()) showToast('Your stroke is back.');
});

elements.fullscreenRedoButton.addEventListener('click', () => {
  elements.fullscreenMoreMenu.open = false;
  elements.redoButton.click();
});

function closeMenus(exceptContaining = null) {
  for (const menu of elements.menus) {
    if (!menu.contains(exceptContaining)) menu.open = false;
  }
}

document.addEventListener('pointerdown', (event) => closeMenus(event.target));

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') closeMenus();
  if (event.altKey || elements.qrDialog.open || elements.stylusDialog.open || elements.clearDialog.open || event.target === elements.roomInput) return;

  const key = event.key.toLowerCase();
  const size = Number(elements.sizeInputs[0].value);
  let action = null;
  if (event.ctrlKey || event.metaKey) {
    if (key === 'z') action = () => (event.shiftKey ? elements.redoButton : elements.undoButton).click();
    if (key === 'y') action = () => elements.redoButton.click();
  } else if (key === 'e') {
    if (!event.repeat) action = () => elements.eraserButton.click();
  } else if (key === '[') {
    action = () => setBrushSize(size - 2);
  } else if (key === ']') {
    action = () => setBrushSize(size + 2);
  }
  if (!action) return;
  event.preventDefault();
  action();
});

elements.fullscreenDownloadButton.addEventListener('click', () => {
  elements.fullscreenMoreMenu.open = false;
  elements.downloadButton.click();
});

function clearCanvas() {
  if (!connection) return;
  finishCurrentStroke();
  if (connection.clearAll()) showToast('Canvas cleared. Choose “Restore” to bring it back.');
  else showToast('The canvas is already empty.');
}

elements.clearButton.addEventListener('click', () => {
  if (!connection) return;
  elements.clearDialog.returnValue = '';
  elements.clearDialog.showModal();
});

elements.clearDialog.addEventListener('close', () => {
  if (elements.clearDialog.returnValue === 'clear') clearCanvas();
});
// A click on the backdrop cancels.
elements.clearDialog.addEventListener('click', (event) => {
  if (event.target === elements.clearDialog) elements.clearDialog.close();
});

elements.undoClearButton.addEventListener('click', () => {
  if (connection?.undoClear()) showToast('The cleared drawing is back.');
});

elements.fullscreenUndoClearButton.addEventListener('click', () => {
  elements.fullscreenMoreMenu.open = false;
  elements.undoClearButton.click();
});

elements.fullscreenClearButton.addEventListener('click', () => {
  elements.fullscreenMoreMenu.open = false;
  elements.clearButton.click();
});

elements.downloadButton.addEventListener('click', async () => {
  try {
    const blob = await renderer.exportPng();
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = `sketch-now-${currentRoomId}.png`;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    downloadedSignature = drawingSignature(connection?.getStrokes() ?? []);
    showToast('Canvas downloaded as PNG.');
  } catch (error) {
    showToast(error.message);
  }
});

// A drawing counts as saved once it is downloaded as a PNG. It is also kept in
// this browser, but that copy goes if the site's data is cleared.
let downloadedSignature = null;

function drawingSignature(strokes) {
  return strokes.map((stroke) => `${stroke.id}:${stroke.points.length}`).join('|');
}

function hasUnsavedDrawing() {
  const strokes = connection?.getStrokes() ?? [];
  return strokes.length > 0 && drawingSignature(strokes) !== downloadedSignature;
}

// Only asks. Nothing is torn down here, because the person can still cancel.
window.addEventListener('beforeunload', (event) => {
  if (!hasUnsavedDrawing()) return;
  event.preventDefault();
  event.returnValue = '';
});

// Runs only once the page really is going away.
window.addEventListener('pagehide', (event) => {
  if (event.persisted) return;
  renderer.dispose();
  connection?.leave();
  stylusPad?.close();
});

const initialRoom = normalizeRoomId(new URLSearchParams(window.location.search).get('room') || '') || generateRoomId();
elements.roomInput.value = initialRoom;
joinRoom(initialRoom);
