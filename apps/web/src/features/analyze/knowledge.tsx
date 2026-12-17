import { Panel } from "@wenaissance/ui";
import { type Identification, serviceUrl } from "./api";

const composition = {
  wallpaper: "四方连续",
  frieze: "二方连续",
  rosette: "团花",
  single: "单独纹样",
  unknown: "构成待确认",
};

export function Knowledge({ result, cards, kbUnavailable }: Identification) {
  return (
    <Panel compact className="az-knowledge">
      <h2>识纹结果</h2>
      <p className="az-attribution">
        AI 生成 · {result.model.name} · {composition[result.composition]}
      </p>
      {result.out_of_taxonomy && (
        <strong>不在 24 类母题内（以下为表内相近参考，AI 生成）</strong>
      )}
      <p>{result.rationale}</p>
      {!!result.motifs.length && (
        <small>百分比为模型自评的置信度，仅供参考。</small>
      )}
      <ol className="az-motifs">
        {result.motifs.map((m) => {
          const card = cards.find((c) => c.id === m.kb);
          return (
            <li key={m.kb}>
              <h3>
                {m.name} · {(m.confidence * 100).toFixed(0)}%{" "}
                <small>{card ? "已核验" : "待核验"}</small>
              </h3>
              {card && (
                <>
                  <p>{card.definition}</p>
                  {card.meaning && <p>寓意　{card.meaning}</p>}
                  {!!card.periods.length && (
                    <p>母题流行年代　{card.periods.join("、")}</p>
                  )}
                  {!!card.carriers.length && (
                    <p>常见载体　{card.carriers.join("、")}</p>
                  )}
                  <details>
                    <summary>查看引文（{card.citations.length}）</summary>
                    {card.citations.map((c) => (
                      <p key={c}>{c}</p>
                    ))}
                  </details>
                </>
              )}
            </li>
          );
        })}
      </ol>
      {kbUnavailable && (
        <p role="status">知识库暂时无法读取，已隐藏知识卡解读。</p>
      )}
      <h3>相似馆藏</h3>
      {result.similar.length ? (
        <>
          <p>
            年代分布基于 {result.similar.length} 件开放馆藏的相似度，仅供参考。
          </p>
          <p>
            {result.period_distribution
              .map((p) => `${p.label} · ${p.count} 件`)
              .join("　") || "馆藏未提供年代"}
          </p>
          <ul className="az-artifacts">
            {result.similar.map(({ source, image, score }) => (
              <li key={source.id}>
                <a href={source.url} target="_blank" rel="noreferrer">
                  <img
                    src={serviceUrl(image)}
                    alt=""
                    loading="lazy"
                    referrerPolicy="no-referrer"
                  />
                  {source.title}
                </a>
                <small>
                  {[source.holder, source.period, source.license]
                    .filter(Boolean)
                    .join(" · ")}
                </small>
                <small>相似度 {(score * 100).toFixed(1)}%</small>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p>暂无相似馆藏。</p>
      )}
      {result.warnings?.map((warning) => (
        <small key={warning}>{warning}</small>
      ))}
    </Panel>
  );
}
