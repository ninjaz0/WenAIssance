import type { Design, Wenpu } from "@wenaissance/contracts";
import { Button, Panel, Select } from "@wenaissance/ui";
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { createDesign, useDesign } from "../../app/design-store";
import type { FeatureRoute } from "../../app/shell";
import { type Command, commit, type History, type Location } from "./editor";
import { Genes } from "./genes";
import { Icon } from "./icon";
import { Inspector, Layers, Palette, TextView } from "./panels";
import { Preview } from "./preview";
import "./style.css";

function Editor({
  design,
  w,
  slot,
}: {
  design: Design;
  w: Wenpu;
  slot: string;
}) {
  const navigate = useNavigate();
  const [, setSearch] = useSearchParams();
  const [history, setHistory] = useState<History>({ past: [], future: [] });
  const [selected, setSelected] = useState<string>();
  const [item, setItem] = useState(0);
  const [focus, setFocus] = useState<Location>();
  const [error, setError] = useState("");
  const layer =
    w.layers.find((l) => l.id === selected) ??
    w.layers.find((l) => l.type !== "fill") ??
    w.layers[0];
  const index = layer.type !== "fill" && layer.items[item] ? item : 0;
  const slots = Object.keys(design.wenpus);
  const demo = design.id === "ds_demo";
  const preview = design.preview;
  const attachments =
    preview && typeof preview === "object" && "attachments" in preview
      ? preview.attachments
      : undefined;
  function select(id: string, n = 0) {
    setSelected(id);
    setItem(n);
    setFocus(undefined);
  }
  function highlight(target: Location) {
    const next =
      target?.layer === undefined ? undefined : w.layers[target.layer];
    if (next) select(next.id, target?.item);
    setFocus(target);
  }
  function edit(command: Command) {
    try {
      setHistory(commit(design.id, slot, w, history, command));
      setError("");
      setFocus(undefined);
      if (typeof command === "object" && command.op === "add_layer")
        select(command.def.id);
      if (typeof command === "object" && command.op === "remove_layer")
        select(w.layers.find((l) => l.id !== command.layer)?.id ?? "");
    } catch (e) {
      setError(e instanceof Error ? e.message : "保存失败，请重试");
    }
  }
  function save() {
    try {
      const copy = createDesign({ main: w, source: design.source });
      navigate(`/workbench/${copy.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "无法保存新设计");
    }
  }
  useEffect(() => {
    function keydown(event: KeyboardEvent) {
      if (
        !(event.metaKey || event.ctrlKey) ||
        event.key.toLowerCase() !== "z" ||
        event.altKey ||
        event.isComposing
      )
        return;
      if (
        event.target instanceof HTMLElement &&
        (event.target.matches("input,select,textarea") ||
          event.target.isContentEditable)
      )
        return;
      event.preventDefault();
      edit(event.shiftKey ? "redo" : "undo");
    }
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  });
  return (
    <div className="wb">
      <div className="wb-line wb-heading">
        <div className="wb-title">
          <h1>{design.name}</h1>
          {slots.length > 1 && (
            <Select
              aria-label="纹谱槽位"
              value={slot}
              onChange={(e) => setSearch({ slot: e.currentTarget.value })}
            >
              {slots.map((id) => (
                <option key={id} value={id}>
                  {id === "main" ? "主纹谱" : id}
                </option>
              ))}
            </Select>
          )}
          <span className="wb-muted">
            {demo ? "示例 · 刷新后复原" : "已保存在本机"}
          </span>
          {w.provenance.ai.length > 0 && <span>含 AI 生成内容</span>}
        </div>
        <div className="wb-tools">
          <Button
            disabled={!history.past.length}
            title="撤销 (Ctrl / ⌘ Z)"
            onClick={() => edit("undo")}
          >
            <Icon name="undo" />
            撤销
          </Button>
          <Button
            disabled={!history.future.length}
            title="重做 (Ctrl / ⌘ Shift Z)"
            onClick={() => edit("redo")}
          >
            <Icon name="redo" />
            重做
          </Button>
          {demo && (
            <Button
              variant="primary"
              title="把当前纹谱存为新设计"
              onClick={save}
            >
              <Icon name="save" />
              存为新设计
            </Button>
          )}
        </div>
      </div>
      {error && <p role="alert">{error}</p>}
      <div className="wb-content">
        <div className="wb-stack-panels">
          <Layers w={w} current={layer} select={select} edit={edit} />
          <Palette w={w} edit={edit} />
          <Inspector w={w} highlight={highlight} />
        </div>
        <div className="wb-center">
          <Preview
            w={w}
            layer={layer}
            focus={focus}
            attachments={attachments}
          />
          <TextView w={w} />
        </div>
        <Genes
          key={layer.id}
          w={w}
          layer={layer}
          index={index}
          selectItem={(n) => select(layer.id, n)}
          edit={edit}
        />
      </div>
    </div>
  );
}
function Workbench() {
  const { designId = "" } = useParams();
  const [search] = useSearchParams();
  const slot = search.get("slot") || "main";
  const design = useDesign(designId);
  if (!design || !Object.hasOwn(design.wenpus, slot))
    return (
      <Panel className="wb-missing">
        <h1>创纹工作台</h1>
        {design ? (
          <>
            <p>
              找不到纹谱槽位 <code>{slot}</code>。
            </p>
            <Link to={`/workbench/${design.id}`}>返回主纹谱</Link>
          </>
        ) : (
          <>
            <p>
              找不到这份设计 <code>{designId}</code>
              ，请在保存设计的浏览器中打开。
            </p>
            <Link to="/">返回入口</Link>
          </>
        )}
      </Panel>
    );
  return (
    <Editor
      key={`${design.id}/${slot}`}
      design={design}
      w={design.wenpus[slot]}
      slot={slot}
    />
  );
}
export default [
  {
    path: "/workbench/:designId",
    Component: Workbench,
    nav: { label: "创纹工作台", order: 30, href: "/workbench/demo" },
  },
] satisfies FeatureRoute[];
