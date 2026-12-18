// Keeps each room's board in this browser so a refresh does not lose it.
const DB_NAME = 'sketch-now';
const STORE = 'boards';
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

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
    transaction.oncomplete = () => resolve(request.result?.board ?? null);
    transaction.onerror = () => reject(transaction.error);
  });
}

export async function saveBoard(roomId, board) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE, 'readwrite');
    transaction.objectStore(STORE).put({ board, savedAt: Date.now() }, roomId);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}
