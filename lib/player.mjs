// Video background player: decodes a YouTube video and draws it behind the
// whole terminal window through the Kitty graphics protocol.
//
//   yt-dlp (download) -> ffmpeg (hw decode, scale, crop, blur) -> raw RGB frames
//   -> temp files -> Kitty "t=f" image commands written to the outer terminal tty
//
// Layering (Kitty spec): z < -1073741824 is drawn below cells that have their
// own background color, so herdr's active tab, pi's message and tool boxes and
// any colored cell stay opaque; only default-background cells show the video.
// A black RGBA overlay above the video adapts its alpha to the video's
// brightness, so text keeps the same contrast on bright and dark scenes.
import { spawn } from "node:child_process";
import { appendFileSync, openSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import tty from "node:tty";

const VIDEO_ID = 7_340_001;
const OVERLAY_ID = 7_340_002;
const Z_VIDEO = -1_073_741_826;
const Z_OVERLAY = -1_073_741_825;
// Terminal cell aspect (width / height). Only used to crop the 16:9 frame so it
// covers the window; small errors just crop a little more or less.
const CELL_RATIO = 0.5;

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
    logFile = null,
  } = opts;
  const log = (m) => logFile && appendFileSync(logFile, `${new Date().toISOString()} ${m}\n`);

  const out = new tty.WriteStream(openSync(ttyPath, "w"));
  const W = width;
  const H = Math.round((W * 9) / 16 / 2) * 2;
  const srcHeight = [480, 720, 1080, 1440, 2160].find((h) => h >= H) ?? 2160;
  const format =
    `bestvideo[height<=${srcHeight}][vcodec^=avc1]` +
    `/bestvideo[height<=${srcHeight}]/best[height<=${srcHeight}]`;
  const frameBytes = W * H * 3;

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

  // Mean luminance (0..1) from about 2000 sampled pixels.
  function meanLuma(data) {
    const pixels = data.length / 3;
    const step = Math.max(1, Math.floor(pixels / 2000));
    let sum = 0;
    let n = 0;
    for (let i = 0; i < pixels; i += step) {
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
  // Ring of temp files: the terminal may still be reading the previous one.
  const files = [0, 1, 2].map((k) => join(tmpdir(), `herdr-video-bg-${process.pid}-${k}.rgb`));
  let fileIndex = 0;
  let latest = null;
  let busy = false;
  let decoded = 0;
  let sent = 0;

  function frameCommand(data) {
    const path = files[fileIndex++ % files.length];
    writeFileSync(path, data);
    const r = coverRect();
    const ctrl =
      `a=T,f=24,t=f,s=${W},v=${H},x=${r.x},y=${r.y},w=${r.w},h=${r.h},` +
      `i=${VIDEO_ID},p=1,z=${Z_VIDEO},C=1,q=2,c=${gridCols()},r=${gridRows()}`;
    return atHome(apc(ctrl, Buffer.from(path).toString("base64")));
  }

  // Drop-latest: never queue frames behind a slow terminal.
  function pump() {
    if (busy || !latest) return;
    const data = latest;
    latest = null;
    busy = true;
    write(frameCommand(data), () => {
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
  // pipes the bytes into ffmpeg. Pacing: one frame read per tick; when nobody
  // reads, the pipe fills and ffmpeg and yt-dlp block (cheaper than ffmpeg -re).
  const hwaccel = process.platform === "darwin" ? ["-hwaccel", "videotoolbox"] : [];
  const vf = [
    `fps=${fps}`,
    `scale=${W}:${H}:force_original_aspect_ratio=increase:flags=fast_bilinear`,
    `crop=${W}:${H}`,
    // format=yuv420p first: hardware-decoded frames arrive as nv12, and boxblur
    // on nv12 tints the right half green (ffmpeg 9.1, verified 2026-11-28).
    blur > 0 ? `format=yuv420p,boxblur=${blur}:1` : null,
  ]
    .filter(Boolean)
    .join(",");

  let yt = null;
  let ff = null;
  let ticker = null;

  function startPipeline() {
    const ytChild = spawn(
      "yt-dlp",
      ["-q", "--no-warnings", "--no-playlist", "--no-part", "-f", format, "-o", "-", url],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    const ffChild = spawn(
      "ffmpeg",
      [
        "-hide_banner", "-loglevel", "error", ...hwaccel,
        "-threads", "2", "-filter_threads", "1",
        "-i", "pipe:0", "-an", "-vf", vf,
        "-pix_fmt", "rgb24", "-f", "rawvideo", "-",
      ],
      { stdio: ["pipe", "pipe", "pipe"] },
    );
    ytChild.stdout.pipe(ffChild.stdin);
    ffChild.stdin.on("error", () => {}); // EPIPE when ffmpeg exits first
    ytChild.stderr.on("data", (d) => log(`yt-dlp: ${d.toString().trim().slice(0, 300)}`));
    ffChild.stderr.on("data", (d) => log(`ffmpeg: ${d.toString().trim().slice(0, 300)}`));
    yt = ytChild;
    ff = ffChild;

    // End of the video (or an error): start again from the beginning.
    ffChild.on("exit", (code) => {
      ytChild.kill();
      if (stopping || ffChild !== ff) return;
      log(`ffmpeg exit ${code}: looping`);
      setTimeout(startPipeline, 1000);
    });

    clearInterval(ticker);
    ticker = setInterval(() => {
      const data = ffChild.stdout.read(frameBytes);
      if (!data) return;
      latest = data;
      if (decoded++ % 5 === 0) adaptDim(data);
      pump();
    }, 1000 / fps);
    log(`pipeline started ${W}x${H} @${fps} from <=${srcHeight}p`);
  }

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

  function stop(clear = true) {
    if (stopping) return;
    stopping = true;
    clearInterval(ticker);
    clearInterval(sizePoll);
    clearInterval(stats);
    yt?.kill();
    ff?.kill();
    if (clear) {
      try {
        out.write(apc(`a=d,d=I,i=${VIDEO_ID},q=2`) + apc(`a=d,d=I,i=${OVERLAY_ID},q=2`));
      } catch {}
    }
    for (const f of files) {
      try {
        unlinkSync(f);
      } catch {}
    }
    log("stopped");
    setTimeout(() => process.exit(0), 100);
  }

  log(`start ${url} on ${ttyPath} window=${cols}x${rows}`);
  startPipeline();
  return { stop };
}
