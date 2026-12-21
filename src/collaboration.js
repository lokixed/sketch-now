import { joinRoom } from 'trystero';
import { createBoard, isValidColor, isValidPoint } from './board.js';
import { loadBoard, saveBoard } from './storage.js';

// Namespaces room discovery. Every participant must run a build with the same
// value; use a different one for an unrelated deployment.
export const APP_ID = 'sketch-now.web.app/v2';

// Points are relative to the board's shape, so builds with another shape must
// not share a room. Change this along with the shape.
const ROOM_SUFFIX = '@16:9';

const SAVE_DELAY_MS = 100;
const SAVE_DELAY_WHILE_DRAWING_MS = 1000;

export function assertWebCryptoAvailable() {
  const isAvailable =
    globalThis.isSecureContext === true &&
    typeof globalThis.crypto?.subtle?.generateKey === 'function';

  if (!isAvailable) {
    throw new Error(
      'Web Crypto is unavailable. Open Sketch Now using HTTPS. ' +
      'Mobile devices cannot use Web Crypto through an HTTP LAN IP address.'
    );
  }
}

/**
 * Connect to a Trystero room and expose a small drawing-oriented API.
 * Stroke events travel as live P2P messages, and peers exchange full snapshots
 * when they meet. The board is also saved in this browser, so it survives a
 * refresh; see board.js for how saved, live and cleared strokes are merged.
 */
export async function connectToRoom(roomId, callbacks = {}) {
  assertWebCryptoAvailable();

  const board = createBoard();
  try {
    board.merge(await loadBoard(roomId));
  } catch (error) {
    callbacks.onDebug?.(`Saved board unavailable: ${error?.message}`);
  }

  // The default identity is stored in this browser, so a returning user still
  // owns (and can undo) the strokes they drew before refreshing.
  const room = joinRoom({ appId: APP_ID }, roomId + ROOM_SUFFIX);

  let self;
  try {
    self = await room.getSelf();
  } catch (error) {
    await room.leave().catch(() => {});
    throw error;
  }
  const userId = self.userId;
  const canvasEvents = room.makeAction('canvas-event');
  const cursorAction = room.makeAction('cursor');
  const snapshotAction = room.makeAction('canvas-snapshot', { kind: 'request' });

  let disposed = false;
  let redoStack = [];
  let ownCursor = null;
  let saveTimer = null;
  let saveDueAt = Infinity;

  function save() {
    if (saveTimer === null) return;
    clearTimeout(saveTimer);
    saveTimer = null;
    saveDueAt = Infinity;
    saveBoard(roomId, board.snapshot()).catch((error) => {
      callbacks.onDebug?.(`Could not save the board: ${error?.message}`);
    });
  }

  const getState = () => ({ canUndoClear: board.canUndoClear(), canRedo: redoStack.length > 0 });

  function notifyChange(saveDelay = SAVE_DELAY_MS) {
    if (disposed) return;
    const dueAt = Date.now() + saveDelay;
    if (dueAt < saveDueAt) {
      clearTimeout(saveTimer);
      saveDueAt = dueAt;
      saveTimer = setTimeout(save, saveDelay);
    }
    callbacks.onChange?.(board.visible(), getState());
  }

  const getPresence = () => ({
    peers: Object.keys(room.getPeers()).length,
    users: new Set([userId, ...Object.keys(room.getUsers())]).size
  });
  const notifyPresence = () => {
    if (!disposed) callbacks.onPresence?.(getPresence());
  };

  function sendEvent(payload) {
    if (disposed) return;
    canvasEvents.send(payload).catch((error) => {
      callbacks.onError?.(`Could not send drawing update: ${error.message}`);
    });
  }

  function removeOwnStroke(id) {
    board.deleteStroke(id);
    notifyChange();
    sendEvent({ type: 'delete', id });
  }

  canvasEvents.onMessage((message, context) => {
    if (disposed || !message || typeof message !== 'object') return;
    const senderId = context?.userId;

    if (message.type === 'begin') {
      if (message.stroke?.userId !== senderId) return;
      if (board.addStroke(message.stroke)) notifyChange(SAVE_DELAY_WHILE_DRAWING_MS);
    } else if (message.type === 'points') {
      if (!Array.isArray(message.points) || message.points.length > 200) return;
      if (board.addPoints(message.id, senderId, message.points).length) notifyChange(SAVE_DELAY_WHILE_DRAWING_MS);
    } else if (message.type === 'end') {
      if (board.completeStroke(message.id, senderId)) notifyChange();
    } else if (message.type === 'delete') {
      if (typeof message.id !== 'string' || message.id.length > 140 || !message.id.startsWith(`${senderId}:`)) return;
      board.deleteStroke(message.id);
      notifyChange();
    } else if (message.type === 'clear') {
      if (!board.addClear(message.clear)) return;
      notifyChange();
      callbacks.onRemoteClear?.(Boolean(message.clear.undone));
    }
  });

  function sendCursor(point, options) {
    cursorAction.send({ point }, options).catch((error) => {
      callbacks.onDebug?.(`Could not send cursor: ${error?.message}`);
    });
  }

  // Cursors belong to a connection, not a user: one person may use two devices.
  cursorAction.onMessage((message, { peerId }) => {
    if (disposed) return;
    const point = message?.point ?? null;
    if (point === null || isValidPoint(point)) callbacks.onCursor?.(peerId, point);
  });

  snapshotAction.onRequest(() => board.snapshot());

  async function requestPeerSnapshot(peerId) {
    try {
      const remoteSnapshot = await snapshotAction.request(null, {
        target: peerId,
        timeoutMs: 7000
      });
      if (disposed) return;
      board.merge(remoteSnapshot);
      notifyChange();
    } catch (error) {
      // A peer can disappear while a snapshot request is in flight.
      callbacks.onDebug?.(`Snapshot from peer unavailable: ${error.message}`);
    }
  }

  room.onPeerJoin(({ peerId }) => {
    if (disposed) return;
    notifyPresence();
    requestPeerSnapshot(peerId);
    if (ownCursor) sendCursor(ownCursor, { target: peerId });
  }, { replay: true });
  room.onPeerLeave(({ peerId }) => {
    if (!disposed) callbacks.onCursor?.(peerId, null);
    notifyPresence();
  });
  room.onUserJoin(() => notifyPresence());
  room.onUserLeave(() => notifyPresence());
  room.onError((error) => {
    // Presence first: it would otherwise replace the error status right away.
    notifyPresence();
    callbacks.onError?.(error?.message || 'A room connection error occurred.');
  });

  // The tab is hidden well before it unloads, which leaves the write time to finish.
  const saveWhenHidden = () => {
    if (document.visibilityState === 'hidden') save();
  };
  window.addEventListener('pagehide', save);
  document.addEventListener('visibilitychange', saveWhenHidden);
  notifyPresence();

  return {
    userId,
    getPresence,
    getStrokes: () => board.visible(),
    getState,

    // Shows this device's cursor to everyone else; null hides it.
    sendCursor(point) {
      if (disposed) return;
      ownCursor = point;
      sendCursor(point);
    },

    // Returns the new stroke's id, or null when the board is full.
    beginStroke({ color, size, point, tool = 'pen' }) {
      if (!isValidColor(color) || (tool !== 'pen' && tool !== 'eraser') || !Number.isFinite(size) || !isValidPoint(point)) {
        throw new Error('Invalid drawing settings.');
      }

      const stroke = board.addStroke({
        id: `${userId}:${crypto.randomUUID()}`,
        userId,
        seq: board.nextSeq(),
        color,
        tool,
        size: Math.max(0.001, Math.min(0.08, size)),
        points: [point],
        complete: false
      });
      if (!stroke) return null;
      redoStack = [];
      notifyChange(SAVE_DELAY_WHILE_DRAWING_MS);
      sendEvent({ type: 'begin', stroke: structuredClone(stroke) });
      return stroke.id;
    },

    appendStrokePoints(id, points) {
      const accepted = board.addPoints(id, userId, points);
      if (!accepted.length) return;
      notifyChange(SAVE_DELAY_WHILE_DRAWING_MS);
      sendEvent({ type: 'points', id, points: accepted });
    },

    endStroke(id) {
      if (!board.completeStroke(id, userId)) return;
      notifyChange();
      sendEvent({ type: 'end', id });
    },

    undoLastMine() {
      const ownStroke = board.visible().findLast((stroke) => stroke.userId === userId);
      if (!ownStroke) return false;
      redoStack.push(ownStroke);
      removeOwnStroke(ownStroke.id);
      return true;
    },

    // Deletes are permanent for every peer, so redo adds a copy with a new id.
    // It keeps its seq, which puts it back at the same depth.
    redo() {
      const undone = redoStack.pop();
      if (!undone) return false;
      const stroke = board.addStroke({ ...undone, id: `${userId}:${crypto.randomUUID()}`, complete: true });
      notifyChange();
      if (!stroke) return false;
      sendEvent({ type: 'begin', stroke: structuredClone(stroke) });
      return true;
    },

    cancelStroke: removeOwnStroke,

    clearAll() {
      const clear = board.clear(`${userId}:${crypto.randomUUID()}`);
      if (!clear) return false;
      redoStack = [];
      notifyChange();
      sendEvent({ type: 'clear', clear });
      return true;
    },

    undoClear() {
      const clear = board.undoClear();
      if (!clear) return false;
      notifyChange();
      sendEvent({ type: 'clear', clear });
      return true;
    },

    async leave() {
      if (disposed) return;
      save();
      disposed = true;
      window.removeEventListener('pagehide', save);
      document.removeEventListener('visibilitychange', saveWhenHidden);
      await room.leave();
    }
  };
}
