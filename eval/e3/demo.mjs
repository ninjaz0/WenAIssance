// 同一终端管理本机模型、视觉服务和前端。只绑定回环地址，密钥不落盘。
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { basename, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const root = resolve(import.meta.dirname, "../..");
const project = join(root, "services/vision");
const embedEnv = join(root, "var/m2-embed-env");
const web = join(root, "apps/web");
const host = "127.0.0.1";
const { values } = parseArgs({
  options: {
    setup: { type: "boolean" },
    offline: { type: "boolean" },
    worker: { type: "boolean" },
    e3: { type: "string" },
    supplement: { type: "boolean" },
    check: { type: "boolean" },
    name: { type: "string" },
    help: { type: "boolean" },
  },
});
if (values.help) {
  console.log(
    "node eval/e3/demo.mjs --setup  安装实时识纹的 Python 依赖\n" +
      "node eval/e3/demo.mjs [--offline | --worker] [--name 导入目录名] [--check]\n" +
      "node eval/e3/demo.mjs --e3 smoke | --e3 inbox [--supplement]",
  );
  process.exit(0);
}
if (values.setup) {
  const result = spawnSync(
    "uv",
    ["sync", "--locked", "--project", project, "--group", "embed"],
    {
      cwd: root,
      env: { ...process.env, UV_PROJECT_ENVIRONMENT: embedEnv },
      windowsHide: true,
      stdio: "inherit",
    },
  );
  if (result.error) console.error("无法运行 uv，请检查是否已安装。");
  process.exit(result.status ?? 1);
}
const live = !values.offline;
const evaluation = values.e3 !== undefined;
const alias = "qwen3-vl-2b";
const data =
  values.name === undefined
    ? join(root, "var")
    : join(root, "var/demo", values.name);
const key = randomBytes(32).toString("hex");
// 两种实时模式共用演示端口，避免占用 E1/E3 评测使用的 19381。
const modelPort = 19383;
const modelUrl = `http://${host}:${modelPort}/v1`;
const apiUrl = `http://${host}:18000`;
const site = `http://${host}:15173`;
const children = new Set();
let stopping = false;
let api;
let modelProcess;
let vite;
function stop(code) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  void vite?.close();
  for (const child of children) {
    // uv 在 Windows 上还有一个 Python 子进程。由标准输入管道通知它正常退出。
    if (child === api) child.stdin.end();
    else child.kill();
  }
}
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => stop(0));

function start(label, command, args, env, cwd = root) {
  if (stopping) throw Error("已停止");
  const child = spawn(command, args, {
    cwd,
    env: { ...process.env, ...env },
    windowsHide: true,
    stdio: ["pipe", "inherit", "inherit"],
  });
  children.add(child);
  child.stdin.on("error", () => {});
  child.on("error", (err) => {
    console.error(`${label} 无法启动：${err.message}`);
    stop(1);
  });
  child.on("exit", (code) => {
    children.delete(child);
    if (stopping) return;
    if (child === modelProcess && api && !values.check && !values.worker) {
      api.stdin.write("offline\n");
      return;
    }
    console.error(`${label} 已退出（${code}）。可用 --offline 启动五图演示。`);
    stop(1);
  });
  return child;
}

async function free(port) {
  await new Promise((ok, fail) => {
    const socket = createServer();
    socket.once("error", () =>
      fail(Error(`本机端口 ${port} 不可用，请先停止占用它的程序。`)),
    );
    socket.listen(port, host, () => socket.close(ok));
  });
}
async function waitFor(
  label,
  url,
  headers,
  ready,
  method = "GET",
  status = 200,
) {
  const end = Date.now() + 120000;
  while (!stopping && Date.now() < end) {
    try {
      const resp = await fetch(url, {
        method,
        headers,
        signal: AbortSignal.timeout(2000),
        redirect: "error",
      });
      if (resp.status === status && ready(await resp.json())) return;
    } catch {
      // 服务在加载权重期间可能尚未监听。
    }
    await delay(400);
  }
  throw Error(`${label} 未就绪，请检查资源、依赖或显存。`);
}

async function main() {
  if (
    evaluation &&
    (!["smoke", "inbox"].includes(values.e3) ||
      values.worker ||
      !live ||
      values.check ||
      values.name !== undefined)
  )
    throw Error("E3 使用本机 var/ 数据。请单独运行 --e3 smoke 或 --e3 inbox。");
  if (values.supplement && values.e3 !== "inbox")
    throw Error("仅 --e3 inbox 可选用补采表。");
  if (
    values.name !== undefined &&
    !/^[a-z0-9][a-z0-9-]{0,47}$/.test(values.name)
  )
    throw Error("目录名请用小写字母、数字或连字符。");
  const fromWeb = createRequire(join(web, "package.json"));
  if (values.worker && !live)
    throw Error("独立识纹服务需要完整模型，不能用 --offline。");
  const withWeb = !values.worker && !evaluation;
  if (withWeb && !existsSync(join(web, "node_modules/vite")))
    throw Error("缺少前端依赖，请先运行 pnpm setup。");
  if (withWeb && !existsSync(join(data, "files/curated/index.json")))
    throw Error("缺少精选图，请先导入演示包或运行 curated.py --prepare。");
  const ports = evaluation ? [] : [18000];
  if (live) ports.push(modelPort);
  if (withWeb) ports.push(15173);
  await Promise.all(ports.map(free));
  if (live) {
    const weights = join(data, "models", alias);
    const model = join(weights, "Qwen3VL-2B-Instruct-Q4_K_M.gguf");
    const projection = join(weights, "mmproj-Qwen3VL-2B-Instruct-Q8_0.gguf");
    for (const path of [
      model,
      projection,
      join(data, "models/dinov2-base/model.safetensors"),
      join(data, "models/dinov2-base/config.json"),
    ]) {
      if (!existsSync(path))
        throw Error(`缺少 ${basename(path)}，请导入完整包或加 --offline。`);
    }
    const executable =
      process.platform === "win32" ? "llama-server.exe" : "llama-server";
    const local = join(root, "var/m2-local/b13065", executable);
    const server =
      process.env.WEN_LLAMA_SERVER || (existsSync(local) ? local : executable);
    console.log("正在加载本机 Qwen3-VL-2B…");
    modelProcess = start(
      "llama-server",
      server,
      [
        "--host",
        host,
        "--port",
        String(modelPort),
        "--offline",
        "--no-webui",
        "--alias",
        alias,
        "-m",
        model,
        "--mmproj",
        projection,
        "-ngl",
        "99",
        "-t",
        "4",
        "--parallel",
        "2",
        "--ctx-size",
        "16384",
        "--image-max-tokens",
        "256",
        "--image-min-tokens",
        "64",
        "--cache-ram",
        "384",
        "--reasoning",
        "off",
        "--temp",
        "0",
        "--seed",
        "20261217",
        "--log-disable",
      ],
      { LLAMA_API_KEY: key, RECOGNIZE_TOKEN: "" },
    );
    await waitFor(
      "视觉模型",
      `${modelUrl}/models`,
      { Authorization: `Bearer ${key}` },
      (body) => body.data.some((m) => m.id === alias),
    );
    const anonymous = await fetch(`${modelUrl}/models`, {
      redirect: "error",
      signal: AbortSignal.timeout(3000),
    });
    if (anonymous.status !== 401) throw Error("模型鉴权未生效，停止启动。");
  }
  console.log(live ? "正在加载 DINOv2 和馆藏索引…" : "正在启动离线演示…");
  const env = {
    VAR_DIR: data,
    WEN_DINOV2_DIR: join(data, "models/dinov2-base"),
    HF_HUB_OFFLINE: "1",
    PYTHONUTF8: "1",
    PYTHONUNBUFFERED: "1",
    UV_PROJECT_ENVIRONMENT: live ? embedEnv : join(project, ".venv"),
    LLM_BASE_URL: live ? modelUrl : "",
    LLM_API_KEY: live ? key : "",
    LLM_VISION_MODEL: live ? alias : "",
    LLM_TEXT_MODEL: live ? alias : "",
    LLM_TIMEOUT: "20",
    // 本机演示和离线自检都不使用部署环境配置的远程算力。
    RECOGNIZE_UPSTREAM: "",
    ...(!values.worker
      ? { RECOGNIZE_TOKEN: "" }
      : values.check
        ? { RECOGNIZE_TOKEN: randomBytes(32).toString("hex") }
        : {}),
  };
  const uv = [
    "run",
    "--project",
    project,
    "--locked",
    "--offline",
    ...(live ? ["--group", "embed"] : []),
    "python",
  ];
  if (evaluation) {
    const command =
      values.e3 === "smoke"
        ? ["eval/e3/evaluate.py", "--smoke"]
        : [
            "eval/e3/inbox.py",
            "--run",
            "e3",
            ...(values.supplement ? ["--supplement"] : []),
          ];
    checkService(
      uv,
      { ...env, E3_LOCAL_KEY: key, E3_LOCAL_PORT: String(modelPort) },
      ...command,
    );
    return;
  }
  const args = [...uv, "eval/e3/demo-server.py"];
  if (values.worker) args.push("--worker");
  api = start("视觉服务", "uv", args, env);
  if (values.worker) {
    await waitFor(
      "独立识纹服务",
      `${apiUrl}/api/recognize`,
      {},
      (body) => body.error?.code === "unauthorized",
      "POST",
      401,
    );
    console.log("独立识纹已就绪", apiUrl);
    if (values.check) checkService(uv, env, "eval/e3/worker-check.py");
    return;
  }
  await waitFor(
    "视觉服务",
    `${apiUrl}/api/health`,
    {},
    (body) => body.ok && body.llm_configured === live,
  );
  process.env.VITE_API_BASE = "";
  const { createServer: createVite } = await import(
    pathToFileURL(fromWeb.resolve("vite")).href
  );
  vite = await createVite({
    root: web,
    cacheDir: join(root, "var/demo-vite"),
    server: {
      host,
      port: 15173,
      strictPort: true,
      proxy: { "/api": apiUrl, "/files": apiUrl },
    },
  });
  if (stopping) return vite.close();
  await vite.listen();
  await waitFor(
    "网页代理",
    `${site}/api/health`,
    {},
    (body) => body.ok && body.routers.includes("recognize"),
  );
  console.log(
    `\n${live ? "本机实时识纹" : "离线演示"}已就绪  ${site}/analyze\n按 Ctrl+C 关闭。\n`,
  );
  if (values.check) checkService(uv, env, "eval/e3/playback.py");
}

function checkService(uv, env, ...command) {
  const check = spawn("uv", [...uv, ...command], {
    cwd: root,
    env: { ...process.env, ...env },
    windowsHide: true,
    stdio: "inherit",
  });
  children.add(check);
  check.on("error", () => stop(1));
  check.on("exit", (code) => {
    children.delete(check);
    stop(code ?? 1);
  });
}
main().catch((err) => {
  if (!stopping) console.error(err.message);
  stop(1);
});
