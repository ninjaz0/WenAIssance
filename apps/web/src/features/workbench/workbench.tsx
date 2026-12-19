import type { Design, Wenpu } from "@wenaissance/contracts";
import { Button, Panel, Select, Tabs } from "@wenaissance/ui";
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { createDesign, exportDesign, useDesign } from "../../app/design-store";
import { Candidate, Chat } from "./chat";
import { complexity, sampleLayer } from "./complexity";
import {
  type Command,
  commit,
  type History,
  type Location,
  recordEdit,
} from "./editor";
import { Genes } from "./genes";
import { Icon } from "./icon";
import { Inspector, Layers, Palette, TextView } from "./panels";
import { Preview } from "./preview";
import { matchesBase, useChat } from "./use-chat";
import { useImages } from "./use-images";
import { WishEvidence, WishForm, type WishReceipt } from "./wish";

// 步骤时间是采用时间，纹谱溯源时间是生成时间。另存时通过备注关联两者。
function candidateNote(slot: string, generated: string) {
  return `槽位 ${slot} · 候选生成于 ${generated}`;
}

function Editor({
  design,
  w: current,
  slot,
  receipt,
  onCreated,
}: {
  design: Design;
  w: Wenpu;
  slot: string;
  receipt?: WishReceipt;
  onCreated: (receipt: WishReceipt) => void;
}) {
  const navigate = useNavigate();
  const [, setSearch] = useSearchParams();
  const [history, setHistory] = useState<History>({ past: [], future: [] });
  const [composing, setComposing] = useState(false);
  const [selected, setSelected] = useState<string>();
  const [item, setItem] = useState(0);
  const [focus, setFocus] = useState<{ source: Wenpu; target: Location }>();
  const [error, setError] = useState("");
  const [leaving, setLeaving] = useState(false);
  const [panel, setPanel] = useState<"genes" | "chat">("genes");
  const chat = useChat(design, slot);
  const { candidate, locked } = chat;
  const w = candidate && !candidate.original ? candidate.next : current;
  const layer =
    w.layers.find((l) => l.id === selected) ??
    w.layers.find((l) => l.type !== "fill") ??
    w.layers[0];
  const index = layer.type !== "fill" && layer.items[item] ? item : 0;
  const size = useMemo(() => complexity(w), [w]);
  const reduced = useMemo(
    () => (size.warning ? sampleLayer(w, layer) : undefined),
    [size.warning, w, layer],
  );
  const slots = Object.keys(design.wenpus).filter(
    (key) => !/^fit[AB]_/.test(key),
  );
  const demo = design.id === "ds_demo";
  const preview = design.preview;
  const attachments =
    preview && typeof preview === "object" && "attachments" in preview
      ? preview.attachments
      : undefined;
  const originalImages = useImages(
    size.warning ? reduced : current,
    attachments,
  );
  const candidateImages = useImages(candidate?.next, attachments, true);
  function select(id: string, n = 0) {
    setSelected(id);
    setItem(n);
    setFocus(undefined);
  }
  function highlight(target: Location) {
    const next =
      target?.layer === undefined ? undefined : w.layers[target.layer];
    if (next) select(next.id, target?.item);
    setFocus({ source: w, target });
  }
  function edit(command: Command) {
    if (locked) return;
    try {
      setHistory(commit(design.id, slot, current, history, command));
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
  function adopt() {
    const ai = candidate?.next.provenance.ai.at(-1);
    if (leaving || !candidate || !ai?.at || !candidateImages.ready) return;
    const chars = Array.from(candidate.instruction.replace(/\s+/g, " "));
    const summary =
      chars.length > 40 ? `${chars.slice(0, 40).join("")}…` : chars.join("");
    try {
      // 同一批事件内存储可能已更新，界面还来不及重绘。也能防止重复采用。
      if (!matchesBase(candidate.base, exportDesign(design.id), slot)) return;
      setHistory(
        recordEdit(design.id, slot, current, history, candidate.next, {
          actor: "ai",
          at: new Date().toISOString(),
          model: ai.model,
          action: `对话改纹谱：${summary}`,
          note: candidateNote(slot, ai.at),
        }),
      );
      chat.decide("adopted");
      setFocus(undefined);
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "采用失败，请重试");
    }
  }
  function save() {
    try {
      const steps = design.steps.filter(
        (step) =>
          step.actor === "ai" &&
          current.provenance.ai.some(
            (ai) =>
              ai.at &&
              ai.model === step.model &&
              step.note === candidateNote(slot, ai.at),
          ),
      );
      const copy = createDesign({
        main: current,
        source: design.source,
        steps,
      });
      // 路由切换期间地址栏可能已更新，但控件仍属于旧的示例副本。
      setLeaving(true);
      navigate(`/workbench/${copy.id}`);
    } catch (e) {
      setLeaving(false);
      setError(e instanceof Error ? e.message : "无法保存新设计");
    }
  }
  useEffect(() => {
    function keydown(event: KeyboardEvent) {
      if (event.key === "Escape") setFocus(undefined);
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
    <div className="wb" inert={leaving}>
      <div className="wb-line wb-heading">
        <div className="wb-title">
          <h1>{design.name}</h1>
          {slots.length > 1 && (
            <Select
              aria-label="纹谱槽位"
              value={slot}
              onChange={(e) => {
                setLeaving(true);
                setSearch({ slot: e.currentTarget.value });
              }}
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
          {current.provenance.ai.length > 0 && (
            <span className="wb-ai">含 AI 生成内容</span>
          )}
        </div>
        <div className="wb-tools">
          <Button
            disabled={locked}
            onClick={() =>
              navigate(
                `/garment/${design.id}?${new URLSearchParams({ from: "workbench", slot })}`,
              )
            }
          >
            去着纹
          </Button>
          <Button
            disabled={locked || !history.past.length}
            title="撤销 (Ctrl / ⌘ Z)"
            onClick={() => edit("undo")}
          >
            <Icon name="undo" />
            撤销
          </Button>
          <Button
            disabled={locked || !history.future.length}
            title="重做 (Ctrl / ⌘ Shift Z)"
            onClick={() => edit("redo")}
          >
            <Icon name="redo" />
            重做
          </Button>
          <Button
            variant="outline"
            aria-expanded={composing}
            disabled={locked}
            onClick={() => {
              setPanel("genes");
              setComposing(!composing);
            }}
          >
            以意生纹
          </Button>
          {demo && (
            <Button
              variant="primary"
              disabled={locked}
              title="把当前纹谱存为新设计"
              onClick={save}
            >
              <Icon name="save" />
              存为新设计
            </Button>
          )}
        </div>
      </div>
      {composing ? (
        <WishForm
          created={(next) => {
            setLeaving(true);
            onCreated(next);
            navigate(`/workbench/${next.designId}`);
          }}
        />
      ) : (
        receipt && <WishEvidence receipt={receipt} />
      )}
      {error && <p role="alert">{error}</p>}
      <div
        className="wb-content"
        data-panel={panel}
        data-candidate={!!candidate}
      >
        <div className="wb-stack-panels">
          <fieldset className="wb-edit-controls" disabled={locked}>
            <Layers w={w} current={layer} select={select} edit={edit} />
            <Palette w={w} edit={edit} />
          </fieldset>
          {size.warning ? (
            <Panel compact className="wb-inspector">
              <h2>
                <Icon name="inspector" />
                检查器
              </h2>
              <p className="wb-muted">已暂停完整检查。降低复杂度后自动恢复。</p>
            </Panel>
          ) : (
            <Inspector w={w} highlight={highlight} />
          )}
        </div>
        <div className="wb-center">
          <Candidate chat={chat} adopt={adopt} assets={candidateImages} />
          {size.warning && (
            <div role="alert" className="wb-limit">
              <strong>{size.warning}</strong>
              <p>
                {reduced
                  ? "预览已降级，仅展示当前层最多 128 个源实例，省略对称和等分。"
                  : "预览已暂停，缩小实例后可恢复。"}
                原稿保留。
              </p>
            </div>
          )}
          {size.warning ? (
            reduced && (
              <Preview
                w={reduced}
                layer={reduced.layers[0]}
                index={0}
                assets={originalImages}
                focus={undefined}
              />
            )
          ) : (
            <Preview
              w={w}
              layer={layer}
              index={index}
              expanded={size.total}
              edit={panel === "genes" && !locked ? edit : undefined}
              focus={focus?.source === w ? focus.target : undefined}
              assets={
                candidate && !candidate.original
                  ? candidateImages
                  : originalImages
              }
            />
          )}
          <TextView w={w} />
        </div>
        <Panel compact className="wb-sidebar">
          <Tabs
            label="编辑方式"
            value={panel}
            onChange={setPanel}
            items={[
              {
                id: "genes",
                label: (
                  <>
                    <Icon name="tune" />
                    基因面板
                  </>
                ),
                disabled: locked,
                content: (
                  <Genes
                    key={layer.id}
                    w={w}
                    layer={layer}
                    index={index}
                    selectItem={(n) => select(layer.id, n)}
                    edit={edit}
                  />
                ),
              },
              {
                id: "chat",
                disabled: composing,
                label: (
                  <>
                    <Icon name="chat" />
                    AI 对话
                  </>
                ),
                content: <Chat chat={chat} steps={design.steps} />,
              },
            ]}
          />
        </Panel>
      </div>
    </div>
  );
}
export default function Workbench() {
  const { designId = "" } = useParams();
  const [search] = useSearchParams();
  const slot = search.get("slot") || "main";
  const design = useDesign(designId);
  // 跨新建时的路由切换只保留本次生成说明。纹谱和引文随设计存储持久化。
  const [receipt, setReceipt] = useState<WishReceipt>();
  if (!design || /^fit[AB]_/.test(slot) || !Object.hasOwn(design.wenpus, slot))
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
      receipt={
        slot === "main" && receipt?.designId === design.id ? receipt : undefined
      }
      onCreated={setReceipt}
    />
  );
}
