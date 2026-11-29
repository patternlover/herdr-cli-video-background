#!/usr/bin/env node
// herdr-video-background: YouTube video as background of the whole herdr window.
// Run `herdr-video-background help` for usage.
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir, userInfo } from "node:os";
import { basename, dirname, join } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";

const PLUGIN_ID = "patternlover.video-background";
const SELF = fileURLToPath(import.meta.url);
const ROOT = dirname(dirname(SELF));

// herdr may run plugin commands with a minimal PATH: add the usual tool dirs.
process.env.PATH = [process.env.PATH, "/opt/homebrew/bin", "/usr/local/bin"].join(":");

const DEFAULTS = {
  width: 1920, // frame width in px; the source quality follows it (1920 -> 1080p)
  fps: 30,
  blur: 4, // boxblur radius in frame px, 0 = sharp
  target: 0.1, // brightness (0..1) the dim overlay keeps the video at
  minDim: 0.5, // overlay alpha bounds
  maxDim: 0.92,
  presets: {},
  last: null,
};

const HELP = `herdr-video-background - YouTube video behind the whole herdr window

Usage:
  herdr-video-background start <url|preset>   play (replaces the current video)
  herdr-video-background start --last         play the last video again
  herdr-video-background stop                 stop the video
  herdr-video-background status               show what is playing
  herdr-video-background menu                 one-key menu (the prefix+b popup)
  herdr-video-background set <name> <value>   quality 720p|1080p|1440p|4K, blur 0-8,
                                              brightness 5%-20%, fps 24|30|60
  herdr-video-background save <name> [url]    save a preset (default: last video)
  herdr-video-background rm <name>            delete a preset
  herdr-video-background list                 list presets
  herdr-video-background config               print the config file path

Options:
  --tty <path>   draw on this terminal instead of the attached herdr client
`;

// --- paths ----------------------------------------------------------------
function configDir() {
  if (process.env.HERDR_PLUGIN_CONFIG_DIR) return process.env.HERDR_PLUGIN_CONFIG_DIR;
  try {
    const herdr = process.env.HERDR_BIN_PATH ?? "herdr";
    const dir = execFileSync(herdr, ["plugin", "config-dir", PLUGIN_ID], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (dir) return dir;
  } catch {}
  return join(homedir(), ".config", "herdr-video-background");
}
const CONFIG_FILE = join(configDir(), "config.json");
const RUN_DIR = join(tmpdir(), `herdr-video-background-${userInfo().uid}`);
const pidFile = (ttyPath) => join(RUN_DIR, `${basename(ttyPath)}.pid`);
const logFile = (ttyPath) => join(RUN_DIR, `${basename(ttyPath)}.log`);

function loadConfig() {
  try {
    return { ...DEFAULTS, ...JSON.parse(readFileSync(CONFIG_FILE, "utf8")) };
  } catch {
    return { ...DEFAULTS, presets: {} };
  }
}
function saveConfig(cfg) {
  mkdirSync(dirname(CONFIG_FILE), { recursive: true });
  writeFileSync(CONFIG_FILE, `${JSON.stringify(cfg, null, 2)}\n`);
}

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
      console.error(`herdr-video-background: herdr runs in ${term}, only Ghostty 1.4+ is tested: the video may not show.`);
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

// --- commands ---------------------------------------------------------------
// --- settings: each one has a short list of sensible values to cycle through -----
const CHOICES = {
  quality: { key: "width", values: [1280, 1920, 2560, 3840], label: (v) => ({ 1280: "720p", 1920: "1080p", 2560: "1440p", 3840: "4K" })[v] ?? `${v}px` },
  blur: { key: "blur", values: [0, 2, 4, 6, 8], label: (v) => (v === 0 ? "off" : String(v)) },
  brightness: { key: "target", values: [0.05, 0.07, 0.1, 0.14, 0.2], label: (v) => `${Math.round(v * 100)}%` },
  fps: { key: "fps", values: [24, 30, 60], label: String },
};

function cycle(cfg, name, step = 1) {
  const { key, values } = CHOICES[name];
  const i = values.indexOf(cfg[key]);
  cfg[key] = values[(i < 0 ? 0 : i + step + values.length) % values.length];
}

function setSetting(name, raw) {
  const cfg = loadConfig();
  const choice = CHOICES[name];
  if (!choice) throw new Error(`unknown setting: ${name} (${Object.keys(CHOICES).join(", ")})`);
  const byLabel = choice.values.find((v) => choice.label(v).toLowerCase() === String(raw).toLowerCase());
  const value = byLabel ?? Number(raw);
  if (!Number.isFinite(value)) throw new Error(`bad value for ${name}: ${raw}`);
  cfg[choice.key] = value;
  saveConfig(cfg);
  return choice.label(value);
}

// Restart the running video so a new setting applies now.
async function applyIfPlaying() {
  const ttyPath = resolveTty([]);
  if (runningPid(ttyPath)) await start("--last", []);
}

// One-key menu for the herdr popup. Everything the plugin can do is one key away.
async function menu() {
  const ask = async (q) => {
    process.stdin.setRawMode?.(false);
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const a = (await rl.question(q)).trim();
    rl.close();
    return a;
  };
  let note = "";
  for (;;) {
    const cfg = loadConfig();
    const names = Object.keys(cfg.presets);
    const playing = runningPid(resolveTty([]));
    const current = playing
      ? names.find((n) => cfg.presets[n] === cfg.last) ?? cfg.last
      : "stopped";
    const s = (name) => CHOICES[name].label(cfg[CHOICES[name].key]);
    const lines = [
      `\x1b[1mVideo background\x1b[0m  ${playing ? "▶" : "■"} ${current}`,
      "",
      "  enter  play last video          u  play a YouTube URL",
      ...names.slice(0, 9).map((n, i) => `  ${i + 1}      ${n}`),
      "  s      stop                     a  save last video as preset",
      "                                  d  delete a preset",
      "",
      `  q  quality    ${s("quality").padEnd(8)}  b  blur   ${s("blur")}`,
      `  l  brightness ${s("brightness").padEnd(8)}  f  fps    ${s("fps")}`,
      "  (uppercase goes back: Q B L F)",
      "",
      "  esc / x  close",
      note ? `\n  ${note}` : "",
    ];
    process.stdout.write(`\x1b[2J\x1b[H${lines.join("\n")}\n`);
    note = "";

    process.stdin.setRawMode?.(true);
    process.stdin.resume();
    const key = await new Promise((r) => process.stdin.once("data", (d) => r(d.toString())));
    process.stdin.setRawMode?.(false);
    process.stdin.pause();

    try {
      if (key === "\x1b" || key === "x" || key === "\x03") return;
      if (key === "\r" || key === "\n") {
        await start("--last", []);
        note = "playing, first frame in ~10s";
      } else if (key === "u") {
        const url = await ask("\n  YouTube URL: ");
        if (url) {
          await start(url, []);
          note = "playing, first frame in ~10s";
        }
      } else if (/^[1-9]$/.test(key) && names[Number(key) - 1]) {
        await start(names[Number(key) - 1], []);
        note = `playing ${names[Number(key) - 1]}`;
      } else if (key === "s") {
        note = (await stop(resolveTty([]))) ? "stopped" : "not running";
      } else if (key === "a") {
        const name = await ask("\n  preset name: ");
        if (name && cfg.last) {
          cfg.presets[name] = cfg.last;
          saveConfig(cfg);
          note = `saved ${name}`;
        }
      } else if (key === "d") {
        const n = await ask("\n  delete preset (number or name): ");
        const name = /^\d+$/.test(n) ? names[Number(n) - 1] : n;
        if (name && name in cfg.presets) {
          delete cfg.presets[name];
          saveConfig(cfg);
          note = `deleted ${name}`;
        }
      } else {
        const map = { q: "quality", b: "blur", l: "brightness", f: "fps" };
        const name = map[key.toLowerCase()];
        if (name) {
          cycle(cfg, name, key === key.toUpperCase() ? -1 : 1);
          saveConfig(cfg);
          await applyIfPlaying();
          note = `${name}: ${CHOICES[name].label(cfg[CHOICES[name].key])}${playing ? " (restarting video)" : ""}`;
        }
      }
    } catch (err) {
      note = `error: ${err.message}`;
    }
  }
}

async function main() {
  const [cmd = "help", ...args] = process.argv.slice(2);
  switch (cmd) {
    case "start": {
      if (!args[0]) throw new Error("usage: start <url|preset|--last>");
      const { url, ttyPath } = await start(args[0], args);
      console.log(`playing ${url} on ${ttyPath} (first frame in ~10s)`);
      return;
    }
    case "run": {
      // internal: the detached player process started by `start`
      const ttyPath = resolveTty(args);
      const cfg = loadConfig();
      const { play } = await import(join(ROOT, "lib", "player.mjs"));
      const player = play({ ...cfg, url: args[0], ttyPath, logFile: logFile(ttyPath) });
      process.on("SIGTERM", () => player.stop());
      process.on("SIGINT", () => player.stop());
      return;
    }
    case "stop": {
      const stopped = await stop(resolveTty(args));
      console.log(stopped ? "stopped" : "not running");
      return;
    }
    case "status": {
      const ttyPath = resolveTty(args);
      const pid = runningPid(ttyPath);
      const cfg = loadConfig();
      console.log(pid ? `playing on ${ttyPath} (pid ${pid}): ${cfg.last}` : "not running");
      if (pid) console.log(`log: ${logFile(ttyPath)}`);
      return;
    }
    case "pick":
    case "menu":
      await menu();
      return;
    case "set": {
      const [name, value] = args;
      if (!name || value === undefined) throw new Error(`usage: set <${Object.keys(CHOICES).join("|")}> <value>`);
      console.log(`${name}: ${setSetting(name, value)}`);
      await applyIfPlaying();
      return;
    }
    case "open-picker": {
      const herdr = process.env.HERDR_BIN_PATH ?? "herdr";
      execFileSync(herdr, ["plugin", "pane", "open", "--plugin", PLUGIN_ID, "--entrypoint", "picker"], {
        stdio: "inherit",
      });
      return;
    }
    case "save": {
      const [name, url] = args;
      if (!name) throw new Error("usage: save <name> [url]");
      const cfg = loadConfig();
      const target = url ? resolveUrl(url, cfg) : cfg.last;
      if (!target) throw new Error("nothing played yet: pass a url");
      cfg.presets[name] = target;
      saveConfig(cfg);
      console.log(`saved ${name} -> ${target}`);
      return;
    }
    case "rm": {
      const cfg = loadConfig();
      if (!(args[0] in cfg.presets)) throw new Error(`unknown preset: ${args[0] ?? ""}`);
      delete cfg.presets[args[0]];
      saveConfig(cfg);
      console.log(`removed ${args[0]}`);
      return;
    }
    case "list": {
      const { presets } = loadConfig();
      const names = Object.keys(presets);
      console.log(names.length ? names.map((n) => `${n}  ${presets[n]}`).join("\n") : "no presets");
      return;
    }
    case "config":
      console.log(CONFIG_FILE);
      return;
    default:
      console.log(HELP);
  }
}

main().catch((err) => {
  console.error(`herdr-video-background: ${err.message}`);
  process.exit(1);
});
