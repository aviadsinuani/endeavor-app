import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const backendDir = path.join(rootDir, "backend");
const isProd = process.argv.includes("--prod");

const isWin = process.platform === "win32";
const venvPython = isWin
  ? path.join(backendDir, ".venv", "Scripts", "python.exe")
  : path.join(backendDir, ".venv", "bin", "python");

const pythonCmd = existsSync(venvPython) ? venvPython : isWin ? "python" : "python3";
const port = process.env.PORT || "8000";
const forwardedAllowIps = process.env.FORWARDED_ALLOW_IPS || "127.0.0.1";

const uvicornArgs = isProd
  ? [
      "-m",
      "uvicorn",
      "app.main:app",
      "--host",
      process.env.HOST || "0.0.0.0",
      "--port",
      port,
      "--proxy-headers",
      "--forwarded-allow-ips",
      forwardedAllowIps,
    ]
  : ["-m", "uvicorn", "app.main:app", "--reload", "--host", "127.0.0.1", "--port", port];

const child = spawn(pythonCmd, uvicornArgs, {
  cwd: backendDir,
  stdio: "inherit",
});

child.on("exit", (code) => {
  process.exit(code ?? 0);
});
