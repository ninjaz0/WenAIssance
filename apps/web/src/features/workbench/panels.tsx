import type { Diagnostic, Layer, Wenpu } from "@wenaissance/contracts";
import { Button, ColorField, colorSets, Panel, Select } from "@wenaissance/ui";
import { useRef } from "react";
import { renderTile, toText } from "../../../../../packages/wenpu/src/index";
import { layerCost } from "./complexity";
import {
  type Edit,
  type Location,
  layerNames,
  locate,
  newLayer,
} from "./editor";
import { Icon } from "./icon";
import { useDiagnostics } from "./use-diagnostics";

function Thumbnail({ w, layer }: { w: Wenpu; layer: Layer }) {
  if (layer.type === "fill")
    return (
      <i
        style={{
          backgroundColor: w.palette.find((c) => c.id === layer.color)?.hex,
        }}
      />
    );
  if (
    layerCost(w, layer).cost > 50 ||
    layer.items.some((item) => w.motifs[item.motif]?.kind === "raster")
  )
    return (
      <i>
        <Icon name="layers" />
      </i>
    );
  const { svg } = renderTile(w, { layers: [layer.id] });
  return (
    <img
      alt=""
      width={38}
      height={38}
      src={`data:image/svg+xml,${encodeURIComponent(svg)}`}
    />
  );
}
export function Layers({
  w,
  current,
  select,
  edit,
}: {
  w: Wenpu;
  current: Layer;
  select: (id: string) => void;
  edit: Edit;
}) {
  const opacity = useRef(new Map<string, number>());
  return (
    <Panel compact className="wb-layers">
      <div className="wb-line">
        <h2>
          <Icon name="layers" />
          图层 <span>{w.layers.length}</span>
        </h2>
        <div className="wb-tools">
          <div className="wb-add" title="添加图层">
            <Icon name="plus" />
            <Select
              aria-label="添加图层"
              value=""
              onChange={(e) =>
                edit(newLayer(w, e.currentTarget.value as Layer["type"]))
              }
            >
              <option value="" disabled>
                添加图层
              </option>
              {Object.entries(layerNames).map(([type, name]) => (
                <option
                  key={type}
                  value={type}
                  disabled={type === "fill" && w.palette.length === 0}
                >
                  {name}
                  {type === "fill" && !w.palette.length && "（需要色卡）"}
                </option>
              ))}
            </Select>
          </div>
          <Button
            aria-label="删除选中图层"
            title={w.layers.length === 1 ? "至少保留一个图层" : "删除选中图层"}
            disabled={w.layers.length === 1}
            onClick={() => edit({ op: "remove_layer", layer: current.id })}
          >
            <Icon name="remove" />
          </Button>
        </div>
      </div>
      <div className="wb-stack">
        {w.layers.toReversed().map((layer) => {
          const hidden = layer.opacity === 0;
          const label = layer.id === "main" ? "主图层" : layer.id;
          const action = (hidden ? "显示" : "隐藏") + label;
          return (
            <div
              className="wb-row"
              data-selected={current === layer}
              key={layer.id}
            >
              <Button
                className="wb-layer"
                aria-pressed={current === layer}
                onClick={() => select(layer.id)}
              >
                <Thumbnail w={w} layer={layer} />
                <span>
                  {label}
                  <small>
                    {layerNames[layer.type]}
                    {layer.type !== "fill" && ` · ${layer.group}`}
                  </small>
                </span>
              </Button>
              <Button
                aria-label={action}
                title={action}
                onClick={() => {
                  if (!hidden)
                    opacity.current.set(layer.id, layer.opacity ?? 1);
                  edit({
                    op: "set_layer",
                    layer: layer.id,
                    opacity: hidden ? (opacity.current.get(layer.id) ?? 1) : 0,
                  });
                }}
              >
                <Icon name={hidden ? "hidden" : "eye"} />
              </Button>
            </div>
          );
        })}
      </div>
    </Panel>
  );
}

export function Palette({ w, edit }: { w: Wenpu; edit: Edit }) {
  const palette = w.palette;
  return (
    <Panel compact className="wb-palette">
      <div className="wb-line">
        <h2>
          <Icon name="palette" />
          色卡 <span>{palette.length}</span>
        </h2>
        <Button
          title="轮换色序"
          aria-label="轮换色序"
          disabled={palette.length < 2}
          onClick={() => {
            edit({
              op: "swap_palette",
              palette: palette.map(({ id }, i) => ({
                ...palette[(i + 1) % palette.length],
                id,
              })),
            });
          }}
        >
          <Icon name="swap" />
        </Button>
      </div>
      <div className="wb-colors">
        {palette.map((c) => (
          <ColorField
            key={c.id}
            label={
              c.name || (c.id === "paper" ? "纸" : c.id === "ink" ? "墨" : c.id)
            }
            value={c.hex}
            onCommit={(hex) =>
              edit({
                op: "set_color",
                color: c.id,
                hex,
                name: null,
                approx: false,
              })
            }
          />
        ))}
      </div>
      <div className="wb-presets">
        {colorSets.map(({ name, colors }) => {
          const selected = palette.every(
            (c, i) => i >= colors.length || c.hex === colors[i],
          );
          return (
            <Button
              key={name}
              aria-label={`套用${name}色卡`}
              title={palette.length > 4 ? "替换前四色" : name}
              aria-pressed={selected}
              onClick={() => {
                if (!selected)
                  edit({
                    op: "swap_palette",
                    palette: palette.map((c, i) =>
                      i < colors.length
                        ? { ...c, hex: colors[i], name: null, approx: false }
                        : c,
                    ),
                  });
              }}
            >
              <span>
                {colors.map((color) => (
                  <i key={color} style={{ backgroundColor: color }} />
                ))}
              </span>
              {name}
            </Button>
          );
        })}
      </div>
    </Panel>
  );
}

const levels = { error: "错误", warning: "警告", hint: "提示" };
function suggestion(value: unknown) {
  if (typeof value === "number") return String(Number(value.toFixed(4)));
  if (typeof value === "boolean") return value ? "开启" : "关闭";
  return typeof value === "string" ? value : JSON.stringify(value);
}

export function Inspector({
  w,
  highlight,
}: {
  w: Wenpu;
  highlight: (target: Location) => void;
}) {
  const diagnostics = useDiagnostics(w);
  return (
    <Panel compact className="wb-inspector">
      <h2>
        <Icon name="inspector" />
        检查器
      </h2>
      <div aria-live="polite">
        <Diagnostics diagnostics={diagnostics} w={w} highlight={highlight} />
      </div>
    </Panel>
  );
}

// 历史回合的路径指向当时的候选，只有当前检查器可以定位到画布。
export function Diagnostics({
  diagnostics,
  w,
  highlight,
}: {
  diagnostics: Diagnostic[] | undefined;
  w?: Wenpu;
  highlight?: (target: Location) => void;
}) {
  return (
    <div className="wb-diagnostics">
      {!diagnostics && <p className="wb-muted">正在检查…</p>}
      {diagnostics?.length === 0 && (
        <p className="wb-ok">
          <Icon name="check" />
          检查通过
        </p>
      )}
      {(Object.keys(levels) as Diagnostic["level"][]).map((level) => {
        const group = diagnostics?.filter((d) => d.level === level);
        if (!group?.length) return null;
        return (
          <div key={level} data-level={level}>
            <h3>
              {levels[level]} · {group.length}
            </h3>
            {group.map((d) => {
              const target = w && locate(w, d.path);
              const content = (
                <>
                  <b>{d.rule}</b>{" "}
                  {target?.item !== undefined && `实例 ${target.item + 1} · `}
                  {d.message}
                  {d.suggest != null && (
                    <small>建议值 {suggestion(d.suggest)}</small>
                  )}
                </>
              );
              const key = `${d.rule}-${d.path}-${d.message}`;
              return target && highlight ? (
                <Button
                  key={key}
                  title="在预览中定位"
                  onClick={() => highlight(target)}
                >
                  {content}
                </Button>
              ) : (
                <p key={key}>{content}</p>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

export function TextView({ w }: { w: Wenpu }) {
  return (
    <Panel compact>
      <details className="wb-fold wb-text">
        <summary>
          <Icon name="text" />
          纹谱文本<span>只读</span>
          <Icon name="down" />
        </summary>
        <pre>{toText(w)}</pre>
      </details>
    </Panel>
  );
}
