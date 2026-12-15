import { useEffect, useState } from "react";
import { examples, makeCollection } from "./engine";
import { palettes, samples } from "./fabric";

export const original = "回纹与团花";
type Example = keyof typeof examples;
export type PatternName = Example | typeof original;
const names = [original, ...(Object.keys(examples) as Example[])] as const;

export async function loadPattern(name: PatternName) {
  if (name === original) return;
  const example = await examples[name]().catch(() => {
    throw Error("无法载入示例");
  });
  return {
    input: example.default,
    files: "attachments" in example ? example.attachments : undefined,
  };
}

export function PatternLibrary({
  color,
  selected,
  imported,
  busy,
  choose,
}: {
  color: number;
  selected: PatternName | "custom";
  imported?: string;
  busy: boolean;
  choose: (name: PatternName) => void;
}) {
  const [tiles, setTiles] = useState<Partial<Record<PatternName, string>>>({});
  const [hover, setHover] = useState<PatternName>();
  useEffect(() => {
    let disposed = false;
    // 缩略图与上身用同一份配方，缺少某个预览时保留该示例的文字入口。
    async function thumbnail(name: PatternName) {
      const example = await loadPattern(name);
      if (!example) return samples[color].main.svg;
      const result = await makeCollection(example.input, color, example.files);
      return result.tiles.main.svg;
    }
    void Promise.allSettled(names.map(thumbnail)).then((results) => {
      if (disposed) return;
      const next: Partial<Record<PatternName, string>> = {};
      results.forEach((result, i) => {
        if (result.status === "fulfilled") next[names[i]] = result.value;
      });
      setTiles(next);
    });
    return () => {
      disposed = true;
    };
  }, [color]);
  return (
    <fieldset disabled={busy} className="g-library" aria-label="纹谱来源">
      <legend>纹样</legend>
      <small>{hover ?? (selected === "custom" ? imported : selected)}</small>
      <div>
        {names.map((name) => {
          const svg = tiles[name];
          return (
            <button
              type="button"
              key={name}
              aria-pressed={selected === name}
              aria-label={`使用纹样 ${name}`}
              title={name}
              onPointerEnter={(e) => {
                if (e.pointerType === "mouse") setHover(name);
              }}
              onPointerLeave={() => setHover(undefined)}
              onFocus={() => setHover(name)}
              onBlur={() => setHover(undefined)}
              onClick={() => choose(name)}
            >
              {svg ? (
                <img
                  alt=""
                  style={{ backgroundColor: palettes[color].base }}
                  src={`data:image/svg+xml,${encodeURIComponent(svg)}`}
                />
              ) : (
                name.slice(0, 2)
              )}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}
