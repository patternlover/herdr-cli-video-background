import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig, saveConfig, STARTER_PRESETS } from '../lib/config.mjs';

const fresh = () => {
  const home = mkdtempSync(join(tmpdir(), 'starter-'));
  return { home, env: { HERDR_PLUGIN_CONFIG_DIR: join(home, 'cfg') }, queryHerdr: false };
};

test('a fresh install gets the starter presets, in order', () => {
  const o = fresh();
  const cfg = loadConfig(o);
  assert.deepEqual(cfg.presetOrder, Object.keys(STARTER_PRESETS));
  assert.equal(cfg.presets['Blue sky'], STARTER_PRESETS['Blue sky']);
  assert.ok(Object.keys(STARTER_PRESETS).every((n) => n.length <= 24));
  assert.ok(Object.values(STARTER_PRESETS).every((u) => /^https:\/\/www\.youtube\.com\/watch\?v=[\w-]{11}$/.test(u)));
});

test('starter presets are not returned by reference (editing one config does not leak)', () => {
  const o = fresh();
  loadConfig(o).presets['Blue sky'] = 'x';
  assert.equal(loadConfig(fresh()).presets['Blue sky'], STARTER_PRESETS['Blue sky']);
});

test('an existing config keeps its own presets, even when empty', () => {
  const o = fresh();
  const cfg = loadConfig(o);
  cfg.presets = {};
  cfg.presetOrder = [];
  saveConfig(cfg, o);
  assert.deepEqual(loadConfig(o).presetOrder, []);
});

test('a migrated old config keeps the user presets and gets no starters', () => {
  const o = fresh();
  const old = join(o.home, '.config/herdr/plugins/config/patternlover.video-background');
  mkdirSync(old, { recursive: true });
  writeFileSync(join(old, 'config.json'), JSON.stringify({ presets: { mine: 'https://youtu.be/abcdefghijk' } }));
  assert.deepEqual(loadConfig(o).presetOrder, ['mine']);
});
