// Board state shared by every peer. Everything here merges in any order:
// strokes are ordered by (seq, id), deletes only accumulate, and a clear is a
// record listing the strokes it hides, which a later "undo clear" can revoke.

const MAX_POINTS = 12_000;
const MAX_STROKES = 20_000;
const MAX_REMOVED_IDS = 100_000;
const MAX_SEQ = 1e12;
const KEPT_CLEARS = 3;

const isValidId = (id) => typeof id === 'string' && id.length > 0 && id.length <= 140;
const isValidSeq = (seq) => Number.isSafeInteger(seq) && seq >= 0 && seq <= MAX_SEQ;
const compare = (left, right) => left.seq - right.seq || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0);

export function isValidPoint(point) {
  return (
    Array.isArray(point) &&
    point.length === 2 &&
    point.every((value) => Number.isFinite(value) && value >= 0 && value <= 1)
  );
}

// 'ink' and 'paper' are drawn in whichever color suits the viewer's theme.
export function isValidColor(color) {
  return color === 'ink' || color === 'paper' || (typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color));
}

function makeSafeStroke(data) {
  if (!data || typeof data !== 'object') return null;
  if (typeof data.userId !== 'string' || !isValidId(data.id) || !data.id.startsWith(`${data.userId}:`)) return null;
  if (data.tool !== 'pen' && data.tool !== 'eraser') return null;
  if (!isValidSeq(data.seq) || !isValidColor(data.color)) return null;
  if (!Number.isFinite(data.size) || data.size < 0.001 || data.size > 0.08) return null;
  if (!Array.isArray(data.points) || data.points.length < 1 || data.points.length > MAX_POINTS) return null;
  if (!data.points.every(isValidPoint)) return null;

  return {
    id: data.id,
    userId: data.userId,
    seq: data.seq,
    color: data.color,
    tool: data.tool,
    size: data.size,
    points: data.points.map(([x, y]) => [x, y]),
    complete: Boolean(data.complete)
  };
}

export function createBoard() {
  const strokes = new Map();
  const deleted = new Set();
  const clears = new Map();
  let lastSeq = 0;
  let visibleCache = null;

  const activeClears = () => Array.from(clears.values()).filter((clear) => !clear.undone).sort(compare);

  // Only recent clears can be undone; older ones become permanent deletes.
  function settle() {
    visibleCache = null;
    for (const clear of activeClears().slice(0, -KEPT_CLEARS)) {
      for (const id of clear.ids) deleted.add(id);
      clears.delete(clear.id);
    }
    for (const id of deleted) strokes.delete(id);
  }

  function visible() {
    if (!visibleCache) {
      const hidden = new Set(activeClears().flatMap((clear) => clear.ids));
      visibleCache = Array.from(strokes.values()).filter((stroke) => !hidden.has(stroke.id)).sort(compare);
    }
    return visibleCache;
  }

  function addStroke(data) {
    const stroke = makeSafeStroke(data);
    if (!stroke || deleted.has(stroke.id)) return null;
    const existing = strokes.get(stroke.id);
    if (existing) {
      // Points arrive in order, so the longer copy contains the shorter one.
      if (stroke.points.length > existing.points.length) existing.points = stroke.points;
      existing.complete ||= stroke.complete;
      return existing;
    }
    if (strokes.size >= MAX_STROKES) return null;
    lastSeq = Math.max(lastSeq, stroke.seq);
    strokes.set(stroke.id, stroke);
    visibleCache = null;
    return stroke;
  }

  function addPoints(id, userId, points) {
    const stroke = strokes.get(id);
    if (!stroke || stroke.userId !== userId || !Array.isArray(points)) return [];
    const accepted = points.filter(isValidPoint).slice(0, MAX_POINTS - stroke.points.length);
    for (const [x, y] of accepted) stroke.points.push([x, y]);
    return accepted;
  }

  function completeStroke(id, userId) {
    const stroke = strokes.get(id);
    if (!stroke || stroke.userId !== userId) return false;
    stroke.complete = true;
    return true;
  }

  function deleteStroke(id) {
    deleted.add(id);
    settle();
  }

  function addClear(data) {
    if (!data || !isValidId(data.id) || !isValidSeq(data.seq) || !Array.isArray(data.ids)) return false;
    const undone = Boolean(data.undone) || Boolean(clears.get(data.id)?.undone);
    lastSeq = Math.max(lastSeq, data.seq);
    clears.set(data.id, {
      id: data.id,
      seq: data.seq,
      undone,
      ids: undone ? [] : data.ids.filter(isValidId).slice(0, MAX_STROKES)
    });
    settle();
    return true;
  }

  function undoableClear() {
    return activeClears().reverse().find((clear) => clear.ids.some((id) => strokes.has(id))) ?? null;
  }

  return {
    visible,
    addStroke,
    addPoints,
    completeStroke,
    deleteStroke,
    addClear,
    nextSeq: () => lastSeq + 1,
    canUndoClear: () => undoableClear() !== null,

    clear(id) {
      const ids = visible().map((stroke) => stroke.id);
      if (!ids.length) return null;
      const clear = { id, seq: lastSeq + 1, ids, undone: false };
      addClear(clear);
      return clear;
    },

    undoClear() {
      const clear = undoableClear();
      if (!clear) return null;
      const undone = { id: clear.id, seq: clear.seq, ids: [], undone: true };
      addClear(undone);
      return undone;
    },

    snapshot: () => structuredClone({
      strokes: Array.from(strokes.values()),
      deleted: Array.from(deleted),
      clears: Array.from(clears.values())
    }),

    merge(data) {
      if (!data || typeof data !== 'object') return;
      if (Array.isArray(data.deleted)) {
        for (const id of data.deleted.slice(0, MAX_REMOVED_IDS)) if (isValidId(id)) deleted.add(id);
      }
      if (Array.isArray(data.strokes)) data.strokes.slice(0, MAX_STROKES).forEach(addStroke);
      if (Array.isArray(data.clears)) data.clears.slice(0, 1000).forEach(addClear);
      settle();
    }
  };
}
