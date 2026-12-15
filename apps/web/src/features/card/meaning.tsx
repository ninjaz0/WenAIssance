import { useEffect, useState } from "react";
import {
  usedSlots,
  type Sample,
} from "../../../../../packages/garment/src/sample";

type Note = {
  id: string;
  name: string;
  definition: string;
  meaning: string;
  citations: string[];
  verified: { status: string };
};
export function Meaning({ sample }: { sample: Sample }) {
  const collection = sample.collection;
  const [entries, setEntries] = useState<Note[]>([]);
  const keys = JSON.stringify([
    ...new Set(
      usedSlots(sample).flatMap((slot) =>
        Object.values(collection?.records[slot].motifs ?? {})
          .map((m) => m.kb)
          .filter(Boolean),
      ),
    ),
  ]);
  useEffect(() => {
    if (keys === "[]") return;
    const ac = new AbortController();
    const ids = new Set<string>(JSON.parse(keys));
    fetch("/api/kb", { signal: ac.signal })
      .then((response) => (response.ok ? response.json() : []))
      .then((items: Note[]) => {
        if (!ac.signal.aborted)
          setEntries(
            items.filter(
              (item) =>
                ids.has(item.id) &&
                item.verified.status === "verified" &&
                item.citations.length > 0,
            ),
          );
      })
      .catch(() => {
        /* 知识服务不可用时只展示原始署名。 */
      });
    return () => ac.abort();
  }, [keys]);
  return entries.map((entry) => (
    <section key={entry.id}>
      <h3>{entry.name} · 纹样解读</h3>
      <p>
        {entry.definition} {entry.meaning}
      </p>
      {entry.citations.map((c) => (
        <p className="dc-cite" key={c}>
          {/^https?:\/\//.test(c) ? (
            <a href={c} target="_blank" rel="noreferrer">
              {c}
            </a>
          ) : (
            c
          )}
        </p>
      ))}
    </section>
  ));
}
