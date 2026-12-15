import './styles.css';
import { createCanvasRenderer } from './canvas.js';
import { connectToRoom } from './collaboration.js';

const elements = {
  canvas: document.querySelector('#drawing-canvas'),
  roomInput: document.querySelector('#room-input'),
  joinButton: document.querySelector('#join-button'),
  copyButton: document.querySelector('#copy-button'),
  connectionStatus: document.querySelector('#connection-status'),
  connectionLabel: document.querySelector('#connection-label'),
  participantLabel: document.querySelector('#participant-label'),
  canvasRoomLabel: document.querySelector('#canvas-room-label'),
  colorInput: document.querySelector('#color-input'),
  sizeInput: document.querySelector('#size-input'),
  sizeValue: document.querySelector('#size-value'),
  swatches: Array.from(document.querySelectorAll('.swatch')),
  undoButton: document.querySelector('#undo-button'),
  downloadButton: document.querySelector('#download-button'),
  clearButton: document.querySelector('#clear-button'),
  canvasCard: document.querySelector('.canvas-card'),
  eraserButton: document.querySelector('#eraser-button'),
  fullscreenButton: document.querySelector('#fullscreen-button'),
  themeToggle: document.querySelector('#theme-toggle'),
  toast: document.querySelector('#toast')
};

const renderer = createCanvasRenderer(elements.canvas);
let connection = null;
let currentRoomId = '';
let selectedColor = elements.colorInput.value;
let drawingStrokeId = null;
let queuedPoints = [];
let frameRequest = 0;
let toastTimer = null;
let joining = false;
let eraserSelected = false;

function getInitialTheme() {
  const savedTheme = localStorage.getItem('open-canvas-theme');
  if (savedTheme === 'light' || savedTheme === 'dark') return savedTheme;
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  elements.themeToggle.setAttribute('aria-label', `Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`);
  elements.themeToggle.title = `Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#11151c' : '#f5f6f8');
  renderer.setBackground(theme === 'dark' ? '#171b22' : '#ffffff');
}

applyTheme(getInitialTheme());

elements.themeToggle.addEventListener('click', () => {
  const nextTheme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  localStorage.setItem('open-canvas-theme', nextTheme);
  applyTheme(nextTheme);
});

function generateRoomId() {
  const randomPart = crypto.getRandomValues(new Uint32Array(1))[0].toString(36).slice(0, 7);
  return `sketch-${randomPart}`;
}

function normalizeRoomId(value) {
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

function showToast(message) {
  elements.toast.textContent = message;
  elements.toast.classList.add('is-visible');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => elements.toast.classList.remove('is-visible'), 2400);
}

function setConnectionStatus(message, state = 'waiting') {
  elements.connectionLabel.textContent = message;
  elements.connectionStatus.dataset.state = state;
}

function updatePresence(presence) {
  const peers = presence?.peers ?? 0;
  const participants = presence?.users ?? peers + 1;
  elements.participantLabel.textContent = participants === 1 ? 'Just you' : `${participants} people here`;
  if (peers > 0) {
    setConnectionStatus(`Connected · ${peers} ${peers === 1 ? 'peer' : 'peers'}`, 'connected');
  } else {
    setConnectionStatus('Room open · waiting for others', 'waiting');
  }
}

function updateCanvas(strokes = []) {
  renderer.render(strokes);
  const hasOwnStroke = strokes.some((stroke) => stroke.userId === connection?.userId);
  elements.undoButton.disabled = !hasOwnStroke;
}

function updateSelectedColor(color) {
  selectedColor = color.toLowerCase();
  elements.colorInput.value = selectedColor;
  for (const swatch of elements.swatches) {
    swatch.classList.toggle('is-selected', swatch.dataset.color === selectedColor);
  }
}

async function joinRoom(rawRoomId) {
  const roomId = normalizeRoomId(rawRoomId) || generateRoomId();
  if (joining) return;
  if (roomId === currentRoomId && connection) {
    showToast('You are already in that room.');
    return;
  }

  joining = true;
  elements.joinButton.disabled = true;
  setConnectionStatus('Connecting to room…', 'waiting');
  elements.canvasRoomLabel.textContent = `/${roomId}`;

  const previousConnection = connection;
  connection = null;
  drawingStrokeId = null;
  queuedPoints = [];
  if (frameRequest) cancelAnimationFrame(frameRequest);
  if (previousConnection) await previousConnection.leave();

  currentRoomId = roomId;
  elements.roomInput.value = roomId;
  updatePageUrl(roomId);
  updateCanvas([]);

  try {
    const nextConnection = await connectToRoom(roomId, {
      onChange: (strokes) => {
        if (drawingStrokeId && !strokes.some((stroke) => stroke.id === drawingStrokeId)) {
          drawingStrokeId = null;
          queuedPoints = [];
          if (frameRequest) cancelAnimationFrame(frameRequest);
          frameRequest = 0;
          delete elements.canvas.dataset.drawing;
        }
        updateCanvas(strokes);
      },
      onPresence: updatePresence,
      onError: (message) => {
        setConnectionStatus('Connection issue', 'error');
        showToast(message);
      },
      onDebug: (message) => console.debug('[Open Canvas]', message)
    });

    connection = nextConnection;
    updateCanvas(connection.getStrokes());
    updatePresence(connection.getPresence());
    showToast(`Joined room “${roomId}”.`);
  } catch (error) {
    console.error(error);
    setConnectionStatus('Could not join room', 'error');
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
  connection.appendStrokePoints(drawingStrokeId, batch);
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

elements.canvas.addEventListener('pointerdown', (event) => {
  if (!connection || joining || drawingStrokeId) return;
  if (event.pointerType === 'mouse' && event.button !== 0) return;

  event.preventDefault();
  elements.canvas.setPointerCapture(event.pointerId);
  const size = Number(elements.sizeInput.value);
  drawingStrokeId = connection.beginStroke({
    color: selectedColor,
    tool: eraserSelected ? 'eraser' : 'pen',
    size: renderer.getNormalizedBrushSize(size),
    point: renderer.getNormalizedPoint(event)
  });
  elements.canvas.dataset.drawing = 'true';
});

elements.canvas.addEventListener('pointermove', (event) => {
  if (!drawingStrokeId || !connection) return;
  event.preventDefault();
  queuedPoints.push(renderer.getNormalizedPoint(event));
  if (!frameRequest) frameRequest = requestAnimationFrame(flushQueuedPoints);
});

for (const eventName of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  elements.canvas.addEventListener(eventName, () => {
    finishCurrentStroke();
    delete elements.canvas.dataset.drawing;
  });
}

elements.swatches.forEach((swatch) => {
  swatch.addEventListener('click', () => updateSelectedColor(swatch.dataset.color));
});

elements.colorInput.addEventListener('input', (event) => updateSelectedColor(event.target.value));

elements.sizeInput.addEventListener('input', () => {
  elements.sizeValue.value = `${elements.sizeInput.value} px`;
  elements.sizeValue.textContent = `${elements.sizeInput.value} px`;
});

elements.eraserButton.addEventListener('click', () => {
  eraserSelected = !eraserSelected;
  elements.eraserButton.setAttribute('aria-pressed', String(eraserSelected));
  elements.canvas.dataset.tool = eraserSelected ? 'eraser' : 'pen';
  elements.eraserButton.setAttribute('aria-label', eraserSelected ? 'Switch to pen' : 'Select eraser');
  showToast(eraserSelected ? 'Eraser selected. Draw over marks to erase them.' : 'Pen selected.');
});

function updateFullscreenButton() {
  const isFullscreen = document.fullscreenElement === elements.canvasCard;
  const label = isFullscreen ? 'Exit full screen' : 'Expand canvas to full screen';
  elements.fullscreenButton.querySelector('span').textContent = isFullscreen ? 'Exit full screen' : 'Full screen';
  elements.fullscreenButton.setAttribute('aria-label', label);
  elements.fullscreenButton.title = label;
}

elements.fullscreenButton.addEventListener('click', async () => {
  try {
    if (document.fullscreenElement === elements.canvasCard) {
      await document.exitFullscreen();
    } else {
      await elements.canvasCard.requestFullscreen();
    }
  } catch (error) {
    console.error(error);
    showToast(`Could not change canvas display: ${error.message}`);
  }
});

document.addEventListener('fullscreenchange', updateFullscreenButton);
elements.fullscreenButton.hidden = !elements.canvasCard.requestFullscreen;

elements.joinButton.addEventListener('click', () => joinRoom(elements.roomInput.value));
elements.roomInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') joinRoom(elements.roomInput.value);
});

elements.copyButton.addEventListener('click', async () => {
  const inviteUrl = new URL(window.location.href);
  inviteUrl.searchParams.set('room', currentRoomId);
  try {
    await navigator.clipboard.writeText(inviteUrl.toString());
    showToast('Invite link copied to clipboard.');
  } catch {
    showToast('Clipboard access is unavailable in this browser context. Copy the page URL instead.');
  }
});

elements.undoButton.addEventListener('click', () => {
  if (!connection) return;
  if (connection.undoLastMine()) showToast('Your last stroke was removed.');
});

elements.clearButton.addEventListener('click', () => {
  if (!connection) return;
  const approved = window.confirm('Clear the shared canvas for everyone in this room?');
  if (!approved) return;
  finishCurrentStroke();
  connection.clearAll();
  showToast('The shared canvas has been cleared.');
});

elements.downloadButton.addEventListener('click', async () => {
  try {
    const blob = await renderer.exportPng();
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = `open-canvas-${currentRoomId}.png`;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    showToast('Canvas downloaded as PNG.');
  } catch (error) {
    showToast(error.message);
  }
});

window.addEventListener('beforeunload', () => {
  renderer.dispose();
  connection?.leave();
});

const initialRoom = normalizeRoomId(new URLSearchParams(window.location.search).get('room') || '') || generateRoomId();
elements.roomInput.value = initialRoom;
updateSelectedColor(selectedColor);
joinRoom(initialRoom);
