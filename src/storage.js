// Keeps each room's board in this browser so a refresh does not lose it.
const DB_NAME = 'sketch-now';
const STORE = 'boards';
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const SHAPE = '16:9';

// Boards saved before the switch to 16:9 were 4:3. Centering them at the same
// height keeps their proportions, which narrows x to the middle 75%.
export function widenBoard(board) {
  return {
    ...board,
    strokes: board.strokes.map((stroke) => ({
      ...stroke,
      points: stroke.points.map(([x, y]) => [0.125 + x * 0.75, y])
    }))
  };
}

let database;

function openDatabase() {
  database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return database;
}

export async function loadBoard(roomId) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE, 'readwrite');
    const store = transaction.objectStore(STORE);
    const request = store.get(roomId);
    store.openCursor().onsuccess = (event) => {
      const cursor = event.target.result;
      if (!cursor) return;
      if (cursor.key !== roomId && Date.now() - cursor.value.savedAt > MAX_AGE_MS) cursor.delete();
      cursor.continue();
    };
    transaction.oncomplete = () => {
      const saved = request.result;
      if (!saved) resolve(null);
      else resolve(saved.shape === SHAPE ? saved.board : widenBoard(saved.board));
    };
    transaction.onerror = () => reject(transaction.error);
  });
}

export async function saveBoard(roomId, board) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE, 'readwrite');
    transaction.objectStore(STORE).put({ board, shape: SHAPE, savedAt: Date.now() }, roomId);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}
