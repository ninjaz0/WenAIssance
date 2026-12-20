import { Button, colorSets, Panel, Switch } from "@wenaissance/ui";
import { useEffect, useRef, useState } from "react";
import {
  createHttpLlm,
  LlmHttpError,
  type RoundLog,
  runWish,
  type WishChoice,
  wishSuggestions,
} from "../../../../../packages/agent/src/index";
import { accessCodeProblem, useAccessCode } from "../../app/access-code";
import { createDesign } from "../../app/design-store";
import { complexity } from "./complexity";
import "./wish.css";

const examples = ["祝外婆长寿安康", "新婚", "开业大吉"];
const unavailable = "知识库暂不可用，无法以意生纹，请稍后重试。";

async function readKnowledge(
  baseUrl: string,
  signal: AbortSignal,
): Promise<unknown> {
  const response = await fetch(`${baseUrl}/api/kb`, {
    signal,
    cache: "no-store",
  });
  if (!response.ok) throw Error();
  return response.json();
}

type Round = Pick<RoundLog, "model" | "diagnostics" | "error">;
export type WishReceipt = {
  designId: string;
  choices: WishChoice[];
  rounds: Round[];
};

function Rounds({ rounds }: { rounds: Round[] }) {
  if (!rounds.length) return null;
  return (
    <ol className="wb-wish-rounds" aria-label="生成诊断">
      {rounds.map(({ model, diagnostics, error }, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: 日志只追加，轮次就是记录的编号。
        <li key={index}>
          <b>
            第 {index + 1} 轮 · {model}
          </b>
          {error ?? (!diagnostics.length && "检查通过")}
          {diagnostics.map(({ rule, message, level, path, suggest }, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: 同一处可有多条诊断，顺序固定。
            <div key={i} data-level={level}>
              {rule} {message}
              {typeof suggest === "number" && `，建议值 ${suggest}`}
              {path && <small> {path}</small>}
              {rule === "K003" && <HintSources suggest={suggest} />}
            </div>
          ))}
        </li>
      ))}
    </ol>
  );
}

function Citation({ text }: { text: string }) {
  const url = URL.canParse(text) ? new URL(text) : null;
  return url && (url.protocol === "https:" || url.protocol === "http:") ? (
    <a href={text} target="_blank" rel="noopener noreferrer">
      {text}
    </a>
  ) : (
    <span>{text}</span>
  );
}

function HintSources({ suggest }: { suggest: unknown }) {
  if (
    !suggest ||
    typeof suggest !== "object" ||
    !("citations" in suggest) ||
    !Array.isArray(suggest.citations)
  )
    return null;
  return (
    <details>
      <summary>使用提示出处</summary>
      {[...new Set(suggest.citations)].map(
        (text) =>
          typeof text === "string" && (
            <p key={text}>
              <Citation text={text} />
            </p>
          ),
      )}
    </details>
  );
}

export function WishEvidence({ receipt }: { receipt: WishReceipt }) {
  const heading = useRef<HTMLElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  return (
    <Panel compact className="wb-wish" aria-label="选纹依据">
      <details open>
        <summary ref={heading}>以意生纹 · AI 生成 · 初稿检查通过</summary>
        <div className="wb-wish-evidence">
          <div>
            {receipt.choices.map(
              ({ id, name, placement, reason, quote, citation }) => (
                <article key={id}>
                  <h3>
                    {placement} · {name} <span>{id}</span>
                  </h3>
                  <p>{reason}</p>
                  <blockquote>条目原文「{quote}」</blockquote>
                  <p>
                    出处 <Citation text={citation} />
                  </p>
                </article>
              ),
            )}
          </div>
          <Rounds rounds={receipt.rounds} />
        </div>
      </details>
    </Panel>
  );
}

function serviceError(error: unknown) {
  if (error instanceof LlmHttpError) {
    if (error.status === 401 || error.status === 403)
      return "请填写或检查访问码后重试。";
    if (error.status === 429 && error.code === "rate_limited")
      return "请求过于频繁，请稍后重试。";
    if (error.status === 429) return "今日模型额度已用完，请稍后再试。";
  }
  return "模型服务暂不可用，请稍后重试。";
}

export function WishForm({
  created,
}: {
  created: (receipt: WishReceipt) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const active = useRef<AbortController | null>(null);
  const [wish, setWish] = useState("");
  const { baseUrl, code, setCode, rejectCode } = useAccessCode();
  const [scripted, setScripted] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [rounds, setRounds] = useState<Round[]>([]);
  const [suggestions, setSuggestions] = useState<string[] | string>();
  const running = !!status;
  useEffect(() => {
    if (suggestions !== undefined) {
      input.current?.focus();
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    readKnowledge(baseUrl, signal)
      .then((kb) => {
        if (!signal.aborted) setSuggestions(wishSuggestions(kb, examples));
      })
      .catch(() => {
        if (!signal.aborted) setSuggestions(unavailable);
      });
    return () => controller.abort();
  }, [baseUrl, suggestions]);
  useEffect(() => () => active.current?.abort(), []);

  async function submit() {
    if (!wish.trim() || active.current) return;
    const invalid = !scripted && accessCodeProblem(code.trim());
    if (invalid) {
      rejectCode(code.trim());
      setError(invalid);
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    active.current = controller;
    const completed: Round[] = [];
    setStatus("正在读取知识库…");
    setError("");
    setRounds([]);
    let phase: "kb" | "model" | "save" = "kb";
    try {
      const kb = await readKnowledge(baseUrl, signal);
      signal.throwIfAborted();
      phase = "model";
      const model = createHttpLlm({ baseUrl, accessCode: code.trim(), signal });
      const result = await runWish({
        wish,
        kb,
        colors: colorSets[1].colors,
        beforeRender: (candidate) => complexity(candidate).warning,
        async llm(request) {
          signal.throwIfAborted();
          setStatus(`AI 正在生成第 ${completed.length + 1} 轮…`);
          if (import.meta.env.DEV && scripted)
            return (await import("./scripted-wish")).scriptedWish(request);
          return model(request);
        },
        onRound({ model, diagnostics, error }) {
          if (signal.aborted) return;
          completed.push({ model, diagnostics, error });
          setRounds([...completed]);
        },
      });
      signal.throwIfAborted();
      if (result.status !== "passed") {
        if (result.status === "blocked")
          setSuggestions(wishSuggestions(kb, examples));
        setError(result.message);
        return;
      }
      phase = "save";
      const design = createDesign({ main: result.wenpu });
      created({
        designId: design.id,
        choices: result.choices,
        rounds: completed,
      });
    } catch (e) {
      if (signal.aborted) return;
      if (e instanceof LlmHttpError && [401, 403].includes(e.status))
        rejectCode(code.trim());
      setError(
        phase === "kb"
          ? unavailable
          : phase === "save"
            ? "无法保存新设计，请检查本地存储权限和可用空间。"
            : serviceError(e),
      );
    } finally {
      if (active.current === controller) {
        active.current = null;
        setStatus("");
      }
    }
  }

  if (!Array.isArray(suggestions)) {
    return (
      <Panel compact className="wb-wish" aria-label="以意生纹">
        {suggestions === undefined ? (
          <p role="status">正在检查可用母题…</p>
        ) : (
          <div className="wb-wish-foot">
            <p role="status">{suggestions}可继续编辑当前设计。</p>
            <Button
              variant="outline"
              onClick={() => {
                setError("");
                setSuggestions(undefined);
              }}
            >
              重新读取知识库
            </Button>
          </div>
        )}
      </Panel>
    );
  }

  return (
    <Panel compact className="wb-wish" aria-label="以意生纹">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <div className="wb-wish-prompt">
          <label>
            祝愿或场合
            <span className="ui-field">
              <input
                ref={input}
                value={wish}
                maxLength={100}
                disabled={running}
                placeholder="写一句祝愿，或说说送礼的场合"
                onChange={(e) => setWish(e.currentTarget.value)}
              />
            </span>
          </label>
          <div className="wb-tools">
            {suggestions.slice(0, examples.length).map((text) => (
              <Button
                key={text}
                disabled={running}
                onClick={() => {
                  setWish(text);
                  input.current?.focus();
                }}
              >
                {text}
              </Button>
            ))}
          </div>
        </div>
        {!scripted && (
          <label>
            访问码（选填）
            <span className="ui-field">
              <input
                type="password"
                autoComplete="off"
                disabled={running}
                value={code}
                onChange={(e) => setCode(e.currentTarget.value)}
              />
            </span>
          </label>
        )}
        {running ? (
          <Button
            variant="outline"
            onClick={() => {
              active.current?.abort();
              active.current = null;
              setStatus("");
              setError("已取消，未创建设计。");
            }}
          >
            取消生成
          </Button>
        ) : (
          <Button type="submit" variant="primary" disabled={!wish.trim()}>
            生成新设计
          </Button>
        )}
      </form>
      <div className="wb-wish-foot">
        <p className="wb-muted">
          AI 只从已核验条目中选纹。通过检查后以祝愿命名新设计，保留当前设计。
        </p>
        {import.meta.env.DEV && (
          <Switch
            label="脚本化模型"
            checked={scripted}
            disabled={running}
            onChange={setScripted}
          />
        )}
      </div>
      {scripted && (
        <p className="wb-muted">
          使用知识库首个匹配项，本地模拟两轮修复，不调用模型服务。
        </p>
      )}
      {status && <p role="status">{status}</p>}
      {error && <p role="alert">{error}</p>}
      <Rounds rounds={rounds} />
    </Panel>
  );
}
