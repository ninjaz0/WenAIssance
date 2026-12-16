import type { Item, Layer, Motif, Wenpu } from "@wenaissance/contracts";
import { NumberField, Select, Switch } from "@wenaissance/ui";
import {
  newWanParams,
  paramValue,
  ruyiParams,
  symmetry,
  wanStroke,
  wanStyle,
  wanStyles,
} from "../../../../../packages/wenpu/src/index";
import {
  type Edit,
  generatorNames,
  incompatible,
  type Pattern,
} from "./editor";
import { Icon } from "./icon";

const names: Record<string, string> = {
  p1: "平移",
  p2: "二重旋转",
  pm: "镜像",
  pg: "滑移反射",
  cm: "带心镜像",
  pmm: "双向镜像",
  pmg: "镜像与滑移",
  pgg: "双向滑移",
  cmm: "带心双镜像",
  p4: "四重旋转",
  p4m: "四重旋转与镜像",
  p4g: "四重旋转与滑移",
  p3: "三重旋转",
  p3m1: "三重旋转与镜像",
  p31m: "三重旋转与镜像",
  p6: "六重旋转",
  p6m: "六重旋转与镜像",
  p11g: "滑移反射",
  p1m1: "垂直镜像",
  p11m: "水平镜像",
  p2mg: "镜像与滑移",
  p2mm: "双向镜像",
};
function Arrangement({
  layer,
  repeat,
  edit,
}: {
  layer: Pattern;
  repeat: Wenpu["repeat"];
  edit: Edit;
}) {
  const [nx, ny] = layer.div ?? [1, 1];
  const order = layer.group.slice(1);
  const groups =
    layer.type === "rosette"
      ? [`C${order}`, `D${order}`]
      : Object.keys(
          layer.type === "wallpaper" ? symmetry.groups : symmetry.friezeGroups,
        );
  const mode =
    layer.type === "wallpaper"
      ? symmetry.groups[layer.group].centered
      : "optional";
  const odd = layer.type === "frieze" && ny % 2 === 1;
  const note =
    mode === "implicit"
      ? "当前群自带带心"
      : mode === "forbidden"
        ? "当前群不支持带心"
        : odd
          ? "带心需要偶数行"
          : null;
  function setGroup(group: string) {
    if (!incompatible(repeat, layer, group))
      edit({
        op: "set_group",
        layer: layer.id,
        group: group as Pattern["group"],
      });
  }
  return (
    <div className="wb-block">
      <h3>对称群</h3>
      <Select
        aria-label="对称群"
        value={layer.group}
        onChange={(e) => setGroup(e.currentTarget.value)}
      >
        {groups.map((group) => {
          const reason = incompatible(repeat, layer, group);
          const name =
            layer.type === "rosette"
              ? group[0] === "C"
                ? "旋转"
                : "旋转与镜像"
              : names[group];
          return (
            <option key={group} value={group} disabled={!!reason}>
              {group} · {name}
              {reason && `（${reason}）`}
            </option>
          );
        })}
      </Select>
      {layer.type === "rosette" && (
        <NumberField
          label="旋转阶数"
          min={1}
          max={32}
          step={1}
          value={Number(order)}
          onCommit={(n) => setGroup(layer.group[0] + n)}
        />
      )}
      <div className="wb-pair">
        <NumberField
          label="横向等分"
          step={1}
          min={1}
          max={16}
          value={nx}
          onCommit={(n) =>
            edit({ op: "set_div", layer: layer.id, div: [n, ny] })
          }
        />
        <NumberField
          label="纵向等分"
          step={1}
          min={1}
          max={16}
          value={ny}
          onCommit={(n) =>
            edit({ op: "set_div", layer: layer.id, div: [nx, n] })
          }
        />
      </div>
      <Switch
        label="带心"
        checked={mode === "implicit" || !!layer.centered}
        disabled={mode === "implicit" || (!!note && !layer.centered)}
        onChange={(centered) =>
          edit({ op: "set_centered", layer: layer.id, centered })
        }
      />
      {note && <p className="wb-muted">{note}</p>}
    </div>
  );
}

const numeric = {
  meander: { turns: { label: "回折次数", min: 1, max: 6, defaultValue: 2 } },
  rosette: {
    n: { label: "花瓣数", min: 3, max: 32, defaultValue: 8 },
    layers: { label: "层数", min: 1, max: 6, defaultValue: 2 },
  },
  tortoise: { stroke: { label: "边线宽度", min: 2, max: 8, defaultValue: 4 } },
  ruyi_cloud: ruyiParams,
} as const;

function Generator({
  id,
  motif,
  edit,
}: {
  id: string;
  motif: Extract<Motif, { kind: "gen" }>;
  edit: Edit;
}) {
  const { gen, params } = motif;
  const style = gen === "wan" ? wanStyle(params.style) : undefined;
  const fields = style
    ? { arm: wanStyles[style].arm, stroke: wanStroke }
    : Object.hasOwn(numeric, gen)
      ? numeric[gen as keyof typeof numeric]
      : undefined;
  if (!fields) return <p className="wb-block">生成器「{gen}」暂无可调参数</p>;
  function switchGenerator(next: string) {
    if (gen === next) return;
    edit({
      op: "replace_motif",
      motif: id,
      def: { ...motif, gen: next, params: next === "wan" ? newWanParams : {} },
    });
  }
  function switchWanStyle(value: string) {
    const next = wanStyle(value);
    if (style === next) return;
    edit({
      op: "set_gen_param",
      motif: id,
      params: { style: next, arm: wanStyles[next].arm.defaultValue },
    });
  }
  function set(key: string, value: unknown) {
    edit({ op: "set_gen_param", motif: id, params: { [key]: value } });
  }
  return (
    <div className="wb-block">
      <h3>
        生成器参数
        {motif.source || motif.kb ? (
          <span>{generatorNames[gen]}</span>
        ) : (
          <Select
            className="wb-generator"
            aria-label="生成器类型"
            title="切换后会重置这个母题的参数，所有同名实例一起更新"
            value={gen}
            onChange={(e) => switchGenerator(e.currentTarget.value)}
          >
            {Object.entries(generatorNames).map(([key, name]) => (
              <option key={key} value={key}>
                {name}
              </option>
            ))}
          </Select>
        )}
      </h3>
      {style && (
        <>
          <Select
            aria-label="形制"
            title="切换形制时重置臂长，保留笔宽和旋向"
            value={style}
            onChange={(e) => switchWanStyle(e.currentTarget.value)}
          >
            {Object.entries(wanStyles).map(([key, spec]) => (
              <option key={key} value={key}>
                {spec.name}
              </option>
            ))}
          </Select>
          {style === "linked" && (
            <p className="wb-muted">第一折固定在字宽的 25% 处</p>
          )}
        </>
      )}
      {gen === "ruyi_cloud" && (
        <Select
          aria-label="形制"
          value={params.style === "band" ? "band" : "head"}
          onChange={(e) => set("style", e.currentTarget.value)}
        >
          <option value="head">三瓣双卷</option>
          <option value="band">垂云横襕</option>
        </Select>
      )}
      <div className="wb-pair">
        {Object.entries(fields).map(([key, spec]) => (
          <NumberField
            key={key}
            label={spec.label}
            unit={gen === "wan" || gen === "tortoise" ? "%" : undefined}
            value={paramValue(params[key], spec)}
            step={1}
            min={spec.min}
            max={spec.max}
            onCommit={(n) => set(key, n)}
          />
        ))}
      </div>
      {gen === "wan" && (
        <Select
          aria-label="旋向"
          value={params.direction === "right" ? "right" : "left"}
          onChange={(e) => set("direction", e.currentTarget.value)}
        >
          <option value="left">左旋</option>
          <option value="right">右旋</option>
        </Select>
      )}
      {gen === "tortoise" && (
        <>
          <Switch
            label="双线"
            checked={params.double === true}
            onChange={(v) => set("double", v)}
          />
          <Select
            aria-label="中心装饰"
            value={params.ornament === "dot" ? "dot" : "none"}
            onChange={(e) => set("ornament", e.currentTarget.value)}
          >
            <option value="none">无装饰</option>
            <option value="dot">中心圆点</option>
          </Select>
        </>
      )}
    </div>
  );
}

function motifName(id: string, motif?: Motif) {
  if (motif?.kind === "gen" && Object.hasOwn(generatorNames, motif.gen))
    return generatorNames[motif.gen];
  return id;
}
type GeneProps = {
  w: Wenpu;
  layer: Layer;
  index: number;
  selectItem: (index: number) => void;
  edit: Edit;
};
function Instances({
  w,
  layer,
  index,
  selectItem,
  edit,
}: GeneProps & { layer: Pattern }) {
  const item = layer.items[index],
    id = layer.id;
  if (!item)
    return (
      <div className="wb-block">
        <h3>添加实例</h3>
        <Select
          aria-label="添加实例"
          value=""
          disabled={!Object.keys(w.motifs).length}
          onChange={(e) =>
            edit({
              op: "add_item",
              layer: id,
              item: {
                motif: e.currentTarget.value,
                at: [0.5, 0.5],
                size: Math.min(w.repeat.w, w.repeat.h) / 4,
              },
            })
          }
        >
          <option disabled value="">
            请选择母题
          </option>
          {Object.entries(w.motifs).map(([key, m]) => (
            <option key={key} value={key}>
              {motifName(key, m)}
            </option>
          ))}
        </Select>
      </div>
    );
  const motif = w.motifs[item.motif];
  const [x, y] = item.at;
  function transform(change: Partial<Pick<Item, "at" | "size" | "rotate">>) {
    edit({ op: "transform_item", layer: id, index, ...change });
  }
  return (
    <>
      <div className="wb-block">
        <h3>
          实例变换{" "}
          <span>
            {index + 1} / {layer.items.length}
          </span>
        </h3>
        {layer.items.length > 128 ? (
          <NumberField
            label="当前实例"
            value={index + 1}
            step={1}
            min={1}
            max={layer.items.length}
            onCommit={(n) => selectItem(n - 1)}
          />
        ) : (
          <Select
            aria-label="当前实例"
            value={index}
            onChange={(e) => selectItem(Number(e.currentTarget.value))}
          >
            {layer.items.map((it, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: 实例没有 id，契约按层内下标寻址，允许完全相同的实例。
              <option key={`${it.motif}-${i}`} value={i}>
                {String(i + 1).padStart(2, "0")} ·{" "}
                {motifName(it.motif, w.motifs[it.motif])}
              </option>
            ))}
          </Select>
        )}
        <div className="wb-pair" key={index}>
          <NumberField
            label="中心 X"
            value={x}
            min={0}
            max={0.9999999999999999}
            onCommit={(n) => transform({ at: [n, y] })}
          />
          <NumberField
            label="中心 Y"
            value={y}
            min={0}
            max={0.9999999999999999}
            onCommit={(n) => transform({ at: [x, n] })}
          />
          <NumberField
            label="宽度"
            unit="mm"
            value={item.size}
            min={0.01}
            onCommit={(size) => transform({ size })}
          />
          <NumberField
            label="旋转"
            unit="°"
            value={item.rotate ?? 0}
            onCommit={(rotate) => transform({ rotate })}
          />
        </div>
      </div>
      {motif?.kind === "gen" && (
        <Generator id={item.motif} motif={motif} edit={edit} />
      )}
    </>
  );
}
export function Genes(props: GeneProps) {
  const { layer, w, edit } = props;
  return (
    <div className="wb-genes">
      {layer.type === "fill" ? (
        <div className="wb-block">
          <h3>底色</h3>
          <Select
            aria-label="底色"
            value={layer.color}
            onChange={(e) =>
              edit({
                op: "set_layer",
                layer: layer.id,
                color: e.currentTarget.value,
              })
            }
          >
            {w.palette.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name ?? c.id} · {c.hex}
              </option>
            ))}
          </Select>
        </div>
      ) : (
        <>
          <Arrangement layer={layer} repeat={w.repeat} edit={edit} />
          <Instances {...props} layer={layer} />
        </>
      )}
      <details className="wb-fold">
        <summary>
          花回尺寸{" "}
          <span>
            {w.repeat.w} × {w.repeat.h} mm
          </span>
          <Icon name="down" size={15} />
        </summary>
        <div className="wb-pair">
          <NumberField
            label="花回宽"
            unit="mm"
            value={w.repeat.w}
            min={1}
            onCommit={(n) => edit({ op: "set_repeat", w: n, h: w.repeat.h })}
          />
          <NumberField
            label="花回高"
            unit="mm"
            value={w.repeat.h}
            min={1}
            onCommit={(n) => edit({ op: "set_repeat", w: w.repeat.w, h: n })}
          />
        </div>
      </details>
    </div>
  );
}
