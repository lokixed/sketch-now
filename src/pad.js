import './pad.css';
import { PALM_CONTACT_SIZE } from './pointer.js';
import { connectAsStylusPad, isValidPadSecret } from './stylus-link.js';

const surface = document.querySelector('#pad-surface');
const status = document.querySelector('#pad-status');
const message = document.querySelector('#pad-message');
const toolGroups = document.querySelectorAll('.pad-tools');
const swatches = document.querySelectorAll('.pad-swatch');
const colorInput = document.querySelector('#pad-color');
const sizeInput = document.querySelector('#pad-size');
const sizeValue = document.querySelector('#pad-size-value');
const undoButton = document.querySelector('#pad-undo');
const redoButton = document.querySelector('#pad-redo');
const eraserButton = document.querySelector('#pad-eraser');
const moreButton = document.querySelector('#pad-more');
const menu = document.querySelector('#pad-menu');
const downloadButton = document.querySelector('#pad-download');
const restoreButton = document.querySelector('#pad-restore');
const clearButton = document.querySelector('#pad-clear');
const clearDialog = document.querySelector('#pad-clear-dialog');
const exitButton = document.querySelector('#pad-exit');
const fullscreenButton = document.querySelector('#pad-fullscreen');

let link = null;
let connected = false;
let activePointerId = null;
let activePointerType = null;
// Plain rubber-tipped styluses report as touch, so touch works until a real
// pen is seen. After that, only the pen draws.
let penSeen = false;
let queuedPoints = [];
let hoverPoint = null;
let frameRequest = 0;
let wakeLock = null;

function setStatus(text, state, hint = '') {
  status.textContent = text;
  status.dataset.state = state;
  message.textContent = hint;
  surface.dataset.ready = String(state === 'connected');
}

// Keeps the phone from dimming while the person looks at the computer.
async function keepAwake() {
  if (!connected || document.hidden || (wakeLock && !wakeLock.released)) return;
  try {
    wakeLock = await navigator.wakeLock?.request('screen');
  } catch {
    // Not allowed right now, for example in battery saver. The pad still works.
  }
}

function onHost(isConnected) {
  connected = isConnected;
  for (const group of toolGroups) group.disabled = !connected;
  if (!connected) setMenuOpen(false);
  if (connected) {
    setStatus('Connected', 'connected', 'Draw here and watch your computer. Nothing appears on this screen.');
    keepAwake();
    return;
  }
  stopTracking();
  wakeLock?.release().catch(() => {});
  setStatus('Computer disconnected', 'waiting', 'Waiting for it to come back. If you refreshed or closed the drawing, scan a new code.');
}

function getPoint(event) {
  const rect = surface.getBoundingClientRect();
  return [
    Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)),
    Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height))
  ];
}

function flush() {
  if (frameRequest) cancelAnimationFrame(frameRequest);
  frameRequest = 0;
  if (queuedPoints.length) link?.send({ type: 'move', points: queuedPoints });
  else if (hoverPoint) link?.send({ type: 'hover', point: hoverPoint });
  queuedPoints = [];
  hoverPoint = null;
}

function scheduleFlush() {
  if (!frameRequest) frameRequest = requestAnimationFrame(flush);
}

function stopTracking() {
  if (frameRequest) cancelAnimationFrame(frameRequest);
  frameRequest = 0;
  queuedPoints = [];
  hoverPoint = null;
  activePointerId = null;
  activePointerType = null;
}

function cancelStroke() {
  if (activePointerId === null) return;
  stopTracking();
  link?.send({ type: 'cancel' });
}

const isPalm = (event) => event.pointerType === 'touch' && Math.max(event.width, event.height) > PALM_CONTACT_SIZE;

function notePen(event) {
  if (event.pointerType !== 'pen') return;
  penSeen = true;
  if (activePointerType === 'touch') cancelStroke();
}

// The computer owns every setting; the toolbar only mirrors what it reports.
function onState(state) {
  for (const swatch of swatches) {
    const color = swatch.dataset.color;
    swatch.style.setProperty('--swatch', state[color] ?? color);
    swatch.setAttribute('aria-pressed', String(!state.eraser && color === state.color));
  }
  colorInput.value = state[state.color] ?? state.color;
  // Do not pull the slider from under a pen that is still dragging it.
  if (!sizeInput.matches(':active')) sizeInput.value = state.size;
  sizeValue.textContent = `${state.size} px`;
  showSliderFill();
  eraserButton.setAttribute('aria-pressed', String(state.eraser));
  undoButton.disabled = !state.canUndo;
  redoButton.disabled = !state.canRedo;
  restoreButton.hidden = !state.canRestore;
  exitButton.hidden = !state.fullscreen;
}

function setMenuOpen(open) {
  menu.hidden = !open;
  moreButton.setAttribute('aria-expanded', String(open));
}

// A palm, or any contact while a stroke is being drawn, must not press a button.
let ignoreClick = false;
document.addEventListener('pointerdown', (event) => {
  ignoreClick = isPalm(event) || activePointerId !== null;
}, true);
document.addEventListener('click', (event) => {
  if (!ignoreClick || event.detail === 0) return;
  event.preventDefault();
  event.stopPropagation();
}, true);

for (const swatch of swatches) swatch.addEventListener('click', () => link?.sendCommand('color', swatch.dataset.color));
colorInput.addEventListener('input', () => link?.sendCommand('color', colorInput.value));
// The slider's track is shaded up to the thumb, like a pencil wash.
function showSliderFill() {
  const min = Number(sizeInput.min);
  const fill = ((Number(sizeInput.value) - min) / (Number(sizeInput.max) - min)) * 100;
  sizeInput.style.setProperty('--fill', `${fill}%`);
}
showSliderFill();

sizeInput.addEventListener('input', () => {
  sizeValue.textContent = `${sizeInput.value} px`;
  showSliderFill();
  link?.sendCommand('size', Number(sizeInput.value));
});
undoButton.addEventListener('click', () => link?.sendCommand('undo'));
redoButton.addEventListener('click', () => link?.sendCommand('redo'));
eraserButton.addEventListener('click', () => link?.sendCommand('eraser', eraserButton.getAttribute('aria-pressed') !== 'true'));
moreButton.addEventListener('click', () => setMenuOpen(menu.hidden));
for (const [button, name] of [[downloadButton, 'download'], [restoreButton, 'restore'], [exitButton, 'exit-fullscreen']]) {
  button.addEventListener('click', () => {
    link?.sendCommand(name);
    setMenuOpen(false);
  });
}
clearButton.addEventListener('click', () => {
  setMenuOpen(false);
  clearDialog.returnValue = '';
  clearDialog.showModal();
});
clearDialog.addEventListener('close', () => {
  if (clearDialog.returnValue === 'clear') link?.sendCommand('clear');
});
// A tap on the backdrop cancels.
clearDialog.addEventListener('click', (event) => {
  if (event.target === clearDialog) clearDialog.close();
});

surface.addEventListener('pointerenter', notePen);

surface.addEventListener('pointerdown', (event) => {
  event.preventDefault();
  notePen(event);
  if (!connected || activePointerId !== null || isPalm(event)) return;
  if (event.pointerType === 'touch' && penSeen) return;
  if (event.pointerType === 'mouse' && event.button !== 0) return;
  if (!menu.hidden) {
    setMenuOpen(false);
    return;
  }
  surface.setPointerCapture(event.pointerId);
  activePointerId = event.pointerId;
  activePointerType = event.pointerType;
  hoverPoint = null;
  message.textContent = '';
  link.send({ type: 'down', point: getPoint(event) });
});

surface.addEventListener('pointermove', (event) => {
  if (!connected) return;
  if (activePointerId === null) {
    // A hovering pen moves the brush outline on the computer.
    if (event.pointerType === 'touch') return;
    hoverPoint = getPoint(event);
    scheduleFlush();
    return;
  }
  if (event.pointerId !== activePointerId) return;
  if (isPalm(event)) {
    cancelStroke();
    return;
  }
  const moves = event.getCoalescedEvents?.() ?? [];
  for (const move of moves.length ? moves : [event]) queuedPoints.push(getPoint(move));
  scheduleFlush();
});

for (const eventName of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  surface.addEventListener(eventName, (event) => {
    if (event.pointerId !== activePointerId) return;
    flush();
    stopTracking();
    link?.send({ type: 'up' });
  });
}

// iOS Safari still zooms, selects or shows its magnifier unless touches are cancelled.
surface.addEventListener('touchstart', (event) => event.preventDefault(), { passive: false });
document.addEventListener('contextmenu', (event) => event.preventDefault());
document.addEventListener('visibilitychange', keepAwake);

fullscreenButton.hidden = !document.documentElement.requestFullscreen;
fullscreenButton.addEventListener('click', async () => {
  try {
    if (document.fullscreenElement) {
      await document.exitFullscreen();
      return;
    }
    await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
  } catch (error) {
    message.textContent = `Could not change full screen: ${error.message}`;
    return;
  }
  // Some browsers refuse to lock rotation; turning the phone still works.
  await screen.orientation?.lock?.('landscape').catch(() => {});
});
document.addEventListener('fullscreenchange', () => {
  const isFullscreen = Boolean(document.fullscreenElement);
  fullscreenButton.querySelector('span').textContent = isFullscreen ? 'Exit' : 'Full screen';
  fullscreenButton.setAttribute('aria-label', isFullscreen ? 'Exit full screen' : 'Show the pad in full screen');
});

window.addEventListener('pagehide', () => link?.leave());
// A page restored from the back/forward cache has already left its room.
window.addEventListener('pageshow', (event) => {
  if (event.persisted) window.location.reload();
});
// Scanning a new code in the same tab only changes the part after the #.
window.addEventListener('hashchange', () => window.location.reload());

const secret = window.location.hash.slice(1);
if (!isValidPadSecret(secret)) {
  setStatus('No computer to connect to', 'error', 'On your computer, open Sketch Now, choose Stylus and scan the code it shows.');
} else {
  try {
    link = connectAsStylusPad(secret, { onHost, onState, onDebug: (text) => console.debug('[Sketch Now]', text) });
    setStatus('Connecting to your computer…', 'waiting', 'Keep Sketch Now open on your computer.');
  } catch (error) {
    setStatus('Couldn’t connect', 'error', error.message);
  }
}
