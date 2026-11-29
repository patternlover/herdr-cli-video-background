#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { PLUGIN_ID, CHOICES, configFile, loadConfig, saveConfig, setSetting } from "../lib/config.mjs";
import { start, stop, runningPid, resolveTty, resolveUrl, logFile, applyIfPlaying } from "../lib/control.mjs";
import { menu } from "../lib/menu.mjs";
const HELP = `herdr-cli-video-background - YouTube video behind the whole herdr window

Usage:
  herdr-cli-video-background start <url|preset>   play (replaces the current video)
  herdr-cli-video-background start --last         play the last video again
  herdr-cli-video-background stop                 stop the video
  herdr-cli-video-background status               show what is playing
  herdr-cli-video-background menu                 arrow-key menu (the prefix+b popup)
  herdr-cli-video-background set <name> <value>   quality 720p|1080p|1440p|4K, blur 0-8,
                                              brightness 5%-20%, fps 24|30|60
  herdr-cli-video-background save <name> [url]    save a preset (default: last video)
  herdr-cli-video-background rm <name>            delete a preset
  herdr-cli-video-background list                 list presets
  herdr-cli-video-background config               print the config file path

Options:
  --tty <path>   draw on this terminal instead of the attached herdr client
`;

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
      const { play } = await import("../lib/player.mjs");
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
    case "menu":
      await menu({ args });
      return;
    case "set": {
      const [name, value] = args;
      if (!name || value === undefined) throw new Error(`usage: set <${Object.keys(CHOICES).join("|")}> <value>`);
      const ttyPath = resolveTty(args);
      console.log(`${name}: ${setSetting(name, value)}`);
      await applyIfPlaying(ttyPath);
      return;
    }
    case "open-menu": {
      const herdr = process.env.HERDR_BIN_PATH ?? "herdr";
      execFileSync(herdr, ["plugin", "pane", "open", "--plugin", PLUGIN_ID, "--entrypoint", "menu"], {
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
      console.log(configFile());
      return;
    default:
      console.log(HELP);
  }
}

main().catch((err) => {
  console.error(`herdr-cli-video-background: ${err.message}`);
  process.exit(1);
});
