import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { areSameFilePath, requireRepoRoot } from "./repo.mjs";

const usage =
  "用法：node skill/wenpu/scripts/analyze.mjs <图片路径> [--roi JSON] [--px-per-mm 数值] [--source JSON] [--out 输出JSON路径] [--api-base 地址]";

const MIME_BY_EXT = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
};

function resolveApiBase(overrideBase) {
  let raw = (
    overrideBase ??
    process.env.WENPU_API_BASE ??
    "http://localhost:8000"
  ).trim();
  if (!raw) raw = "http://localhost:8000";
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`无效的服务地址 WENPU_API_BASE：${raw}`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`服务地址仅支持 http 或 https 协议：${raw}`);
  }
  while (raw.endsWith("/")) raw = raw.slice(0, -1);
  return raw;
}

function formatHttpError(status, payload, baseUrl) {
  const code =
    typeof payload?.error?.code === "string" ? payload.error.code : "";
  const message =
    typeof payload?.error?.message === "string" ? payload.error.message : "";
  const suffix = message ? `：${message}` : "";

  if (status === 401) {
    return `访问码校验失败（401 ${code || "unauthorized"}）${suffix}。请设置环境变量 WENPU_ACCESS_CODE（对应请求头 X-Access-Code）后重试。`;
  }
  if (status === 413) {
    return `上传图片体积超限（413 ${code || "too_large"}）${suffix || "：图片不能超过 25 MB"}。`;
  }
  if (status === 422) {
    return `解纹输入不合法（422 ${code || "invalid_input"}）${suffix}。`;
  }
  if (status === 429) {
    if (code === "budget_exhausted") {
      return `今日模型调用额度已用完（429 budget_exhausted）${suffix || "：今天的模型调用额度已用完"}。`;
    }
    return `请求触发限流或额度限制（429 ${code || "rate_limited"}）${suffix}。`;
  }
  if (status === 502) {
    return `上游服务或模型网关异常（502 ${code || "bad_gateway"}）${suffix || "：上游接口不可达、超时或返回异常"}。`;
  }
  if (status === 503) {
    return `视觉服务暂不可用或未完成配置（503 ${code || "service_unavailable"}）${suffix || `：请检查 ${baseUrl} 服务状态与服务端配置`}。`;
  }
  return `解纹接口返回错误（HTTP ${status}${code ? ` ${code}` : ""}）${suffix}。`;
}

function isRedirectFetchError(error) {
  if (!(error instanceof Error)) return false;
  const causeMsg =
    error.cause instanceof Error
      ? error.cause.message
      : String(error.cause ?? "");
  const combined = `${error.message} ${causeMsg}`.toLowerCase();
  return combined.includes("redirect");
}

async function loadValidateAnalysis(repoRoot) {
  const contractsUrl = pathToFileURL(
    join(repoRoot, "contracts", "index.ts"),
  ).href;
  const mod = await import(contractsUrl);
  if (typeof mod.validateAnalysis !== "function") {
    throw new Error(
      "无法从 @wenaissance/contracts 加载 validateAnalysis 校验器",
    );
  }
  return mod.validateAnalysis;
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      roi: { type: "string" },
      "px-per-mm": { type: "string" },
      source: { type: "string" },
      out: { type: "string" },
      "api-base": { type: "string" },
      help: { type: "boolean" },
    },
  });

  if (values.help) {
    console.log(usage);
    return;
  }
  if (positionals.length !== 1) {
    throw new Error(usage);
  }

  const baseUrl = resolveApiBase(values["api-base"]);
  const imagePath = resolve(positionals[0]);
  const imageInfo = await stat(imagePath).catch(() => null);
  if (!imageInfo?.isFile()) {
    throw new Error(`未找到输入图片文件：${imagePath}`);
  }

  let outPath = null;
  if (values.out !== undefined) {
    if (!values.out.trim()) {
      throw new Error("选项 --out 不能为空");
    }
    outPath = resolve(values.out);
    const outInfo = await stat(outPath).catch(() => null);
    if (outInfo?.isDirectory()) {
      throw new Error(`输出路径 --out 不能是目录：${outPath}`);
    }
    if (await areSameFilePath(imagePath, outPath)) {
      throw new Error(
        "输出路径 --out 不能与输入图片指向同一文件，已中止执行以防覆盖原图。",
      );
    }
  }

  const repoRoot = requireRepoRoot();
  const validateAnalysis = await loadValidateAnalysis(repoRoot);

  const bytes = await readFile(imagePath);
  const mime =
    MIME_BY_EXT[extname(imagePath).toLowerCase()] ?? "application/octet-stream";

  const form = new FormData();
  form.set("file", new Blob([bytes], { type: mime }), basename(imagePath));
  if (values.roi !== undefined) form.set("roi", values.roi);
  if (values["px-per-mm"] !== undefined) {
    form.set("px_per_mm", values["px-per-mm"]);
  }
  if (values.source !== undefined) form.set("source", values.source);

  const headers = {};
  const accessCode = (
    process.env.WENPU_ACCESS_CODE ??
    process.env.ACCESS_CODE ??
    ""
  ).trim();
  if (accessCode) {
    headers["X-Access-Code"] = accessCode;
  }

  let response;
  try {
    response = await fetch(`${baseUrl}/api/analyze`, {
      method: "POST",
      headers,
      body: form,
      redirect: "error",
    });
  } catch (error) {
    if (isRedirectFetchError(error)) {
      throw new Error(
        `视觉服务返回了重定向响应（${baseUrl}/api/analyze），为保护上传图片与访问码隐私已拒绝跳转。请检查 WENPU_API_BASE 是否直接指向解纹服务地址。`,
      );
    }
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(
      `无法连接视觉服务（${baseUrl}/api/analyze）：${reason}。请确认已在仓库根目录启动服务（如 pnpm dev）或检查 WENPU_API_BASE。`,
    );
  }

  if (response.status >= 300 && response.status < 400) {
    throw new Error(
      `视觉服务返回了重定向响应（HTTP ${response.status}），为保护上传图片与访问码隐私已拒绝跳转。`,
    );
  }

  const rawText = await response.text();
  let payload = null;
  let jsonValid = false;
  if (rawText) {
    try {
      payload = JSON.parse(rawText);
      jsonValid = true;
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    throw new Error(formatHttpError(response.status, payload, baseUrl));
  }
  if (!jsonValid || payload === null || typeof payload !== "object") {
    throw new Error(
      `视觉服务返回的不是合法 JSON 对象（HTTP ${response.status}）。`,
    );
  }
  if (!validateAnalysis(payload)) {
    const details = (validateAnalysis.errors ?? [])
      .slice(0, 3)
      .map(
        (err) =>
          `${err.instancePath || "/"} ${err.message ?? "不符合 schema 约束"}`,
      )
      .join("；");
    throw new Error(
      `视觉服务返回的数据不符合 analysis 契约（HTTP ${response.status}）${details ? `：${details}` : ""}。`,
    );
  }

  const formatted = JSON.stringify(payload, null, 2);
  if (outPath !== null) {
    await mkdir(dirname(outPath), { recursive: true });
    await writeFile(outPath, `${formatted}\n`, "utf8");
  }
  console.log(formatted);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
