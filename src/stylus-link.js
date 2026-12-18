import { joinRoom } from 'trystero';
import { isValidColor, isValidPoint } from './board.js';
import { APP_ID, assertWebCryptoAvailable } from './collaboration.js';

// Links a phone, used as a stylus pad, to one computer. They meet in a room of
// their own, named by a random secret in the QR code, so the people sharing the
// drawing can neither see nor send pad input.

const ROOM_PREFIX = 'stylus-pad:';
const MAX_POINTS_PER_MESSAGE = 200;

export function createPadSecret() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (value) => value.toString(16).padStart(2, '0')).join('');
}

export const isValidPadSecret = (secret) => /^[0-9a-f]{32}$/.test(secret);

// Returns a clean copy of a pad message, or null when it is malformed.
export function readPadMessage(message) {
  if (!message || typeof message !== 'object') return null;
  const { type, point, points } = message;
  if (type === 'up' || type === 'cancel') return { type };
  if (type === 'down' || type === 'hover') return isValidPoint(point) ? { type, point } : null;
  if (type === 'move') {
    const isValid = Array.isArray(points) && points.length > 0 && points.length <= MAX_POINTS_PER_MESSAGE && points.every(isValidPoint);
    return isValid ? { type, points } : null;
  }
  return null;
}

const PLAIN_COMMANDS = new Set(['undo', 'redo', 'download', 'restore', 'clear', 'exit-fullscreen']);

// Returns a clean copy of a toolbar command from the pad, or null.
export function readPadCommand(command) {
  if (!command || typeof command !== 'object') return null;
  const { name, value } = command;
  if (PLAIN_COMMANDS.has(name)) return { name };
  const isValid =
    (name === 'color' && isValidColor(value)) ||
    (name === 'size' && Number.isFinite(value)) ||
    (name === 'eraser' && typeof value === 'boolean');
  return isValid ? { name, value } : null;
}

function openLink(secret, onDebug) {
  assertWebCryptoAvailable();
  const room = joinRoom({ appId: APP_ID }, ROOM_PREFIX + secret);
  const hello = room.makeAction('pad-hello');
  const input = room.makeAction('pad-input');
  const command = room.makeAction('pad-command');
  const state = room.makeAction('pad-state');
  const report = (error) => onDebug?.(error?.message);
  room.onError(report);
  return {
    room,
    hello,
    input,
    command,
    state,
    send: (action, payload, target) => action.send(payload, { target }).catch(report)
  };
}

/** The computer's side: receives input from every phone that scanned the code. */
export function hostStylusPad(secret, { onPads, onInput, onCommand, onPadLeave, onDebug }) {
  const { room, hello, input, command, state, send } = openLink(secret, onDebug);
  const pads = new Set();
  let closed = false;
  let toolState = null;

  hello.onMessage((message, { peerId }) => {
    if (closed || message?.role !== 'pad' || pads.has(peerId)) return;
    pads.add(peerId);
    if (toolState) send(state, toolState, peerId);
    onPads(pads.size);
  });
  input.onMessage((message, { peerId }) => {
    const padInput = !closed && pads.has(peerId) && readPadMessage(message);
    if (padInput) onInput(peerId, padInput);
  });
  command.onMessage((message, { peerId }) => {
    const padCommand = !closed && pads.has(peerId) && readPadCommand(message);
    if (padCommand) onCommand(padCommand);
  });
  room.onPeerJoin(({ peerId }) => send(hello, { role: 'host' }, peerId), { replay: true });
  room.onPeerLeave(({ peerId }) => {
    if (closed || !pads.delete(peerId)) return;
    onPadLeave(peerId);
    onPads(pads.size);
  });

  return {
    // Keeps the pads' toolbars showing what this computer has selected.
    setState(nextState) {
      if (closed || JSON.stringify(nextState) === JSON.stringify(toolState)) return;
      toolState = nextState;
      for (const peerId of pads) send(state, toolState, peerId);
    },
    async close() {
      if (closed) return;
      closed = true;
      for (const peerId of pads) onPadLeave(peerId);
      pads.clear();
      onPads(0);
      await room.leave();
    }
  };
}

/** The phone's side: sends input to the computer that showed the code. */
export function connectAsStylusPad(secret, { onHost, onState, onDebug }) {
  const { room, hello, input, command, state, send } = openLink(secret, onDebug);
  let hostId = null;

  // Another phone with the same code is also a peer, so wait for the host.
  hello.onMessage((message, { peerId }) => {
    if (message?.role !== 'host') return;
    hostId = peerId;
    send(hello, { role: 'pad' }, peerId);
    onHost(true);
  });
  state.onMessage((message, { peerId }) => {
    if (peerId === hostId && message && typeof message === 'object') onState(message);
  });
  room.onPeerLeave(({ peerId }) => {
    if (peerId !== hostId) return;
    hostId = null;
    onHost(false);
  });

  return {
    send(message) {
      if (!hostId) return;
      if (message.type !== 'move') {
        send(input, message, hostId);
        return;
      }
      for (let start = 0; start < message.points.length; start += MAX_POINTS_PER_MESSAGE) {
        send(input, { type: 'move', points: message.points.slice(start, start + MAX_POINTS_PER_MESSAGE) }, hostId);
      }
    },
    sendCommand(name, value) {
      if (hostId) send(command, value === undefined ? { name } : { name, value }, hostId);
    },
    leave: () => room.leave()
  };
}
