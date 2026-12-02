import { execFileSync } from 'node:child_process';
import { constants, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export const PLUGIN_ID = 'patternlover.cli-video-background';
export const DEFAULTS = { width: 1920, fps: 30, blur: 4, target: 0.1, minDim: 0.5, maxDim: 0.92, cacheMaxBytes: 1024 ** 3, pauseInBackground: true, presets: {}, presetOrder: [], last: null };
export const CHOICES = {
  // 1080p at most: see MAX_WIDTH in player.mjs.
  quality: { key: 'width', values: [1280,1920], label: v => ({1280:'720p',1920:'1080p'})[v] ?? `${v}px` },
  blur: { key: 'blur', values: [0,2,4,6,8], label: v => v === 0 ? 'off' : String(v) },
  brightness: { key: 'target', values: [0.05,0.07,0.1,0.14,0.2], label: v => `${Math.round(v*100)}%` },
  // 60 means the video's own rate, up to 60: frames are never repeated to
  // reach a rate the video does not have (a 30 fps video plays at 30).
  fps: { key: 'fps', values: [24,30,60], label: v => v === 60 ? 'video' : `${v} fps` },
};
// Reconcile legacy configs and concurrent additions without relying on object
// enumeration order (which sorts integer-like names).
export function presetNames(cfg) {
  const names = Array.isArray(cfg.presetOrder) ? cfg.presetOrder : [];
  return [...new Set([...names.filter(n => typeof n === 'string' && Object.hasOwn(cfg.presets,n)), ...Object.keys(cfg.presets)])];
}
export function validatePresetName(name) {
  if (!name) throw Error('Name cannot be empty');
  if ([...name].length > 24) throw Error('Name must be at most 24 chars');
  if (['__proto__','constructor','prototype'].includes(name.toLowerCase())) throw Error('Reserved preset name');
  return name;
}
export function configFile({ home = homedir(), env = process.env, queryHerdr = true } = {}) {
  let dir = env.HERDR_PLUGIN_CONFIG_DIR;
  if (!dir && queryHerdr) {
    try { dir = execFileSync(env.HERDR_BIN_PATH ?? 'herdr', ['plugin','config-dir',PLUGIN_ID], { encoding:'utf8', stdio:['ignore','pipe','ignore'] }).trim(); } catch {}
  }
  return join(dir || join(home,'.config/herdr/plugins/config',PLUGIN_ID), 'config.json');
}
// Loaded only on a fresh install (no config file and nothing to migrate).
// Long (1-12 h), 4K SDR, mostly silent ambient videos; checked with yt-dlp on 2026-11-29.
export const STARTER_PRESETS = Object.freeze({
  'Blue sky': 'https://www.youtube.com/watch?v=1VMI7nffU-Q',
  'Waterfalls': 'https://www.youtube.com/watch?v=tu8DoBIOLv8',
  'Misty forest': 'https://www.youtube.com/watch?v=qDYundukhjc',
  'Floating in space': 'https://www.youtube.com/watch?v=5_Blq9W9cT8',
  'Deep space': 'https://www.youtube.com/watch?v=Y_plhk1FUQA',
  'Synthwave sunset': 'https://www.youtube.com/watch?v=aSk-D86aOtc',
  'Liquid ink': 'https://www.youtube.com/watch?v=hOgVAYpHPCc',
});
export function loadConfig(options = {}) {
  const file = configFile(options);
  const home = options.home ?? homedir();
  if (!existsSync(file)) {
    for (const old of [join(home,'.config/herdr/plugins/config/patternlover.video-background/config.json'),join(home,'.config/herdr-video-background/config.json')]) {
      if (!existsSync(old)) continue;
      try {
        const value = JSON.parse(readFileSync(old,'utf8'));
        if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
      } catch { continue; }
      mkdirSync(dirname(file),{recursive:true});
      // Exclusive copy also protects a new config created during migration.
      try { copyFileSync(old,file,constants.COPYFILE_EXCL); } catch (err) { if (err.code !== 'EEXIST') throw err; }
      break;
    }
  }
  if (!existsSync(file)) {
    return { ...DEFAULTS, presets: { ...STARTER_PRESETS }, presetOrder: Object.keys(STARTER_PRESETS) };
  }
  try {
    const cfg = { ...DEFAULTS, ...JSON.parse(readFileSync(file,'utf8')) };
    cfg.presetOrder = presetNames(cfg);
    // Older configs may hold 1440p or 4K: they played the 1080p stream anyway.
    if (!(cfg.width <= 1920)) cfg.width = 1920;
    return cfg;
  }
  catch { return { ...DEFAULTS, presets: {}, presetOrder: [] }; }
}
export function saveConfig(cfg, options = {}) {
  const file = configFile(options);
  mkdirSync(dirname(file),{recursive:true});
  writeFileSync(file, `${JSON.stringify({...cfg,presetOrder:presetNames(cfg)},null,2)}\n`);
}
export function setSetting(name, raw) {
  const cfg = loadConfig();
  const choice = CHOICES[name];
  if (!choice) throw new Error(`unknown setting: ${name} (${Object.keys(CHOICES).join(', ')})`);
  const byLabel = choice.values.find(v => choice.label(v).toLowerCase() === String(raw).toLowerCase());
  const value = byLabel ?? Number(raw);
  if (name === 'quality' && !choice.values.includes(value)) throw new Error(`bad value for quality: ${raw} (720p or 1080p)`);
  if (!Number.isFinite(value)) throw new Error(`bad value for ${name}: ${raw}`);
  cfg[choice.key] = value; saveConfig(cfg); return choice.label(value);
}
