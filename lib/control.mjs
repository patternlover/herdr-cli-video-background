import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig, saveConfig } from "./config.mjs";
const SELF = fileURLToPath(new URL("../bin/herdr-cli-video-background.mjs", import.meta.url));
process.env.PATH = [process.env.PATH, "/opt/homebrew/bin", "/usr/local/bin"].join(":");
// Keep the existing runtime directory so stop/resume also finds pre-rename players.
const RUN_DIR = join(tmpdir(), `herdr-video-background-${userInfo().uid}`);
const pidFile = (ttyPath) => join(RUN_DIR, `${basename(ttyPath)}.pid`);
const logFile = (ttyPath) => join(RUN_DIR, `${basename(ttyPath)}.log`);

// --- target terminal ------------------------------------------------------
// The video must go to the outer terminal (Ghostty), i.e. the tty of the herdr
// client process, not to a pane: one image then covers every pane and split.
function herdrClientTty() {
  const ps = execFileSync("ps", ["-axo", "pid=,tty=,args="], { encoding: "utf8" });
  const clients = ps
    .split("\n")
    .map((line) => line.trim().match(/^(\d+)\s+(\S+)\s+(.*)$/))
    .filter(Boolean)
    .map(([, pid, ttyName, args]) => ({ pid: Number(pid), ttyName, args }))
    .filter(({ ttyName, args }) => {
      if (ttyName === "??" || ttyName === "-") return false;
      const [argv0, ...rest] = args.split(/\s+/);
      if (basename(argv0) !== "herdr") return false;
      // client invocations: `herdr`, `herdr --session x`, `herdr session attach x`
      return rest.length === 0 || rest[0] === "--session" || rest[0] === "--remote" ||
        (rest[0] === "session" && rest[1] === "attach");
    })
    .sort((a, b) => b.pid - a.pid); // most recently started first
  if (clients.length === 0) return null;
  const name = clients[0].ttyName;
  warnIfNotGhostty(clients[0].pid);
  return name.startsWith("/dev/") ? name : `/dev/${name}`;
}

// The outer terminal must implement Kitty graphics z-index layers and file
// transmission; only Ghostty 1.4+ is tested. Warn, do not refuse.
function warnIfNotGhostty(pid) {
  try {
    const env = execFileSync("ps", ["eww", "-o", "command=", "-p", String(pid)], { encoding: "utf8" });
    const term = env.match(/\bTERM_PROGRAM=(\S+)/)?.[1];
    if (term && term.toLowerCase() !== "ghostty") {
      console.error(`herdr-cli-video-background: herdr runs in ${term}, only Ghostty 1.4+ is tested: the video may not show.`);
    }
  } catch {}
}

function resolveTty(args) {
  const i = args.indexOf("--tty");
  if (i >= 0) return args[i + 1];
  const client = herdrClientTty();
  if (client) return client;
  if (process.stdout.isTTY) return "/dev/tty"; // plain terminal without herdr
  throw new Error("no herdr client found: attach herdr first, or pass --tty");
}

// --- process control --------------------------------------------------------
function runningPid(ttyPath) {
  try {
    const pid = Number(readFileSync(pidFile(ttyPath), "utf8"));
    process.kill(pid, 0);
    return pid;
  } catch {
    return null;
  }
}

async function stop(ttyPath) {
  const pid = runningPid(ttyPath);
  if (!pid) return false;
  process.kill(pid, "SIGTERM");
  for (let i = 0; i < 20; i++) {
    await new Promise((r) => setTimeout(r, 100));
    try {
      process.kill(pid, 0);
    } catch {
      break;
    }
  }
  try {
    unlinkSync(pidFile(ttyPath));
  } catch {}
  return true;
}

function checkDeps() {
  for (const [bin, flag] of [["yt-dlp", "--version"], ["ffmpeg", "-version"]]) {
    try {
      execFileSync(bin, [flag], { stdio: "ignore" });
    } catch {
      throw new Error(`${bin} not found. Install it, e.g.: brew install yt-dlp ffmpeg`);
    }
  }
}

function resolveUrl(input, cfg) {
  if (input === "--last") {
    if (!cfg.last) throw new Error("no last video yet");
    return cfg.last;
  }
  if (cfg.presets[input]) return cfg.presets[input];
  if (/^https?:\/\//.test(input)) return input;
  if (/^(www\.)?(youtube\.com|youtu\.be)\//.test(input)) return `https://${input}`;
  throw new Error(`not a URL or preset: ${input}`);
}

async function start(input, args) {
  checkDeps();
  const cfg = loadConfig();
  const url = resolveUrl(input, cfg);
  const ttyPath = resolveTty(args);
  await stop(ttyPath);
  mkdirSync(RUN_DIR, { recursive: true });
  const child = spawn(process.execPath, [SELF, "run", url, "--tty", ttyPath], {
    detached: true,
    stdio: "ignore",
  });
  child.unref();
  writeFileSync(pidFile(ttyPath), String(child.pid));
  cfg.last = url;
  saveConfig(cfg);
  return { url, ttyPath };
}

// Restart the running video so a new setting applies now.
async function applyIfPlaying() {
  const ttyPath = resolveTty([]);
  if (runningPid(ttyPath)) await start("--last", []);
}


export function status(ttyPath) { const pid = runningPid(ttyPath); return { playing: Boolean(pid), pid }; }
export { resolveTty, runningPid, stop, checkDeps, resolveUrl, start, logFile, applyIfPlaying };
