import { spawn, spawnSync } from "node:child_process";
import { join } from "node:path";
import { web, vision, hasVision } from "./paths.mjs";

const windows = process.platform === "win32";
const children = new Set();
let stopping = false;
function stop(code) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  for (const child of children) {
    if (!child.pid) continue;
    if (windows) spawnSync("taskkill", ["/pid", String(child.pid), "/t", "/f"]);
    else {
      try {
        process.kill(-child.pid, "SIGTERM");
      } catch (error) {
        if (error.code !== "ESRCH") throw error;
      }
    }
  }
}
function start(cwd, command, args) {
  const child = spawn(command, args, {
    cwd,
    stdio: "inherit",
    detached: !windows,
  });
  children.add(child);
  child.on("error", (error) => {
    console.error(error);
    stop(1);
  });
  child.on("exit", (code) => {
    children.delete(child);
    stop(code ?? 1);
  });
}
process.on("SIGINT", () => stop(130));
process.on("SIGTERM", () => stop(143));
start(web, process.execPath, [
  join(web, "node_modules", "vite", "bin", "vite.js"),
  "--port",
  "5173",
  "--strictPort",
]);
if (hasVision)
  start(vision, "uv", [
    "run",
    "uvicorn",
    "app.main:app",
    "--reload",
    "--port",
    "8000",
  ]);
