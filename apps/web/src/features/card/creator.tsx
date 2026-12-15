import { useState, useRef } from "react";
import { Link, useNavigate } from "react-router";
import type { Sample } from "../../../../../packages/garment/src/sample";
import { describe } from "./poster";
import { DesignCard } from "./design-card";
import { attachShare, saveLocal } from "./records";
import { Share } from "./share";

export function Creator({
  sample,
  issues = [],
  id,
  onText,
}: {
  sample: Sample;
  issues?: string[];
  id?: string;
  onText?: (text: { name: string; description: string }) => void;
}) {
  const [name, setName] = useState(sample.name ?? "");
  const [description, setDescription] = useState(sample.description ?? "");
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState<string>();
  const card = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const current = {
    ...sample,
    name: name.trim(),
    description: description.trim(),
  };
  const dirty =
    name !== (sample.name ?? "") || description !== (sample.description ?? "");
  const unchanged = id && !dirty;
  const localId =
    saved || (unchanged && id?.startsWith("local-") ? id : undefined);
  const revision = JSON.stringify([name, description]);
  function change() {
    setError("");
    setSaved(undefined);
  }
  async function store(edit = false, shareId?: string) {
    setBusy(true);
    setError("");
    try {
      if (shareId && localId) {
        await attachShare(localId, shareId);
        return;
      }
      const key = await saveLocal(
        current,
        card.current?.querySelector("canvas") ?? null,
        shareId,
      );
      setSaved(key);
      if (edit) navigate(`/garment/${key}`);
    } catch {
      setError(
        shareId
          ? "链接已生成，但本机保存失败，请复制链接。"
          : "本机保存失败，请检查浏览器存储权限与剩余空间。",
      );
    } finally {
      setBusy(false);
    }
  }
  const editId = saved || (unchanged ? id : undefined);
  return (
    <div className="dc-creator">
      <div className="dc-editor">
        <label>
          作品名称
          <input
            disabled={busy}
            maxLength={32}
            placeholder={describe(sample).subtitle}
            value={name}
            onChange={(e) => {
              change();
              setName(e.target.value);
              onText?.({ name: e.target.value, description });
            }}
          />
        </label>
        <label>
          设计说明
          <textarea
            rows={1}
            disabled={busy}
            maxLength={120}
            placeholder="写下配色、纹样或灵感来源"
            value={description}
            onChange={(e) => {
              change();
              setDescription(e.target.value);
              onText?.({ name, description: e.target.value });
            }}
          />
        </label>
        <button
          className="dc-primary"
          type="button"
          disabled={!ready || busy || !!localId || !!issues.length}
          onClick={() => void store()}
        >
          {localId ? "已保存到本机" : id ? "另存新版本" : "保存到本机"}
        </button>
        {id &&
          (editId ? (
            <Link to={`/garment/${editId}`}>继续编辑</Link>
          ) : (
            <button
              type="button"
              disabled={!ready || busy || !!issues.length}
              onClick={() => void store(true)}
            >
              保存并继续编辑
            </button>
          ))}
      </div>
      {saved && (
        <p className="dc-saved" role="status">
          已加入本机作品夹　<Link to={`/card/${saved}`}>查看已保存版本</Link>
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {!issues.length && (
        <Share
          key={revision}
          localId={localId}
          sample={current}
          disabled={busy || !ready}
          onSaving={setBusy}
          onSaved={(shareId) => store(false, shareId)}
        />
      )}
      <div ref={card}>
        <DesignCard {...current} issues={issues} onReady={setReady} />
      </div>
    </div>
  );
}
