import { existsSync } from "node:fs";
import { join, resolve } from "node:path";

export const root = resolve(import.meta.dirname, "..");
export const vision = join(root, "services", "vision");
export const contracts = join(root, "contracts");
export const web = join(root, "apps", "web");
export const hasVision = existsSync(join(vision, "pyproject.toml"));
if (!hasVision)
  console.log("未找到 services/vision/pyproject.toml，跳过视觉服务。");
