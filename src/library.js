let database;

function openDatabase() {
  database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('judu-library', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('catalog', { keyPath: 'key' });
      request.result.createObjectStore('documents', { keyPath: 'key' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return database;
}

async function lookup(store, operation) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const request = operation(db.transaction(store).objectStore(store));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export function listLibrary() {
  return lookup('catalog', store => store.getAll());
}

export function loadFromLibrary(key) {
  return lookup('documents', store => store.get(key));
}

async function updateLibrary(write) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(['catalog', 'documents'], 'readwrite');
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
    try {
      write(transaction.objectStore('catalog'), transaction.objectStore('documents'));
    } catch (error) {
      transaction.abort();
      reject(error);
    }
  });
}

export function saveToLibrary(source, reading) {
  const { key, file, title, filename } = source;
  return updateLibrary((catalog, documents) => {
    catalog.put({ key, filename });
    documents.put({ key, source: { key, file, title, filename }, reading });
  });
}

export function removeFromLibrary(key) {
  return updateLibrary((catalog, documents) => {
    catalog.delete(key);
    documents.delete(key);
  });
}
