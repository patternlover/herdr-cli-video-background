import { execFileSync, spawn } from "node:child_process";
import { chmodSync, constants, closeSync, fchmodSync, lstatSync, mkdirSync, openSync, readFileSync, unlinkSync, writeSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig, saveConfig } from "./config.mjs";
const SELF = fileURLToPath(new URL("../bin/herdr-cli-video-background.mjs", import.meta.url));
process.env.PATH = [process.env.PATH, "/opt/homebrew/bin", "/usr/local/bin"].join(":");
// Keep the existing runtime directory so stop/resume also finds pre-rename players.
const RUN_DIR = join(tmpdir(), `herdr-video-background-${userInfo().uid}`);
const pidFile = (ttyPath, options = {}) => join(options.runtimeDir ?? RUN_DIR, `${basename(ttyPath)}.pid`);
const inFlight = new Map();
export function secureRuntime(options = {}) {
  const dir = options.runtimeDir ?? RUN_DIR;
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stat = lstatSync(dir);
  if (!stat.isDirectory() || stat.isSymbolicLink() || stat.uid !== process.getuid()) {
    throw new Error(`unsafe runtime directory: ${dir} (expected a real directory owned by current uid)`);
  }
  if ((stat.mode & 0o777) !== 0o700) {
    // Our own real directory with looser permissions (created by v0.x with the
    // default umask): tighten it instead of refusing, or upgrades break.
    chmodSync(dir, 0o700);
    if ((lstatSync(dir).mode & 0o777) !== 0o700) {
      throw new Error(`unsafe runtime directory permissions: ${dir} (expected 0700)`);
    }
  }
}
export const runtimeDir = RUN_DIR;
const logFile = (ttyPath, options = {}) => join(options.runtimeDir ?? RUN_DIR, `${basename(ttyPath)}.log`);
export function removePlayerPid(ttyPath, options = {}) {
  try {
    const file = pidFile(ttyPath, options);
    if (lstatSync(file).isSymbolicLink()) return;
    const record = JSON.parse(readFileSync(file, 'utf8'));
    if ((record?.pid ?? record) === process.pid) unlinkSync(file);
  } catch {}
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
function runningPid(ttyPath, options = {}) {
  secureRuntime(options);
  const file = pidFile(ttyPath, options);
  try {
    if (lstatSync(file).isSymbolicLink()) throw new Error('unsafe pid file symlink');
  } catch (err) { if (err.code !== 'ENOENT') throw err; }
  try {
    const record = JSON.parse(readFileSync(file, 'utf8'));
    const pid = typeof record === 'number' ? record : record?.pid;
    if (!Number.isInteger(pid) || pid <= 1 || (typeof record === 'object' && record.tty !== ttyPath)) throw Error('invalid pid');
    const command = (options.ps ?? execFileSync)('ps', ['-o', 'args=', '-p', String(pid)], {encoding:'utf8'}).trim();
    const argv = command.split(/\s+/);
    const player = argv.findIndex(arg => /(?:^|\/)herdr-(?:cli-)?video-background\.mjs$/.test(arg));
    const ttyIndex = argv.indexOf('--tty', player + 2);
    if (player < 0 || argv[player + 1] !== 'run' || ttyIndex < 0 || argv[ttyIndex + 1] !== ttyPath) throw Error('foreign pid');
    (options.kill ?? process.kill.bind(process))(pid, 0);
    return pid;
  } catch {
    try { unlinkSync(file); } catch {}
    return null;
  }
}

async function stop(ttyPath, options = {}) {
  const pid = runningPid(ttyPath, options);
  if (!pid) return false;
  const kill = options.kill ?? process.kill.bind(process);
  try { kill(pid, 'SIGTERM'); } catch (err) { if (err.code !== 'ESRCH') throw err; }
  for (let i = 0; i < 20; i++) {
    await (options.sleep ?? (ms => new Promise(r => setTimeout(r, ms))))(100);
    try { kill(pid, 0); } catch { break; }
  }
  try { unlinkSync(pidFile(ttyPath, options)); } catch {}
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

export function validateUrl(input) {
  if (typeof input !== 'string') throw Error('Expected an HTTP(S) URL');
  let text = input.trim();
  if (/^(www\.)?(youtube\.com|youtu\.be)\//i.test(text)) text = `https://${text}`;
  if (!/^https?:\/\//i.test(text) || /\s/.test(text)) throw Error('Expected an HTTP(S) URL');
  try {
    const url = new URL(text);
    if (!['http:','https:'].includes(url.protocol) || !url.hostname) throw Error();
  } catch { throw Error('Expected an HTTP(S) URL'); }
  return text;
}

function resolveUrl(input, cfg) {
  if (input === "--last") {
    if (!cfg.last) throw new Error("no last video yet");
    return validateUrl(cfg.last);
  }
  if (Object.hasOwn(cfg.presets,input)) return validateUrl(cfg.presets[input]);
  try { return validateUrl(input); }
  catch { throw new Error(`not a URL or preset: ${input}`); }
}

function start(input, args = [], options = {}) {
  const ttyPath = resolveTty(args);
  if (options.signal?.aborted) return Promise.resolve(null);
  const request = {input, options};
  const current = inFlight.get(ttyPath);
  if (current) { current.latest = request; return current.promise; }
  const operation = {latest:request};
  inFlight.set(ttyPath, operation);
  operation.promise = (async () => {
    try {
      (options.checkDeps ?? checkDeps)();
      secureRuntime(options);
      await stop(ttyPath, options);
      const {input, options:latestOptions} = operation.latest;
      if (latestOptions.signal?.aborted) return null;
      const cfg = loadConfig();
      const url = resolveUrl(input, cfg);
      secureRuntime(latestOptions);
      const fd = openSync(pidFile(ttyPath, latestOptions), constants.O_CREAT | constants.O_TRUNC | constants.O_WRONLY | constants.O_NOFOLLOW, 0o600);
      try {
        fchmodSync(fd, 0o600);
        if (latestOptions.signal?.aborted) return null;
        const child = (latestOptions.spawn ?? spawn)(process.execPath, [SELF, 'run', url, '--tty', ttyPath], {
          detached:true, stdio:'ignore',
        });
        child.unref();
        writeSync(fd, JSON.stringify({pid:child.pid, startedAt:new Date().toISOString(), tty:ttyPath, url}));
      } finally { closeSync(fd); }
      // Reload after the stop wait: never restore a pre-stop settings snapshot.
      saveConfig({...loadConfig(), last:url});
      return {url, ttyPath};
    } finally { inFlight.delete(ttyPath); }
  })();
  return operation.promise;
}

// The caller resolves its target once; never switch to a newer client here.
async function applyIfPlaying(ttyPath, options = {}) {
  if (runningPid(ttyPath, options)) await start('--last', ['--tty', ttyPath], options);
}

export function status(ttyPath, options = {}) {
  const pid = runningPid(ttyPath, options);
  let message = '';
  if (!pid) {
    try {
      const last = readFileSync(logFile(ttyPath, options), 'utf8').trim().split('\n').at(-1).replace(/^\S+\s+/, '');
      if (last.startsWith('giving up:')) message = last;
    } catch {}
  }
  return { playing: Boolean(pid), pid, ...(message ? {message} : {}) };
}
export { resolveTty, runningPid, stop, checkDeps, resolveUrl, start, logFile, applyIfPlaying };
