import {
  type Design,
  type Outfit,
  type Step,
  upgradeLegacyDesign,
  validateDesign,
  type Wenpu,
} from "@wenaissance/contracts";
import { useSyncExternalStore } from "react";
import demo from "../../../../contracts/fixtures/design/demo.json";

type Recognition = Design["recognition"];
const prefix = "wenaissance:v0.1:design:";
const listeners = new Set<() => void>();

function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => listeners.delete(notify);
}

// 各组件共享同一个快照。冻结的是从 JSON 读出的副本，调用方的输入仍可用。
function freeze(value: unknown) {
  if (value && typeof value === "object") {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
}

// legacy 只在读取本地缓存时为 true：收口前的旧设计里不合规的解纹、识纹快照置为 null。
function decode(json: string, legacy = false): Design {
  const parsed: unknown = JSON.parse(json);
  const design = legacy ? upgradeLegacyDesign(parsed) : parsed;
  if (!validateDesign(design)) {
    const path = validateDesign.errors?.[0]?.instancePath;
    throw new Error(`设计不符合契约，位置 ${path || "/"}`);
  }
  // 与 /api/designs 一致，分区指向槽位，槽位再指向设计内的纹谱。
  const { outfit, wenpus } = design;
  if (outfit) {
    for (const key of Object.values(outfit.patterns))
      if (!Object.hasOwn(wenpus, key)) throw new Error(`找不到纹谱 ${key}`);
    for (const { slot } of Object.values(outfit.assign))
      if (!Object.hasOwn(outfit.patterns, slot))
        throw new Error(`找不到着纹槽位 ${slot}`);
  }
  freeze(design);
  return design;
}

// /workbench/demo 与 /garment/demo 共用示例副本，刷新后恢复种子。
const designs = new Map([[demo.id, decode(JSON.stringify(demo))]]);

function read(id: string): Design | undefined {
  const current = designs.get(id === "demo" ? demo.id : id);
  if (current) return current;
  try {
    const json = localStorage.getItem(prefix + id);
    if (json === null) return;
    const stored = decode(json, true);
    if (stored.id !== id) return;
    designs.set(id, stored);
    return stored;
  } catch {
    // 无权读取或记录损坏时按缺失处理，不覆盖原始数据。
    return undefined;
  }
}

function required(id: string): Design {
  const design = read(id);
  if (!design) throw new Error(`找不到设计 ${id}`);
  return design;
}

function save(next: Design): Design {
  const json = JSON.stringify(next);
  const design = decode(json);
  if (design.id !== demo.id) {
    try {
      localStorage.setItem(prefix + design.id, json);
    } catch (cause) {
      throw new Error("无法保存设计，请检查本地存储权限和可用空间", { cause });
    }
  }
  designs.set(design.id, design);
  for (const notify of listeners) notify();
  return design;
}

export function createDesign(init: {
  name?: string;
  source?: Design["source"];
  main: Wenpu;
  steps?: Step[];
}): Design {
  const now = new Date().toISOString();
  // 局域网 HTTP 也可使用 getRandomValues。
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const id = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return save({
    version: "0.1",
    id: `ds_${id}`,
    name: init.name ?? (init.main.name || "未命名设计"),
    created: now,
    updated: now,
    source: init.source ?? { image: null, analysis: null, refs: [] },
    wenpus: { main: init.main },
    outfit: null,
    recognition: null,
    steps: init.steps ?? [],
  });
}

export function useDesign(id: string): Design | undefined {
  const snapshot = () => read(id);
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

function update(design: Design, step?: Step) {
  save({
    ...design,
    updated: new Date().toISOString(),
    steps: step ? [...design.steps, step] : design.steps,
  });
}

export function updateWenpu(
  id: string,
  slot: string,
  next: Wenpu,
  step?: Step,
): void {
  const design = required(id);
  update({ ...design, wenpus: { ...design.wenpus, [slot]: next } }, step);
}

export function setOutfit(
  id: string,
  outfit: Outfit | null,
  step?: Step,
): void {
  update({ ...required(id), outfit }, step);
}

export function setRecognition(id: string, r: Recognition): void {
  update({ ...required(id), recognition: r });
}

export function exportDesign(id: string): Design {
  return structuredClone(required(id));
}
