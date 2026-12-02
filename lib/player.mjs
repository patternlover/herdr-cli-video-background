// Video background player: decodes a YouTube video and draws it behind the
// whole terminal window through the Kitty graphics protocol.
//
//   yt-dlp (download) -> ffmpeg (hw decode, scale, crop, blur) -> one raw RGBA
//   frame file, replaced atomically by ffmpeg -> Kitty "t=f" image commands
//   written to the outer terminal tty
//
// Node never touches the full frames: ffmpeg writes them itself and pipes only
// a 64x36 thumbnail, used for the brightness veil and to pace the decoder.
// RGBA instead of RGB spares Ghostty a per-frame RGB->RGBA conversion.
//
// Layering (Kitty spec): z < -1073741824 is drawn below cells that have their
// own background color, so herdr's active tab, pi's message and tool boxes and
// any colored cell stay opaque; only default-background cells show the video.
// A black RGBA overlay above the video adapts its alpha to the video's
// brightness, so text keeps the same contrast on bright and dark scenes.
import { spawn, execFile, execFileSync } from "node:child_process";
import * as fs from "node:fs";
import { runtimeDir, secureRuntime, removePlayerPid } from './control.mjs';
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import tty from "node:tty";

const VIDEO_ID = 7_340_001;
const OVERLAY_ID = 7_340_002;
const Z_VIDEO = -1_073_741_826;
const Z_OVERLAY = -1_073_741_825;
// Terminal cell aspect (width / height). Only used to crop the 16:9 frame so it
// covers the window; small errors just crop a little more or less.
const CELL_RATIO = 0.5;
// Thumbnail piped to Node: about 2300 pixels for the mean brightness.
export const LUMA_W = 64;
export const LUMA_H = 36;
const LUMA_BYTES = LUMA_W * LUMA_H * 3;
// Frame file poll interval: under half a frame at 60 fps.
export const POLL_MS = 8;
// 1080p is the largest frame: YouTube's H.264 streams stop there, so larger
// frames were only CPU upscales of a 1080p video (54-97% of a core in ffmpeg,
// 2026-12-01) that the terminal then scaled again.
export const MAX_WIDTH = 1920;
// Front app check: lsappinfo costs under 10 ms of CPU per call (2026-12-02).
export const FOCUS_POLL_MS = 1000;

// Calls back with the pid of the frontmost app, or null if unknown. While the
// screen is locked the front app is loginwindow, so this also covers locking.
export function frontPid(cb, run = execFile) {
  run('/bin/sh', ['-c', 'lsappinfo info -only pid "$(lsappinfo front)"'], { timeout: 2000 }, (err, stdout) => {
    const m = !err && /"pid"=(\d+)/.exec(String(stdout));
    cb(m ? Number(m[1]) : null);
  });
}

// Visibility helper (lib/visibility.swift), compiled once into .build/ of the
// plugin. It checks every VIS_POLL_MS (a check costs well under 1 ms of CPU).
export const VIS_POLL_MS = 500;
const PLUGIN_ROOT = fileURLToPath(new URL('..', import.meta.url));

export function watchVisibility(termPid, { onChange, onFail, log }, deps = {}) {
  const run = deps.spawn ?? spawn;
  const { statSync, mkdirSync, renameSync } = deps.fs ?? fs;
  const root = deps.root ?? PLUGIN_ROOT;
  const src = join(root, 'lib', 'visibility.swift');
  const bin = join(root, '.build', 'visibility');
  let child = null, stopped = false, failed = false;
  const fail = (why) => { if (stopped || failed) return; failed = true; onFail(why); };
  function start() {
    if (stopped) return;
    child = run(bin, [String(termPid), String(VIS_POLL_MS)], { stdio: ['ignore', 'pipe', 'ignore'] });
    let buf = '';
    child.stdout.on('data', (d) => {
      buf += d;
      for (let i; (i = buf.indexOf('\n')) >= 0; buf = buf.slice(i + 1)) {
        const line = buf.slice(0, i).trim();
        if (!stopped && (line === '1' || line === '0')) onChange(line === '1');
      }
    });
    child.on('error', (e) => fail(e.message));
    child.on('exit', (code) => fail(`helper exit ${code}`));
  }
  let fresh = false;
  try { fresh = statSync(bin).mtimeMs >= statSync(src).mtimeMs; } catch {}
  if (fresh) start();
  else {
    const tmp = `${bin}.${process.pid}.tmp`;
    try { mkdirSync(join(root, '.build'), { recursive: true }); } catch (e) { fail(e.message); return { stop() { stopped = true; } }; }
    log?.('building visibility helper');
    const cc = run('swiftc', ['-O', '-o', tmp, src], { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    cc.stderr?.on('data', (d) => { err += d; });
    cc.on('error', (e) => fail(`swiftc: ${e.message}`));
    cc.on('exit', (code) => {
      if (code !== 0) return fail(`swiftc exit ${code} ${err.trim().split('\n').at(-1) ?? ''}`.trim());
      try { renameSync(tmp, bin); } catch (e) { return fail(e.message); }
      start();
    });
  }
  return { stop() { stopped = true; try { child?.kill(); } catch {} } };
}

// Pid of the app that owns the tty (Ghostty), found by walking up from a
// process on it (herdr -> shell -> login -> Ghostty, whose parent is launchd).
export function terminalAppPid(ttyPath, run = execFileSync) {
  try {
    const procs = new Map();
    let start = null;
    const name = ttyPath.replace(/^\/dev\//, '');
    for (const line of run('ps', ['-axo', 'pid=,ppid=,tty='], { encoding: 'utf8' }).split('\n')) {
      const [pid, ppid, t] = line.trim().split(/\s+/);
      if (!pid) continue;
      procs.set(Number(pid), Number(ppid));
      if (t === name && start === null) start = Number(pid);
    }
    for (let pid = start, hops = 0; pid && hops < 32; hops++) {
      const parent = procs.get(pid);
      if (parent === 1) return pid;
      pid = parent;
    }
  } catch {}
  return null;
}

const ESC = "\x1b";
const apc = (ctrl, payload = "") => `${ESC}_G${ctrl};${payload}${ESC}\\`;
// Save cursor, go home, draw, restore cursor: the app's cursor is untouched.
const atHome = (seq) => `${ESC}7${ESC}[H${seq}${ESC}8`;

export function play(opts) {
  const {
    url,
    ttyPath,
    width = 1920,
    fps = 30,
    blur = 4,
    target = 0.1,
    minDim = 0.5,
    maxDim = 0.92,
    pauseInBackground = true,
    logFile = null,
  } = opts;
  const { appendFileSync, openSync, unlinkSync, closeSync, fchmodSync, writeSync, readdirSync, statSync, constants } = opts.fs ?? fs;
  const spawnChild = opts.spawn ?? spawn;
  const { setInterval, clearInterval, setTimeout, clearTimeout } = opts.timers ?? globalThis;
  const now = opts.now ?? Date.now;
  const exit = opts.exit ?? (code => process.exit(code));
  const dir = opts.runtimeDir ?? runtimeDir;
  secureRuntime({runtimeDir:dir});
  const cachePath = join(dir, `${process.pid}.cache`);
  // ffmpeg's atomic_writing writes "<path>.tmp" and renames it over <path>, so
  // the terminal always opens a complete frame, never a half-written one.
  const framePath = join(dir, `${process.pid}.frame`);
  const removeFrames = (base) => { for (const p of [base, `${base}.tmp`]) { try { unlinkSync(p); } catch {} } };
  const cap = opts.cacheMaxBytes ?? 1024 ** 3;
  const log = (m) => logFile && appendFileSync(logFile, `${new Date().toISOString()} ${m}\n`);
  for (const name of readdirSync(dir)) {
    const match = name.match(/^(\d+)\.(cache|frame|frame\.tmp)$/);
    if (!match) continue;
    try { process.kill(Number(match[1]), 0); }
    catch (err) { if (err.code === 'ESRCH') { try { unlinkSync(join(dir,name)); } catch {} } }
  }
  const out = opts.out ?? new tty.WriteStream(openSync(ttyPath, "w"));
  const W = Math.min(width, MAX_WIDTH);
  const H = Math.round((W * 9) / 16 / 2) * 2;
  const srcHeight = [480, 720, 1080, 1440, 2160].find((h) => h >= H) ?? 2160;
  const format =
    `bestvideo[height<=${srcHeight}][vcodec^=avc1]` +
    `/bestvideo[height<=${srcHeight}]/best[height<=${srcHeight}]`;

  // Live window size. The player is detached and never receives SIGWINCH, and
  // out.columns/rows are only a cache refreshed by it: ask the tty directly.
  const windowSize = () => {
    const ws = [0, 0];
    const err = out._handle?.getWindowSize?.(ws);
    return !err && ws[0] > 0 ? ws : [out.columns || 80, out.rows || 24];
  };
  let [cols, rows] = windowSize();
  // One extra cell each way: the window is rarely an exact multiple of the cell
  // size, and the leftover strip at the bottom/right would stay uncovered.
  const gridCols = () => cols + 1;
  const gridRows = () => rows + 1;

  // Centered crop of the 16:9 frame that covers the window (object-fit: cover).
  function coverRect() {
    const windowAspect = (gridCols() * CELL_RATIO) / gridRows();
    if (windowAspect < W / H) {
      const w = Math.max(1, Math.round(H * windowAspect));
      return { x: Math.floor((W - w) / 2), y: 0, w, h: H };
    }
    const h = Math.max(1, Math.round(W / windowAspect));
    return { x: 0, y: Math.floor((H - h) / 2), w: W, h };
  }

  // --- adaptive dim overlay -------------------------------------------------
  let overlayAlpha = -1;
  let overlaySize = "";
  function drawOverlay(alpha) {
    const a = Math.round(alpha * 255);
    const size = `${cols}x${rows}`;
    if (Math.abs(a - overlayAlpha) < 4 && size === overlaySize) return;
    overlayAlpha = a;
    overlaySize = size;
    // 32x18 RGBA: base64 is 3072 bytes, one chunk under the 4096-byte limit.
    const px = Buffer.alloc(32 * 18 * 4);
    for (let i = 3; i < px.length; i += 4) px[i] = a;
    const ctrl =
      `a=T,f=32,s=32,v=18,i=${OVERLAY_ID},p=1,z=${Z_OVERLAY},C=1,q=2,` +
      `c=${gridCols()},r=${gridRows()}`;
    write(atHome(apc(ctrl, px.toString("base64"))));
  }

  // Mean luminance (0..1) of the thumbnail.
  function meanLuma(data) {
    const pixels = data.length / 3;
    let sum = 0;
    let n = 0;
    for (let i = 0; i < pixels; i++) {
      const o = i * 3;
      sum += 0.2126 * data[o] + 0.7152 * data[o + 1] + 0.0722 * data[o + 2];
      n++;
    }
    return sum / n / 255;
  }

  let smoothLuma = null;
  function adaptDim(data) {
    const luma = meanLuma(data);
    // Exponential smoothing, about one second at 30 fps sampled every 5 frames.
    smoothLuma = smoothLuma == null ? luma : smoothLuma * 0.8 + luma * 0.2;
    // Shown brightness = luma * (1 - alpha), so alpha = 1 - target / luma.
    const alpha = 1 - target / Math.max(smoothLuma, 1e-3);
    drawOverlay(Math.min(maxDim, Math.max(minDim, alpha)));
  }

  // --- frame output ---------------------------------------------------------
  // The terminal reads whatever frame the file holds when it handles the
  // command; a rename by ffmpeg in between only makes it newer.
  let latest = false;
  let drawnIno = null;
  let drawnSize = "";
  let busy = false;
  let decoded = 0;
  let sent = 0;
  const framePayload = Buffer.from(framePath).toString("base64");

  function frameCommand() {
    const r = coverRect();
    const ctrl =
      `a=T,f=32,t=f,s=${W},v=${H},x=${r.x},y=${r.y},w=${r.w},h=${r.h},` +
      `i=${VIDEO_ID},p=1,z=${Z_VIDEO},C=1,q=2,c=${gridCols()},r=${gridRows()}`;
    return atHome(apc(ctrl, framePayload));
  }

  // Drop-latest: never queue frames behind a slow terminal.
  function pump() {
    if (busy || !latest) return;
    latest = false;
    busy = true;
    write(frameCommand(), () => {
      busy = false;
      sent++;
      pump();
    });
  }

  let stopping = false;
  function write(s, cb) {
    if (stopping) return;
    out.write(s, cb);
  }
  // The window closed or the herdr client detached: nothing left to draw on.
  out.on("error", (err) => {
    log(`tty error ${err.code}: stopping`);
    stop(false);
  });

  // --- decode pipeline ------------------------------------------------------
  // googlevideo answers 403 to plain ffmpeg requests, so yt-dlp downloads and
  // pipes the bytes into ffmpeg. Pacing: ffmpeg reads at native speed
  // (-readrate 1) and yt-dlp blocks on the full pipe. Pacing by reading one
  // thumbnail per tick does not work: Node buffers ~9 thumbnails per pipe
  // read, so ffmpeg ran in bursts and most frames were replaced before they
  // were drawn (about 10 of 30 shown per second, measured 2026-12-01).
  const hwaccel = process.platform === "darwin" ? ["-hwaccel", "videotoolbox"] : [];
  // Above the source rate, fps=N only repeats frames: a 30 fps video at 60
  // fps blurred, wrote and uploaded every frame twice for the same picture.
  // So the chain runs at min(N, source rate) (pipe input, ffmpeg 9.1,
  // 2026-12-01); each frame is drawn once and stays until the next.
  const vf = [
    `fps='min(${fps},source_fps)'`,
    `scale=${W}:${H}:force_original_aspect_ratio=increase:flags=fast_bilinear`,
    `crop=${W}:${H}`,
    // format=yuv420p first: hardware-decoded frames arrive as nv12, and boxblur
    // on nv12 tints the right half green (ffmpeg 9.1, verified 2026-11-28).
    blur > 0 ? `format=yuv420p,boxblur=${blur}:1` : null,
  ]
    .filter(Boolean)
    .join(",");
  // neighbor: area/bilinear scaling of a full frame to 64x36 costs more than
  // the whole rest of the pipeline (ffmpeg 9.1, measured 2026-11-30).
  const graph =
    `[0:v]${vf},split=2[frame][thumb];` +
    `[thumb]scale=${LUMA_W}:${LUMA_H}:flags=neighbor,format=rgb24[luma]`;

  let yt = null;
  let ff = null;
  let ticker = null;
  let retry = null;
  let cacheFd = null;
  let cacheReady = false;
  let failures = 0;
  let emptyFailures = 0;
  const backoff = opts.backoffMs ?? [1000, 2000, 4000, 8000, 16000, 30000, 60000];
  function discardCache() {
    if (cacheFd !== null) { try { closeSync(cacheFd); } catch {} cacheFd = null; }
    cacheReady = false;
    try { unlinkSync(cachePath); } catch {}
  }

  function startPipeline() {
    if (stopping) return;
    retry = null;
    const cached = cacheReady;
    let bytes = 0, frames = 0, firstFrame = null, lastFrame = null;
    let ytCode = cached ? 0 : null, ffCode = null, ended = false, finished = false;
    let lastError = '';
    if (!cached && cap > 0) {
      try {
        cacheFd = openSync(cachePath, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | constants.O_NOFOLLOW, 0o600);
        fchmodSync(cacheFd, 0o600);
      } catch (err) {
        if (cacheFd !== null) discardCache();
        log(`cache unavailable: ${err.message}`);
      }
    }
    const ytChild = cached ? null : spawnChild('yt-dlp',
      ['-q', '--no-warnings', '--no-playlist', '--no-part', '-f', format, '-o', '-', url],
      {stdio:['ignore','pipe','pipe']});
    const ffChild = spawnChild('ffmpeg', [
      '-hide_banner', '-loglevel', 'error', ...hwaccel,
      // One thread each: decoding runs on the GPU, and extra filter threads
      // only add wake-ups (paced benchmark, ffmpeg 9.1, 2026-11-30).
      '-threads', '1', '-filter_threads', '1', '-filter_complex_threads', '1',
      // catchup 1: after a pause (screen lock) do not race to make up time.
      '-readrate', '1', '-readrate_catchup', '1',
      ...(cached ? ['-stream_loop', '-1', '-i', cachePath] : ['-i', 'pipe:0']),
      '-an', '-filter_complex', graph,
      '-map', '[frame]', '-pix_fmt', 'rgba', '-c:v', 'rawvideo',
      '-f', 'image2', '-update', '1', '-atomic_writing', '1', '-y', framePath,
      '-map', '[luma]', '-c:v', 'rawvideo', '-f', 'rawvideo', 'pipe:1',
    ], {stdio:['pipe','pipe','pipe']});
    yt = ytChild; ff = ffChild;
    const stderr = label => d => {
      const lines = d.toString().trim().split(/\r?\n/).filter(Boolean);
      if (lines.length) lastError = lines.at(-1).slice(0, 500);
      log(`${label}: ${d.toString().trim().slice(0,300)}`);
    };
    ffChild.stderr.on('data', stderr('ffmpeg'));
    ffChild.stdin.on('error', () => {});
    function finish() {
      if (finished || stopping || ffChild !== ff || ffCode === null || !ended || ytCode === null) return;
      finished = true;
      clearInterval(ticker);
      ytChild?.kill();
      if (cacheFd !== null) {
        closeSync(cacheFd); cacheFd = null;
        cacheReady = ytCode === 0 && bytes > 0;
      }
      const failed = ffCode !== 0 || ytCode !== 0 || frames === 0;
      if (failed || !cacheReady) discardCache();
      if (firstFrame !== null && lastFrame - firstFrame >= 10_000) failures = 0;
      emptyFailures = frames === 0 ? emptyFailures + 1 : 0;
      if (emptyFailures >= 6) {
        stop(true, `giving up: ${lastError || `ffmpeg exit ${ffCode}, yt-dlp exit ${ytCode}; zero frames`}`);
        return;
      }
      const delay = failed ? backoff[Math.min(failures++, backoff.length - 1)] : cacheReady ? 0 : 1000;
      log(`ffmpeg exit ${ffCode}, yt-dlp exit ${ytCode}: ${cacheReady ? 'looping from cache' : 'retry'} in ${delay}ms (${frames} frames)`);
      retry = setTimeout(startPipeline, delay);
    }
    if (ytChild) {
      ytChild.stderr.on('data', stderr('yt-dlp'));
      // A data listener tees the exact piped bytes; synchronous bounded writes
      // preserve pipe backpressure and cannot leave pending writes at EOF.
      ytChild.stdout.on('data', data => {
        if (cacheFd === null) return;
        bytes += data.length;
        if (bytes > cap) { log(`cache cap exceeded (${cap} bytes)`); discardCache(); return; }
        try {
          let offset = 0;
          while (offset < data.length) offset += writeSync(cacheFd, data, offset, data.length - offset);
        } catch (err) { log(`cache write failed: ${err.message}`); discardCache(); }
      });
      ytChild.stdout.pipe(ffChild.stdin);
      ytChild.on('close', code => { ytCode = code ?? -1; finish(); });
      ytChild.on('error', err => { lastError = err.message; ytCode = -1; ffChild.kill(); });
    }
    ffChild.stdout.on('end', () => { ended = true; finish(); });
    ffChild.on('close', code => {
      ffCode = code ?? -1;
      if (ytCode === null && !ytChild.stdout.readableEnded) ytChild.kill();
      finish();
    });
    ffChild.on('error', err => {
      lastError = err.message; ffCode = -1; ended = true;
      ytChild?.kill(); if (!ytChild) finish();
    });
    // Thumbnails only feed the veil and the failure counters.
    let pending = Buffer.alloc(0);
    ffChild.stdout.on('data', chunk => {
      pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
      while (pending.length >= LUMA_BYTES) {
        const data = pending.subarray(0, LUMA_BYTES);
        pending = pending.subarray(LUMA_BYTES);
        frames++;
        firstFrame ??= now(); lastFrame = now();
        if (decoded++ % 5 === 0) adaptDim(data);
      }
    });
    clearInterval(ticker);
    // Each frame is a new file renamed into place, so a new inode is a new
    // frame. Polling a stat is cheap and catches every frame up to 1000/POLL_MS fps.
    ticker = setInterval(() => {
      if (paused) return;
      // mtime too: APFS never reuses inode numbers, other filesystems may.
      let ino;
      try { const st = statSync(framePath, { bigint: true }); ino = `${st.ino}:${st.mtimeNs}`; } catch { return; }
      const size = `${cols}x${rows}`;
      if (ino === drawnIno && size === drawnSize) return;
      drawnIno = ino;
      drawnSize = size;
      latest = true;
      pump();
    }, POLL_MS);
    if (paused) signalChildren('SIGSTOP');
    log(`pipeline started ${W}x${H} @${fps} ${cached ? 'from cache' : `from <=${srcHeight}p`}`);
  }

  // While no terminal window can be seen (covered, minimized, hidden, on
  // another Space, display asleep, screen locked) freeze ffmpeg and yt-dlp:
  // SIGSTOP costs nothing and keeps their state. The last frame stays on
  // screen; nothing new is drawn. A terminal that is visible but not focused
  // (second display, desktop clicked) keeps playing.
  let paused = false;
  const signalChildren = (sig) => { for (const c of [yt, ff]) { try { c?.kill(sig); } catch {} } };
  function setHidden(hidden, why) {
    if (stopping || hidden === paused) return;
    paused = hidden;
    signalChildren(hidden ? 'SIGSTOP' : 'SIGCONT');
    log(`${hidden ? 'paused' : 'resumed'}: ${why}`);
  }
  const darwin = process.platform === 'darwin';
  const termPid = pauseInBackground && (darwin || opts.terminalPid !== undefined)
    ? (opts.terminalPid !== undefined ? opts.terminalPid : terminalAppPid(ttyPath))
    : null;
  if (pauseInBackground && darwin && !termPid) log('terminal app not found: no pause in background');
  let focusPoll = null;
  // Without the visibility helper (no swiftc): pause when another app is in
  // front, which also pauses a terminal that is visible but not focused.
  function focusFallback(why) {
    const probe = opts.frontPid === undefined ? (darwin ? frontPid : null) : opts.frontPid;
    if (!probe || stopping || focusPoll) return;
    if (why) log(`visibility helper unavailable (${why}): pausing when another app is in front`);
    focusPoll = setInterval(() => probe((front) => {
      if (front !== null) setHidden(front !== termPid, front !== termPid ? `app ${front} in front` : 'terminal in front');
    }), FOCUS_POLL_MS);
  }
  const watch = opts.visibility === undefined ? (darwin ? watchVisibility : null) : opts.visibility;
  const watcher = termPid && watch
    ? watch(termPid, {
        log,
        onChange: (visible) => setHidden(!visible, visible ? 'terminal visible' : 'terminal not visible'),
        onFail: (why) => { setHidden(false, 'visibility unknown'); focusFallback(why); },
      })
    : null;
  if (termPid && !watch) focusFallback();

  // Window resize: the next frame and overlay use the new size and crop.
  const sizePoll = setInterval(() => {
    const [c, r] = windowSize();
    if (c === cols && r === rows) return;
    cols = c;
    rows = r;
    overlaySize = "";
    log(`window ${cols}x${rows}`);
  }, 250);

  const stats = setInterval(() => {
    log(`fps=${(sent / 10).toFixed(1)} dim=${(overlayAlpha / 255).toFixed(2)} luma=${smoothLuma?.toFixed(3)}`);
    sent = 0;
  }, 10_000);

  function stop(clear = true, reason = 'stopped') {
    if (stopping) return;
    stopping = true;
    clearInterval(ticker);
    clearTimeout(retry);
    discardCache();
    removePlayerPid(ttyPath, {runtimeDir:dir});
    for (const sig of ['SIGTERM','SIGINT','SIGHUP']) process.off(sig, onSignal);
    process.off('exit', onExit);
    clearInterval(sizePoll);
    clearInterval(stats);
    clearInterval(focusPoll);
    watcher?.stop();
    yt?.kill();
    ff?.kill();
    // A stopped process keeps SIGTERM pending until it runs again.
    if (paused) signalChildren('SIGCONT');
    if (clear) {
      try {
        out.write(apc(`a=d,d=I,i=${VIDEO_ID},q=2`) + apc(`a=d,d=I,i=${OVERLAY_ID},q=2`));
      } catch {}
    }
    removeFrames(framePath);
    log(reason);
    setTimeout(() => exit(0), 100);
  }

  const onSignal = () => stop();
  const onExit = () => { discardCache(); removeFrames(framePath); removePlayerPid(ttyPath, {runtimeDir:dir}); };
  for (const sig of ['SIGTERM','SIGINT','SIGHUP']) process.on(sig, onSignal);
  process.on('exit', onExit);
  log(`start ${url} on ${ttyPath} window=${cols}x${rows}`);
  startPipeline();
  return { stop };
}
