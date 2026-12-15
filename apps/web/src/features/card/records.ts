import { useState, useEffect } from "react";
import {
  restore,
  snapshot,
  type Restored,
  type Sample,
} from "../../../../../packages/garment/src/sample";
import { loadEngine } from "../garment/engine";
import { describe } from "./poster";

export function randomId() {
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_");
}

export type Entry = {
  id: string;
  title: string;
  subtitle: string;
  at: string;
  thumbnail?: string;
  shareId?: string;
};

// 正式设计存储接入前，按设计编号读取本机版本或服务端只读快照。
// 列表与完整记录分表，打开作品夹不读取所有原谱和配图。
async function transaction<T>(
  mode: IDBTransactionMode,
  run: (tx: IDBTransaction) => IDBRequest<T>,
) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("wenaissance-cards", 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("index", { keyPath: "id" });
      request.result.createObjectStore("designs");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(["index", "designs"], mode);
      tx.onabort = () => reject(tx.error);
      try {
        const result = run(tx);
        tx.oncomplete = () => resolve(result.result);
      } catch (error) {
        tx.abort();
        reject(error);
      }
    });
  } finally {
    db.close();
  }
}
export async function historyList(): Promise<Entry[]> {
  const rows = await transaction("readonly", (tx) =>
    tx.objectStore("index").getAll(),
  );
  return rows.sort((a, b) => b.at.localeCompare(a.at));
}
export function removeLocal(id: string) {
  return transaction("readwrite", (tx) => {
    tx.objectStore("designs").delete(id);
    return tx.objectStore("index").delete(id);
  });
}
export async function publishedId(id: string) {
  const item: Entry | undefined = await transaction("readonly", (tx) =>
    tx.objectStore("index").get(id),
  );
  return item?.shareId;
}

export async function attachShare(id: string, shareId: string) {
  await transaction("readwrite", (tx) => {
    const index = tx.objectStore("index");
    const request = index.get(id);
    request.onsuccess = () => {
      if (request.result) index.put({ ...request.result, shareId });
      else tx.abort();
    };
    return request;
  });
}
export async function saveLocal(
  sample: Sample,
  hero: HTMLCanvasElement | null,
  shareId?: string,
) {
  const at = new Date().toISOString();
  const id = `local-${randomId()}`;
  const { title, subtitle } = describe(sample);
  const entry: Entry = { title, subtitle, id, at, shareId };
  if (hero) {
    const thumb = document.createElement("canvas");
    thumb.width = 336;
    thumb.height = 400;
    const ctx = thumb.getContext("2d");
    if (ctx) {
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(hero, 0, 0, 336, 400);
    }
    entry.thumbnail = thumb.toDataURL();
  }
  const design = snapshot(sample, at, `ds_${id}`);
  await transaction("readwrite", (tx) => {
    tx.objectStore("designs").add(design, id);
    return tx.objectStore("index").add(entry);
  });
  return id;
}

export function useRecord(id: string, viewer = false) {
  const [result, setResult] = useState<Restored | null>();
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function read() {
      if (!viewer && /^local-[A-Za-z0-9_-]+$/.test(id)) {
        return transaction("readonly", (tx) =>
          tx.objectStore("designs").get(id),
        );
      }
      if (!/^ds_[A-Za-z0-9_-]+$/.test(id)) return;
      const response = await fetch(`/api/designs/${id}`, { signal });
      if (response.ok) return response.json();
    }
    void read()
      .then((data) => (data ? restore(loadEngine, data, !viewer) : null))
      .then((value) => {
        if (!signal.aborted) setResult(value);
      })
      .catch(() => {
        if (!signal.aborted) setResult(null);
      });
    return () => controller.abort();
  }, [id, viewer]);
  return result;
}
