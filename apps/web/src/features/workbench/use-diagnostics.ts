import type { Diagnostic, Wenpu } from "@wenaissance/contracts";
import { useEffect, useMemo, useRef, useState } from "react";
import { check } from "../../../../../packages/wenpu/src/index";

type Result = { w: Wenpu; diagnostics: Diagnostic[] };

// 大纹谱的覆盖率扫描会阻塞首帧。只接受当前快照的检查结果，切换或卸载时释放线程。
export function useDiagnostics(w: Wenpu) {
  const [result, setResult] = useState<Result>();
  const [failed, setFailed] = useState(false);
  const worker = useRef<Worker | null>(null);
  const sequence = useRef(0);
  const asyncCheck =
    !failed &&
    typeof Worker !== "undefined" &&
    w.layers.reduce((n, l) => n + (l.type === "fill" ? 0 : l.items.length), 0) >
      50;
  useEffect(() => {
    if (!asyncCheck) return;
    try {
      const thread = new Worker(new URL("./check-worker.ts", import.meta.url), {
        type: "module",
      });
      thread.onerror = () => setFailed(true);
      worker.current = thread;
      return () => {
        worker.current = null;
        thread.terminate();
      };
    } catch {
      setFailed(true);
    }
  }, [asyncCheck]);
  useEffect(() => {
    const thread = worker.current;
    if (!thread || !asyncCheck) return;
    const request = ++sequence.current;
    thread.onmessage = ({ data }) => {
      if (data.request === request)
        setResult({ w, diagnostics: data.diagnostics });
    };
    thread.postMessage({ request, w });
    return () => {
      thread.onmessage = null;
    };
  }, [w, asyncCheck]);
  const sync = useMemo(
    () => (asyncCheck ? undefined : check(w)),
    [w, asyncCheck],
  );
  return sync ?? (result?.w === w ? result.diagnostics : undefined);
}
