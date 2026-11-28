const DB_NAME = "listen-history";
const DB_VERSION = 1;
const isNative = Boolean(window.Capacitor?.isNativePlatform?.());

function openWebDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains("history")) {
        request.result.createObjectStore("history", {keyPath: "detectedAt"});
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function makeNativeStore() {
  const {CapacitorSQLite, SQLiteConnection} = await import("@capacitor-community/sqlite");
  const sqlite = new SQLiteConnection(CapacitorSQLite);
  const db = await sqlite.createConnection("listen-history", false, "no-encryption", DB_VERSION, false);
  await db.open();
  await db.execute("CREATE TABLE IF NOT EXISTS history (detected_at TEXT PRIMARY KEY NOT NULL, payload TEXT NOT NULL)");
  return {
    async load() {
      const rows = (await db.query("SELECT payload FROM history ORDER BY detected_at DESC LIMIT 60")).values || [];
      return rows.map(row => JSON.parse(row.payload));
    },
    async saveAll(items) {
      await db.execute("DELETE FROM history");
      for (const item of items) {
        await db.run("INSERT OR REPLACE INTO history(detected_at,payload) VALUES (?,?)",
          [item.detectedAt, JSON.stringify(item)]);
      }
    },
  };
}

async function makeWebStore() {
  const db = await openWebDb();
  function transaction(mode, action) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction("history", mode);
      const request = action(tx.objectStore("history"));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
      tx.onabort = () => reject(tx.error);
    });
  }
  return {
    load: async () => (await transaction("readonly", store => store.getAll()))
      .sort((a,b) => (b.detectedAt || "").localeCompare(a.detectedAt || "")).slice(0,60),
    async saveAll(items) {
      await transaction("readwrite", store => {
        store.clear();
        for (const item of items) store.put({...item, detectedAt:item.detectedAt || new Date().toISOString()});
        return store.getAll();
      });
    },
  };
}

export const historyStorageReady = (isNative ? makeNativeStore() : makeWebStore()).then(store => ({
  load: () => store.load(),
  saveAll: items => store.saveAll(items),
}));
window.listenHistoryStorage = historyStorageReady;
