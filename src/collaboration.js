import { joinRoom } from 'trystero';

// Change this to a globally unique value before deploying your own copy.
// Every participant using this app must use the same APP_ID.
const APP_ID = 'open-canvas.demo';

const INITIAL_EPOCH = Object.freeze({ counter: 0, actor: 'initial' });
const MAX_INCOMING_POINTS = 12_000;
const MAX_INCOMING_STROKES = 20_000;

function compareEpoch(left, right) {
  if (left.counter !== right.counter) return left.counter - right.counter;
  if (left.actor === right.actor) return 0;
  return left.actor < right.actor ? -1 : 1;
}

function isValidEpoch(value) {
  return Boolean(
    value &&
    Number.isSafeInteger(value.counter) &&
    value.counter >= 0 &&
    typeof value.actor === 'string' &&
    value.actor.length <= 80
  );
}

function isValidPoint(point) {
  return (
    Array.isArray(point) &&
    point.length === 2 &&
    Number.isFinite(point[0]) &&
    Number.isFinite(point[1]) &&
    point[0] >= 0 && point[0] <= 1 &&
    point[1] >= 0 && point[1] <= 1
  );
}

function isValidColor(color) {
  return typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color);
}

function makeSafeStroke(data, userId) {
  if (!data || typeof data !== 'object') return null;
  if (typeof data.id !== 'string' || data.id.length > 140) return null;
  if (typeof userId !== 'string' || !data.id.startsWith(`${userId}:`)) return null;
  if (data.tool !== undefined && data.tool !== 'pen' && data.tool !== 'eraser') return null;
  if (!isValidEpoch(data.epoch) || !isValidColor(data.color)) return null;
  if (!Number.isFinite(data.size) || data.size < 0.001 || data.size > 0.08) return null;
  if (!Array.isArray(data.points) || data.points.length < 1 || data.points.length > MAX_INCOMING_POINTS) return null;
  if (!data.points.every(isValidPoint)) return null;

  return {
    id: data.id,
    userId,
    epoch: { counter: data.epoch.counter, actor: data.epoch.actor },
    color: data.color,
    tool: data.tool ?? 'pen',
    size: data.size,
    points: data.points.map(([x, y]) => [x, y]),
    complete: Boolean(data.complete)
  };
}

function cloneStroke(stroke) {
  return {
    id: stroke.id,
    userId: stroke.userId,
    epoch: { ...stroke.epoch },
    color: stroke.color,
    tool: stroke.tool ?? 'pen',
    size: stroke.size,
    points: stroke.points.map(([x, y]) => [x, y]),
    complete: stroke.complete
  };
}

function mergeStroke(existing, incoming) {
  if (!existing) return cloneStroke(incoming);

  // Points are sent in order. Keep whichever copy has the longer prefix.
  const points = incoming.points.length > existing.points.length
    ? incoming.points
    : existing.points;

  return {
    ...existing,
    points: points.map(([x, y]) => [x, y]),
    complete: existing.complete || incoming.complete
  };
}

function assertWebCryptoAvailable() {
  const isAvailable =
    globalThis.isSecureContext === true &&
    typeof globalThis.crypto?.subtle?.generateKey === 'function';

  if (!isAvailable) {
    throw new Error(
      'Web Crypto is unavailable. Open Open Canvas using HTTPS. ' +
      'Mobile devices cannot use Web Crypto through an HTTP LAN IP address.'
    );
  }
}

/**
 * Connect to a Trystero room and expose a small drawing-oriented API.
 * Stroke events travel as live P2P messages. A request/response action shares
 * a snapshot with peers that arrive later. Clear operations use a Lamport-style
 * epoch so an old in-flight stroke cannot reappear after the board is cleared.
 */
export async function connectToRoom(roomId, callbacks = {}) {
  assertWebCryptoAvailable();

  const room = joinRoom(
    {
      appId: APP_ID,
      // Gives each open tab a separate identity, which is convenient for
      // testing multiple collaborators in one browser profile.
      identity: 'none'
    },
    roomId
  );

  let self;
  try {
    self = await room.getSelf();
  } catch (error) {
    await room.leave().catch(() => {});
    throw error;
  }
  const userId = self.userId;
  const canvasEvents = room.makeAction('canvas-event');
  const snapshotAction = room.makeAction('canvas-snapshot', { kind: 'request' });

  let epoch = { ...INITIAL_EPOCH };
  const strokes = new Map();
  const deletedStrokeIds = new Set();
  let disposed = false;

  const notifyChange = () => {
    if (!disposed) callbacks.onChange?.(Array.from(strokes.values()), userId);
  };
  const notifyPresence = () => {
    if (disposed) return;
    callbacks.onPresence?.({
      peers: Object.keys(room.getPeers()).length,
      users: Object.keys(room.getUsers()).length + 1
    });
  };

  function sendEvent(payload) {
    if (disposed) return;
    canvasEvents.send(payload).catch((error) => {
      callbacks.onError?.(`Could not send drawing update: ${error.message}`);
    });
  }

  function clearLocalBoard(nextEpoch) {
    if (compareEpoch(nextEpoch, epoch) <= 0) return false;
    epoch = { counter: nextEpoch.counter, actor: nextEpoch.actor };
    strokes.clear();
    deletedStrokeIds.clear();
    notifyChange();
    return true;
  }

  function snapshot() {
    return {
      epoch: { ...epoch },
      strokes: Array.from(strokes.values(), cloneStroke),
      deleted: Array.from(deletedStrokeIds)
    };
  }

  function applySnapshot(data) {
    if (disposed) return;
    if (!data || !isValidEpoch(data.epoch) || !Array.isArray(data.strokes)) return;
    if (data.strokes.length > MAX_INCOMING_STROKES) return;

    const ordering = compareEpoch(data.epoch, epoch);
    if (ordering < 0) return;
    if (ordering > 0) {
      epoch = { counter: data.epoch.counter, actor: data.epoch.actor };
      strokes.clear();
      deletedStrokeIds.clear();
    }

    if (Array.isArray(data.deleted)) {
      for (const id of data.deleted) {
        if (typeof id !== 'string' || id.length > 140) continue;
        deletedStrokeIds.add(id);
        strokes.delete(id);
      }
    }

    for (const item of data.strokes) {
      const stroke = makeSafeStroke(item, item?.userId);
      if (!stroke || compareEpoch(stroke.epoch, epoch) !== 0) continue;
      if (deletedStrokeIds.has(stroke.id)) continue;
      strokes.set(stroke.id, mergeStroke(strokes.get(stroke.id), stroke));
    }

    notifyChange();
  }

  canvasEvents.onMessage((message, context) => {
    if (disposed || !message || typeof message !== 'object') return;
    const senderId = context?.userId;

    if (message.type === 'clear') {
      if (isValidEpoch(message.epoch)) clearLocalBoard(message.epoch);
      return;
    }

    if (message.type === 'begin') {
      if (!isValidEpoch(message.epoch) || compareEpoch(message.epoch, epoch) !== 0) return;
      const stroke = makeSafeStroke({
        ...message.stroke,
        epoch: message.epoch,
        points: message.stroke?.points
      }, senderId);
      if (!stroke || deletedStrokeIds.has(stroke.id)) return;
      strokes.set(stroke.id, mergeStroke(strokes.get(stroke.id), stroke));
      notifyChange();
      return;
    }

    if (message.type === 'points') {
      if (!isValidEpoch(message.epoch) || compareEpoch(message.epoch, epoch) !== 0) return;
      if (!Array.isArray(message.points) || message.points.length > 200) return;
      if (!message.points.every(isValidPoint)) return;
      const stroke = strokes.get(message.id);
      if (!stroke || stroke.userId !== senderId || deletedStrokeIds.has(message.id)) return;
      const available = MAX_INCOMING_POINTS - stroke.points.length;
      if (available <= 0) return;
      stroke.points.push(...message.points.slice(0, available).map(([x, y]) => [x, y]));
      notifyChange();
      return;
    }

    if (message.type === 'end') {
      if (!isValidEpoch(message.epoch) || compareEpoch(message.epoch, epoch) !== 0) return;
      const stroke = strokes.get(message.id);
      if (stroke && stroke.userId === senderId) {
        stroke.complete = true;
        notifyChange();
      }
      return;
    }

    if (message.type === 'delete') {
      if (typeof message.id !== 'string' || !message.id.startsWith(`${senderId}:`)) return;
      const stroke = strokes.get(message.id);
      if (stroke && stroke.userId !== senderId) return;
      deletedStrokeIds.add(message.id);
      strokes.delete(message.id);
      notifyChange();
    }
  });

  snapshotAction.onRequest(() => snapshot());

  async function requestPeerSnapshot(peerId) {
    try {
      const remoteSnapshot = await snapshotAction.request(null, {
        target: peerId,
        timeoutMs: 7000
      });
      applySnapshot(remoteSnapshot);
    } catch (error) {
      // A peer can disappear while a snapshot request is in flight.
      callbacks.onDebug?.(`Snapshot from peer unavailable: ${error.message}`);
    }
  }

  room.onPeerJoin((peerId) => {
    if (disposed) return;
    notifyPresence();
    requestPeerSnapshot(peerId);
  }, { replay: true });
  room.onPeerLeave(() => notifyPresence());
  room.onUserJoin(() => notifyPresence());
  room.onUserLeave(() => notifyPresence());
  room.onError((error) => {
    callbacks.onError?.(error?.message || 'A room connection error occurred.');
    notifyPresence();
  });

  notifyPresence();

  return {
    userId,

    getStrokes() {
      return Array.from(strokes.values());
    },

    beginStroke({ color, size, point, tool = 'pen' }) {
      if (!isValidColor(color) || (tool !== 'pen' && tool !== 'eraser') || !Number.isFinite(size) || !isValidPoint(point)) {
        throw new Error('Invalid drawing settings.');
      }

      const id = `${userId}:${crypto.randomUUID()}`;
      const stroke = {
        id,
        userId,
        epoch: { ...epoch },
        color: tool === 'eraser' ? '#ffffff' : color,
        tool,
        size: Math.max(0.001, Math.min(0.08, size)),
        points: [[point[0], point[1]]],
        complete: false
      };

      strokes.set(id, stroke);
      notifyChange();
      sendEvent({ type: 'begin', stroke: cloneStroke(stroke), epoch: { ...epoch } });
      return id;
    },

    appendStrokePoints(id, points) {
      const stroke = strokes.get(id);
      if (!stroke || stroke.userId !== userId || compareEpoch(stroke.epoch, epoch) !== 0) return;
      const available = MAX_INCOMING_POINTS - stroke.points.length;
      if (available <= 0) return;
      const safePoints = points.filter(isValidPoint).slice(0, available);
      if (!safePoints.length) return;
      stroke.points.push(...safePoints.map(([x, y]) => [x, y]));
      notifyChange();
      sendEvent({ type: 'points', id, epoch: { ...epoch }, points: safePoints });
    },

    endStroke(id) {
      const stroke = strokes.get(id);
      if (!stroke || stroke.userId !== userId) return;
      stroke.complete = true;
      notifyChange();
      sendEvent({ type: 'end', id, epoch: { ...epoch } });
    },

    undoLastMine() {
      const ownStroke = Array.from(strokes.values()).reverse().find((stroke) => stroke.userId === userId);
      if (!ownStroke) return false;
      deletedStrokeIds.add(ownStroke.id);
      strokes.delete(ownStroke.id);
      notifyChange();
      sendEvent({ type: 'delete', id: ownStroke.id });
      return true;
    },

    clearAll() {
      const nextEpoch = { counter: epoch.counter + 1, actor: userId };
      clearLocalBoard(nextEpoch);
      sendEvent({ type: 'clear', epoch: nextEpoch });
    },

    getPresence() {
      return {
        peers: Object.keys(room.getPeers()).length,
        users: Object.keys(room.getUsers()).length + 1
      };
    },

    async leave() {
      if (disposed) return;
      disposed = true;
      await room.leave();
    }
  };
}
