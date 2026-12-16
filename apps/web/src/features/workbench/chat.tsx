import type { Op, Step, Wenpu } from "@wenaissance/contracts";
import { Button, Panel, Switch, TextArea, TextInput } from "@wenaissance/ui";
import { useEffect, useRef, useState } from "react";
import type {
  AgentLog,
  RoundLog,
} from "../../../../../packages/agent/src/index";
import type { Change } from "../../../../../packages/wenpu/src/index";
import { Icon } from "./icon";
import { Diagnostics } from "./panels";
import type { ChatSession } from "./use-chat";
import type { Images } from "./use-images";
import "./chat.css";

const codeKey = "wenaissance:workbench:access-code";
function readCode() {
  try {
    return sessionStorage.getItem(codeKey) ?? "";
  } catch {
    return "";
  }
}

function describe(op: Op): string {
  switch (op.op) {
    case "set_group":
      return `图层「${op.layer}」改用 ${op.group} 群`;
    case "set_repeat":
      return `花回尺寸改为 ${op.w} × ${op.h} 毫米`;
    case "set_div":
      return `图层「${op.layer}」改为 ${op.div.join(" × ")} 等分`;
    case "set_centered":
      return `图层「${op.layer}」${op.centered ? "开启" : "关闭"}带心`;
    case "set_color":
      return `将「${op.color}」改为 ${op.hex}`;
    case "swap_palette":
      return `替换色卡，共 ${op.palette.length} 色`;
    case "set_gen_param":
      return `调整「${op.motif}」的生成器参数`;
    case "replace_motif":
      return `替换母题「${op.motif}」`;
    case "add_item":
      return `在「${op.layer}」添加「${op.item.motif}」实例`;
    case "remove_item":
      return `移除「${op.layer}」的第 ${op.index + 1} 个实例`;
    case "transform_item":
      return `变换「${op.layer}」的第 ${op.index + 1} 个实例`;
    case "add_layer":
      return `添加图层「${op.def.id}」`;
    case "remove_layer":
      return `移除图层「${op.layer}」`;
    case "reorder_layer":
      return `将「${op.layer}」移到第 ${op.index + 1} 层`;
    case "set_layer":
      return `调整「${op.layer}」的图层属性`;
    case "set_craft":
      return "调整工艺约束";
    case "add_source":
      return `补充来源「${op.source.title}」`;
  }
}

function describeChange(change: Change, next: Wenpu) {
  // 首次设置带心是新增可选字段，并没有新增图层。
  const centered = /^\/layers\/(\d+)\/centered$/.exec(change.path);
  if (centered)
    return describe({
      op: "set_centered",
      layer: next.layers[Number(centered[1])].id,
      centered: change.after === true,
    });
  return change.text;
}

function Round({
  round,
  number,
  expanded,
}: {
  round: RoundLog;
  number: number;
  expanded: boolean;
}) {
  const failed =
    round.error || round.diagnostics.some((d) => d.level === "error");
  return (
    <details className="wb-round" open={expanded}>
      <summary>
        <span className="wb-round-number" data-failed={!!failed}>
          第 {number} 轮
        </span>
        <span className="wb-model" title={round.model}>
          {round.model}
        </span>
        <span>{Math.round(round.elapsedMs)} 毫秒</span>
        <Icon name="down" size={14} />
      </summary>
      <div className="wb-round-body">
        {round.ops.length > 0 ? (
          <ul>
            {round.ops.map((op, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: 日志不可变，同一回合允许重复操作。
              <li key={index}>{describe(op)}</li>
            ))}
          </ul>
        ) : (
          <p>没有可执行的操作</p>
        )}
        {round.error ? (
          <p className="wb-round-error">{round.error}</p>
        ) : (
          <Diagnostics diagnostics={round.diagnostics} />
        )}
        <details className="wb-json">
          <summary>
            {round.error && !round.ops.length ? "模型原文" : "操作 JSON"}
          </summary>
          <pre>
            {round.error && !round.ops.length
              ? round.raw
              : JSON.stringify(round.ops, null, 2)}
          </pre>
        </details>
      </div>
    </details>
  );
}

function rollback(log: Extract<AgentLog, { status: "rolled_back" }>) {
  const rules = new Set(
    log.rounds.flatMap((r) =>
      r.diagnostics.filter((d) => d.level === "error").map((d) => d.rule),
    ),
  );
  const missing = [...rules].filter((rule) => !log.reason.includes(rule));
  return missing.length
    ? `${log.reason} 此前触发 ${missing.join("、")}。`
    : log.reason;
}

function Answer({ reply }: { reply: NonNullable<ChatSession["reply"]> }) {
  const rounds =
    "log" in reply
      ? reply.log.rounds
      : reply.phase === "error"
        ? reply.rounds
        : undefined;
  return (
    <>
      <p className="wb-request">{reply.instruction}</p>
      <div role="status" className="wb-reply">
        {reply.phase === "running" &&
          (reply.round ? `正在生成第 ${reply.round} 轮…` : "正在读取知识库…")}
        {reply.phase === "cancelled" && "已取消"}
        {!!rounds?.length && (
          <>
            <span className="wb-ai">AI</span>
            {reply.phase === "error"
              ? "请求中断"
              : reply.phase === "rolled_back"
                ? "已回滚"
                : reply.phase === "adopted"
                  ? "已采用"
                  : reply.phase === "discarded"
                    ? "已放弃"
                    : "通过 · 等待采用"}
            <span className="wb-muted">共 {rounds.length} 轮</span>
          </>
        )}
      </div>
      {reply.phase === "error" && <p role="alert">{reply.message}</p>}
      {reply.missingKb && (
        <p className="wb-kb-note">知识库不可用，K 类规则仅按空库检查</p>
      )}
      {"log" in reply && reply.log.status === "rolled_back" && (
        <p role="alert" className="wb-round-error">
          {rollback(reply.log)}
        </p>
      )}
      {rounds?.map((round, index) => (
        <Round
          // biome-ignore lint/suspicious/noArrayIndexKey: 第几轮就是固定日志的标识。
          key={index}
          round={round}
          number={index + 1}
          expanded={rounds.length <= 2 || index === rounds.length - 1}
        />
      ))}
    </>
  );
}

function Steps({ steps }: { steps: Step[] }) {
  if (!steps.length) return null;
  return (
    <details className="wb-steps">
      <summary>
        设计步骤 · {steps.length}
        <Icon name="down" size={15} />
      </summary>
      <ol>
        {steps.toReversed().map((step, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: 设计步骤按追加顺序记录，允许重复内容。
          <li key={steps.length - index}>
            <span className={step.actor === "ai" ? "wb-ai" : "wb-muted"}>
              {step.actor === "ai" ? "AI" : "人工"}
            </span>{" "}
            {step.action}
            {step.model && <small>{step.model}</small>}
          </li>
        ))}
      </ol>
    </details>
  );
}

export function Chat({ chat, steps }: { chat: ChatSession; steps: Step[] }) {
  const [instruction, setInstruction] = useState("");
  const [code, setCode] = useState(readCode);
  const [codeOpen, setCodeOpen] = useState(false);
  const [scripted, setScripted] = useState(false);
  const { reply, locked, running } = chat;
  useEffect(() => {
    if (reply?.phase === "error" && reply.needsCode) setCodeOpen(true);
    if (
      reply?.phase === "error" ||
      reply?.phase === "cancelled" ||
      reply?.phase === "rolled_back"
    )
      setInstruction(reply.instruction);
  }, [reply]);
  function remember(value: string) {
    setCode(value);
    try {
      if (value) sessionStorage.setItem(codeKey, value);
      else sessionStorage.removeItem(codeKey);
    } catch {
      // 浏览器禁用会话存储时，只在当前输入框保留。
    }
  }
  const examples = [
    "把主纹换成朱砂红",
    "把团花改成十二瓣",
    "横向、纵向各等分两份",
  ];
  return (
    <div className="wb-chat">
      <div className="wb-conversation">
        {reply ? (
          <Answer reply={reply} />
        ) : (
          <div className="wb-welcome">
            <h2>
              <Icon name="chat" />
              对话改纹谱
            </h2>
            <p>说说你想怎么改。AI 会逐轮检查，等你采用后再更新原稿。</p>
            <div className="wb-examples">
              {examples.map((text) => (
                <Button
                  key={text}
                  variant="outline"
                  onClick={() => setInstruction(text)}
                >
                  {text}
                  <Icon name="plus" size={14} />
                </Button>
              ))}
            </div>
          </div>
        )}
        <Steps steps={steps} />
      </div>
      {!chat.candidate && (
        <form
          className="wb-composer"
          onSubmit={(e) => {
            e.preventDefault();
            const text = instruction.trim();
            if (locked || !text) return;
            void chat.send({
              instruction: text,
              accessCode: code.trim(),
              scripted,
            });
            setInstruction("");
            setCodeOpen(false);
          }}
        >
          {import.meta.env.DEV && (
            <>
              <Switch
                label="脚本化模型"
                checked={scripted}
                disabled={running}
                onChange={(value) => {
                  setScripted(value);
                  if (value) setInstruction("把主纹换成朱砂红，开启带心排列");
                }}
              />
              {scripted && (
                <p className="wb-muted">
                  开发演示使用固定回复，第二轮修复 S001。
                </p>
              )}
            </>
          )}
          {codeOpen && (
            <TextInput
              aria-label="访问码"
              type="password"
              placeholder="访问码，仅在本标签页保留"
              autoComplete="off"
              disabled={running}
              value={code}
              onChange={(e) => remember(e.currentTarget.value)}
            />
          )}
          <TextArea
            aria-label="改纹指令"
            rows={3}
            placeholder="输入改纹指令，回车发送"
            value={instruction}
            disabled={running}
            onChange={(e) => setInstruction(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (
                e.key === "Enter" &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing
              ) {
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              }
            }}
          />
          <div className="wb-line">
            <Button
              aria-expanded={codeOpen}
              disabled={running}
              onClick={() => setCodeOpen(!codeOpen)}
            >
              <Icon name="key" size={15} />
              {code ? "已填访问码" : "访问码"}
            </Button>
            {running ? (
              <Button variant="outline" onClick={chat.cancel}>
                取消
              </Button>
            ) : (
              <Button
                type="submit"
                variant="primary"
                disabled={!instruction.trim()}
              >
                <Icon name="send" size={16} />
                发送
              </Button>
            )}
          </div>
        </form>
      )}
    </div>
  );
}

export function Candidate({
  chat,
  adopt,
  assets,
}: {
  chat: ChatSession;
  adopt: () => void;
  assets: Images;
}) {
  const { candidate } = chat;
  const heading = useRef<HTMLHeadingElement>(null);
  const visible = !!candidate;
  useEffect(() => {
    // 窄屏下对话栏在预览下方，生成后把差异和采用入口带回视口。
    const title = heading.current;
    if (visible && title && title.getBoundingClientRect().top < 0)
      title.scrollIntoView({ block: "start" });
  }, [visible]);
  if (!candidate) return null;
  const { changes, original } = candidate;
  return (
    <Panel compact className="wb-candidate" aria-label="候选对比">
      <div className="wb-line">
        <h2 ref={heading}>
          <span className="wb-ai">AI</span>
          {original ? "原稿对照" : "候选预览"}
          <span>{changes.length} 处差异</span>
        </h2>
        <div className="wb-tools">
          <Button onClick={chat.compare} aria-pressed={original}>
            <Icon name="swap" />
            {original ? "查看候选" : "对照原稿"}
          </Button>
          <Button variant="outline" onClick={() => chat.decide("discarded")}>
            放弃
          </Button>
          {assets.retry && <Button onClick={assets.retry}>重试配图</Button>}
          <Button variant="primary" disabled={!assets.ready} onClick={adopt}>
            采用
          </Button>
        </div>
      </div>
      {original && !assets.ready && (
        <p role={assets.error ? "alert" : "status"}>
          {assets.error ?? "正在载入候选配图…"}
        </p>
      )}
      {changes.length ? (
        <ul>
          {changes.map((change) => (
            <li key={`${change.kind}-${change.path}`}>
              {describeChange(change, candidate.next)}
            </li>
          ))}
        </ul>
      ) : (
        <p>与原稿相比，只有溯源记录发生变化。</p>
      )}
    </Panel>
  );
}
