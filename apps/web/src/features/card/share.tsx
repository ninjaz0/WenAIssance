import { useRef, useState } from "react";
import {
  snapshot,
  type Sample,
} from "../../../../../packages/garment/src/sample";

import { accessCodeProblem, useAccessCode } from "../../app/access-code";

// 服务端会重新分配设计编号。这里的随机串只用于方案编号，
// 用 getRandomValues 以便在局域网 HTTP 地址上也能运行。
function randomId() {
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_");
}

export function Share({ sample }: { sample: Sample }) {
  const { code, setCode, rejectCode } = useAccessCode("");
  const inFlight = useRef(false);
  const [saving, setSaving] = useState(false);
  const [link, setLink] = useState("");
  const [message, setMessage] = useState("");
  const [qrError, setQrError] = useState(false);
  const [requiresCode, setRequiresCode] = useState(false);
  async function save(value: string) {
    if (inFlight.current || (requiresCode && !value)) return;
    const invalid = accessCodeProblem(value);
    if (invalid) {
      rejectCode(value);
      setRequiresCode(true);
      setMessage(invalid);
      return;
    }
    inFlight.current = true;
    setSaving(true);
    setMessage("");
    try {
      const response = await fetch("/api/designs", {
        method: "POST",
        redirect: "error",
        headers: {
          "Content-Type": "application/json",
          ...(value ? { "X-Access-Code": value } : {}),
        },
        body: JSON.stringify(
          snapshot(sample, new Date().toISOString(), `ds_${randomId()}`),
        ),
      });
      if ([401, 403].includes(response.status)) {
        rejectCode(value);
        setRequiresCode(true);
        setMessage(
          value ? "访问码未通过，请检查后重试。" : "请输入服务访问码。",
        );
        return;
      }
      if (response.status === 429) {
        setMessage("保存次数已达上限，请稍后再试。");
        return;
      }
      if (!response.ok) throw Error();
      const result = await response.json();
      if (
        typeof result.id !== "string" ||
        !/^ds_[A-Za-z0-9_-]+$/.test(result.id)
      )
        throw Error();
      setLink(new URL(`/s/${result.id}`, location.origin).href);
    } catch {
      setMessage("保存失败，请确认设计服务已启动后重试。");
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }
  return (
    <div className="dc-share">
      {link ? (
        <div className="dc-qr">
          {!qrError && (
            <img
              width="132"
              height="132"
              alt="只读设计卡二维码"
              onError={() => setQrError(true)}
              src={`/api/designs/${link.split("/").at(-1)}/qr.png?origin=${encodeURIComponent(location.origin)}`}
            />
          )}
          <div>
            <a
              href={link}
              className="underline"
              target="_blank"
              rel="noreferrer"
            >
              查看只读设计卡
            </a>
            <button
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(link);
                  setMessage("已复制只读链接");
                } catch {
                  setMessage(link);
                }
              }}
            >
              复制链接
            </button>
            <p>
              {["localhost", "127.0.0.1"].includes(location.hostname)
                ? "本机预览地址，手机无法访问。"
                : qrError
                  ? "二维码暂不可用，请复制链接。"
                  : "扫码查看只读设计卡"}
            </p>
          </div>
        </div>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save(code.trim());
          }}
        >
          <span>
            {sample.collection
              ? "获得链接的人将能读取整份原始纹谱、引用的 PNG 及其元数据、来源和操作记录。请确认有权分享且不含隐私信息。"
              : "获得链接的人可以查看此试样、所用纹谱、来源和操作记录。请确认不含隐私信息。"}
            {sample.recognition && " 分享内容含 AI 识纹摘要和模型名。"}
            {["localhost", "127.0.0.1"].includes(location.hostname)
              ? " 当前链接仅限本机。"
              : ""}
          </span>
          {requiresCode && (
            <input
              name="code"
              disabled={saving}
              type="password"
              autoComplete="off"
              placeholder="访问码"
              aria-label="访问码"
              value={code}
              onChange={(e) => setCode(e.currentTarget.value)}
              required
            />
          )}
          <button
            type="submit"
            disabled={saving || (requiresCode && !code.trim())}
          >
            {saving ? "正在保存…" : "保存并生成只读链接"}
          </button>
        </form>
      )}
      {message && <p role="status">{message}</p>}
    </div>
  );
}
