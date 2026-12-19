// 兼容原 localStorage 键。某个文件切换到备用存储后，优先读取较新的副本。
window.createGuideStorage = function createGuideStorage(prefix, lastKey) {
  const cache = new Map();
  let db, readError;
  function prepare() {
    return new Promise((resolve) => {
      let request;
      try {
        if (!window.indexedDB) return resolve();
        request = indexedDB.open("wen-label-offline", 1);
      } catch {
        return resolve();
      }
      request.onupgradeneeded = () =>
        request.result.createObjectStore("progress");
      request.onerror = () => resolve();
      request.onblocked = () => {
        request.onsuccess = () => request.result.close();
        resolve();
      };
      request.onsuccess = () => {
        const connection = request.result;
        try {
          const tx = connection.transaction("progress");
          const cursor = tx
            .objectStore("progress")
            .openCursor(IDBKeyRange.bound(prefix, `${prefix}\uffff`));
          const found = [];
          cursor.onsuccess = () => {
            const item = cursor.result;
            if (!item) return;
            found.push([item.key, item.value]);
            item.continue();
          };
          tx.onabort = () => {
            connection.close();
            resolve();
          };
          tx.oncomplete = () => {
            db = connection;
            for (const [key, value] of found) cache.set(key, value);
            db.onversionchange = () => {
              connection.close();
              db = null;
            };
            resolve();
          };
        } catch {
          connection.close();
          resolve();
        }
      };
    });
  }

  function read(key) {
    if (cache.has(key)) return cache.get(key);
    try {
      return localStorage.getItem(key);
    } catch (err) {
      readError = err;
      return null;
    }
  }

  function save(key, value, last) {
    let error = readError;
    if (!error && !cache.has(key) && !cache.has(lastKey)) {
      try {
        localStorage.setItem(key, value);
        localStorage.setItem(lastKey, last);
        return null;
      } catch (err) {
        error = readError = err;
      }
    }
    // 即使两种存储都被禁用，也保留本标签页中各任务各署名的内容。
    // 仅打开任务时不要让空记录遮住旧版可能已成功写入的标注。
    if (value !== "{}") cache.set(key, value);
    cache.set(lastKey, last);
    if (!db) throw error || new Error("storage unavailable");
    return new Promise((resolve, reject) => {
      const tx = db.transaction("progress", "readwrite");
      tx.oncomplete = resolve;
      tx.onabort = () =>
        reject(tx.error || error || new Error("transaction aborted"));
      const store = tx.objectStore("progress");
      if (value !== "{}") store.put(value, key);
      store.put(last, lastKey);
    });
  }
  return { prepare, read, save };
};
