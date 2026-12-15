import { useEffect, useState } from "react";
import {
  snapshot,
  type Sample,
} from "../../../../../packages/garment/src/sample";

import { publishedId, randomId } from "./records";

export function Share({
  sample,
  localId,
  disabled,
  onSaving,
  onSaved,
}: {
  sample: Sample;
  localId?: string;
  disabled: boolean;
  onSaving: (value: boolean) => void;
  onSaved: (id: string) => Promise<void>;
}) {
  const [saving, setSaving] = useState(false);
  const [link, setLink] = useState("");
  const [message, setMessage] = useState("");
  const [qrError, setQrError] = useState(false);
  const [requiresCode, setRequiresCode] = useState(false);
  useEffect(() => {
    if (!localId || link) return;
    let active = true;
    void publishedId(localId)
      .then((id) => {
        if (id && active) setLink(new URL(`/s/${id}`, location.origin).href);
      })
      .catch(() => {
        /* 无法读取本机记录时仍可重新分享。 */
      });
    return () => {
      active = false;
    };
  }, [localId, link]);
  async function save(code: string) {
    setSaving(true);
    onSaving(true);
    setMessage("");
    try {
      const response = await fetch("/api/designs", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(code ? { "X-Access-Code": code } : {}),
        },
        body: JSON.stringify(
          snapshot(sample, new Date().toISOString(), `ds_${randomId()}`),
        ),
      });
      if ([401, 403].includes(response.status)) {
        setRequiresCode(true);
        setMessage("请输入服务访问码。");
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
      await onSaved(result.id);
      setLink(new URL(`/s/${result.id}`, location.origin).href);
    } catch {
      setMessage("保存失败，请确认设计服务已启动后重试。");
    } finally {
      setSaving(false);
      onSaving(false);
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
            const data = new FormData(e.currentTarget);
            void save(String(data.get("code") ?? ""));
          }}
        >
          <span>
            {sample.collection
              ? "获得链接的人将能读取整份原始纹谱、引用的 PNG 及其元数据、来源和操作记录。请确认有权分享且不含隐私信息。"
              : "分享后，持链接者可查看此版本。后续编辑不会改变分享内容。"}
            {["localhost", "127.0.0.1"].includes(location.hostname)
              ? " 当前链接仅限本机。"
              : ""}
          </span>
          {requiresCode && (
            <input
              name="code"
              type="password"
              autoComplete="off"
              placeholder="访问码"
              aria-label="访问码"
              required
            />
          )}
          <button type="submit" disabled={disabled}>
            {saving ? "正在保存…" : "保存并生成只读链接"}
          </button>
        </form>
      )}
      {message && <p role="status">{message}</p>}
    </div>
  );
}
