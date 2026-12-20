// 着纹的两组轮换快照只供制卡回读，不能当成新的工作台原稿。
export function canEditSlot(slot: string) {
  return !/^fit[AB]_/.test(slot);
}

export function tryOnPath(designId: string, slot: string) {
  const query = new URLSearchParams({ from: "workbench", slot });
  return `/garment/${designId}?${query}`;
}

export function workbenchUrl(id: string, slot = "main") {
  const path = `/workbench/${id}`;
  return slot === "main" ? path : `${path}?${new URLSearchParams({ slot })}`;
}
