import { useEffect, useState } from "react";
import { Link } from "react-router";
import { type Entry, historyList, removeLocal } from "./records";
import { DesignCard } from "./design-card";
import { skirt } from "../../../../../packages/garment/src/pleat";

export const demo = {
  params: skirt,
  style: "mamian" as const,
  open: 74,
  color: 0,
  repeat: 80,
  material: "silk" as const,
};
export function Library() {
  const [entries, setEntries] = useState<Entry[]>();
  const [error, setError] = useState("");
  const [removing, setRemoving] = useState<string>();
  useEffect(() => {
    let active = true;
    function load() {
      historyList()
        .then((rows) => {
          if (active) setEntries(rows);
        })
        .catch(() => {
          if (active) setError("无法读取本机作品，请检查浏览器的存储权限。");
        });
    }
    load();
    window.addEventListener("focus", load);
    return () => {
      active = false;
      window.removeEventListener("focus", load);
    };
  }, []);
  async function remove(id: string) {
    try {
      await removeLocal(id);
      setEntries((prev) => prev?.filter((row) => row.id !== id));
      setRemoving(undefined);
    } catch {
      setError("移除失败，请重试。");
    }
  }
  return (
    <>
      <div className="dc-library-head">
        <div>
          <h2>
            本机作品夹
            {entries?.length ? <small>{entries.length} 件</small> : null}
          </h2>
          <p>作品保存在当前浏览器。清除网站数据会删除本机记录。</p>
        </div>
        <Link className="dc-primary" to="/garment/demo">
          ＋ 新建试样
        </Link>
      </div>
      {error && <p role="alert">{error}</p>}
      {!entries && !error && <p role="status">正在整理作品…</p>}
      {entries?.length === 0 && (
        <>
          <p className="dc-empty">
            还没有作品。去「着纹」生成设计卡，点「保存到本机」就能在这里找到它。
          </p>
          <div className="dc-example">
            <h2>示例作品</h2>
            <Link to="/garment/demo">从这件马面裙开始 →</Link>
          </div>
          <DesignCard {...demo} />
        </>
      )}
      <div className="dc-grid">
        {entries?.map((item) => (
          <article key={item.id}>
            <Link className="dc-cover" to={`/card/${item.id}`}>
              <div>
                {item.thumbnail && <img src={item.thumbnail} alt="" />}
                <small>AI 辅助设计</small>
              </div>
              <h3>{item.title}</h3>
            </Link>
            <p>
              {item.title !== item.subtitle && <>{item.subtitle}　</>}
              <time dateTime={item.at}>
                {new Date(item.at).toLocaleString("zh-CN", { hour12: false })}
              </time>
            </p>
            {removing === item.id ? (
              <div className="dc-row">
                <span>仅删除本机版本，已分享的链接仍有效。</span>
                <button type="button" onClick={() => setRemoving(undefined)}>
                  取消
                </button>
                <button type="button" onClick={() => void remove(item.id)}>
                  确认移除
                </button>
              </div>
            ) : (
              <div className="dc-row">
                <Link to={`/card/${item.id}`}>查看设计卡</Link>
                <Link to={`/garment/${item.id}`}>继续编辑</Link>
                {item.shareId && (
                  <Link to={`/s/${item.shareId}`}>查看分享</Link>
                )}
                <button type="button" onClick={() => setRemoving(item.id)}>
                  移除
                </button>
              </div>
            )}
          </article>
        ))}
      </div>
    </>
  );
}
