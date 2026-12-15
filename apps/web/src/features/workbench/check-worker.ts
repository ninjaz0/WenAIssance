import type { Wenpu } from "@wenaissance/contracts";
import { check } from "../../../../../packages/wenpu/src/index";

self.onmessage = ({ data }: { data: { request: number; w: Wenpu } }) => {
  self.postMessage({ request: data.request, diagnostics: check(data.w) });
};
