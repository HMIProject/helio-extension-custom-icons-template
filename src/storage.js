// Keeps icons and settings in the browser's IndexedDB, so they are still there
// on the next visit. IndexedDB is local to the browser; nothing is sent anywhere.
const DB_NAME = "helio-custom-icons";
const DB_VERSION = 1;
/** Object stores: file name -> SVG text, and setting name -> value. */
const ICONS = "icons";
const SETTINGS = "settings";

/** Tells other open tabs of this page that the stored data changed. */
const channel = new BroadcastChannel(DB_NAME);

/** The open database, or null if the browser does not allow storing data. */
let db = null;

function toPromise(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/** Opens the database. Returns false if data cannot be kept, e.g. because the browser blocks it. */
export async function openStorage() {
  try {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(ICONS);
      request.result.createObjectStore(SETTINGS);
    };
    db = await toPromise(request);
    return true;
  } catch (error) {
    console.warn("IndexedDB is not available:", error);
    return false;
  }
}

/** Returns `{ icons: Map<fileName, svg>, settings: {...} }`. */
export async function loadAll() {
  if (!db) return { icons: new Map(), settings: {} };
  const transaction = db.transaction([ICONS, SETTINGS]);
  const readStore = async (name) => {
    const store = transaction.objectStore(name);
    const [keys, values] = await Promise.all([toPromise(store.getAllKeys()), toPromise(store.getAll())]);
    return keys.map((key, i) => [key, values[i]]);
  };
  const [icons, settings] = await Promise.all([readStore(ICONS), readStore(SETTINGS)]);
  return { icons: new Map(icons), settings: Object.fromEntries(settings) };
}

/** Runs `change` on one store; either everything is saved or nothing. */
function write(storeName, change) {
  if (!db) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(storeName, "readwrite");
    transaction.oncomplete = () => {
      channel.postMessage("changed");
      resolve();
    };
    transaction.onabort = () => {
      const full = transaction.error?.name === "QuotaExceededError";
      reject(full ? new Error("The browser's storage is full. Nothing was saved.") : transaction.error);
    };
    change(transaction.objectStore(storeName));
  });
}

/** Saves the difference between two icon maps. */
export function saveIcons(before, after) {
  return write(ICONS, (store) => {
    for (const fileName of before.keys()) if (!after.has(fileName)) store.delete(fileName);
    for (const [fileName, svg] of after) if (before.get(fileName) !== svg) store.put(svg, fileName);
  });
}

export function saveSettings(settings) {
  return write(SETTINGS, (store) => {
    for (const [name, value] of Object.entries(settings)) store.put(value, name);
  });
}

/** Calls `listener` when another tab saved something. */
export function onExternalChange(listener) {
  channel.addEventListener("message", listener);
}
