# herdr-cli-video-background

![Menu](docs/menu.png)

Menu layout, preset validation/order, popup deadlines, concurrent edits,
process-control regressions and configuration verified: 2026-11-29.
Playback and live popup opening were not re-tested in this update.

A [herdr](https://herdr.dev) plugin that plays a YouTube video, blurred and
dimmed, as the background of the whole herdr window: behind every pane, split,
tab bar and sidebar.

There is no extra window. The video is drawn by the terminal itself, through the
Kitty graphics protocol, below the text. So it works in fullscreen, does not
show up in Mission Control and needs no window transparency.

- One video for the whole window, however many panes you have.
- Readable: cells that have their own color (herdr's active tab, pi's message
  and tool boxes, selections) stay opaque. Only the default background shows
  the video.
- Automatic contrast: a dark veil follows the video's brightness, so text keeps
  the same contrast on bright and dark scenes.
- Follows window resizes, loops the video, stops by itself when the window
  closes.

Tested on 2026-11-28 with macOS 26.5, Ghostty 1.4.0, herdr 0.9.5, Node 26,
ffmpeg 9.1 and yt-dlp 2026.11.23.

## Requirements

- macOS (hardware decoding uses VideoToolbox; Linux is untested).
- [Ghostty](https://ghostty.org) 1.4 or later as the outer terminal. Other
  terminals with full Kitty graphics support (z-index layers and file
  transmission) may work but are untested.
- herdr 0.9.5 or later, running locally. Over SSH the terminal cannot read the
  frame files, so remote sessions are not supported.
- Node.js 20 or later, `ffmpeg` and `yt-dlp` on your `PATH`:

  ```sh
  brew install node ffmpeg yt-dlp
  ```

## Install

```sh
herdr plugin install patternlover/herdr-cli-video-background
```

This is a private repository: you need read access, and `git` must be able to
clone it (for example through `gh auth login`). To work on a local checkout,
use `herdr plugin link /path/to/herdr-cli-video-background` instead.

Add two keybindings to `~/.config/herdr/config.toml`:

```toml
[[keys.command]]
key = "prefix+b"
type = "plugin_action"
command = "patternlover.cli-video-background.menu"
description = "video background: menu"

[[keys.command]]
key = "prefix+shift+b"
type = "plugin_action"
command = "patternlover.cli-video-background.stop"
description = "video background: stop"
```

Then run `herdr server reload-config`.

## Use

Press `prefix+b` (with the default prefix, `ctrl+b` then `b`) to open the
arrow-navigable popup:

```text
╭─ Video background ───────────────────────────────────────╮
│  ● Playing nebula                        1080p · 30 fps  │
│                                                          │
│  VIDEO  ───────────────────────────────────────────────  │
│   Play last video                                nebula  │
│   Play YouTube URL…                                      │
│   Stop                                                   │
│                                                          │
│  PRESETS  ─────────────────────────────────────────────  │
│   nebula  ●                                              │
│   grass                                                  │
│   Save current as preset…                                │
│                                                          │
│  LOOK  ────────────────────────────────────────────────  │
│   Quality       ‹ 1080p         ›                        │
│ ▸ Blur          ‹ ■■■■□□□□    4 ›                        │
│   Brightness    ‹ ■■□□□□□□  10% ›                        │
│   Frame rate    ‹ 30 fps        ›                        │
│                                                          │
│  ↑↓ move   ←→ change   ⏎ select   esc close              │
╰──────────────────────────────────────────────────────────╯
```

- `↑`/`↓` or `j`/`k` move between selectable rows, wrapping at the ends.
  `Enter` selects. `Esc`, `q` or `Ctrl+C` closes (`q` is text during input).
- Select **Play YouTube URL…** to type or paste a URL. `Backspace` edits,
  `Enter` confirms and `Esc` cancels. The same input is used to name a preset
  with **Save current as preset…**. Last-video actions are disabled until a
  video has been played.
- Select a preset to play it. On a preset, `r` renames it and `u` edits its URL
  in a prefilled inline input: `Enter` saves, `Esc` cancels. Names are trimmed,
  non-empty, at most 24 characters and unique (case-insensitive); `__proto__`,
  `constructor` and `prototype` are reserved. URLs accept
  HTTP(S), or `youtube.com` / `youtu.be` without a scheme. Errors keep the editor
  open. Saving a URL does not restart playback: press `Enter` to play it.
- `d` on a preset asks for deletion: `y` confirms, `n` or `Esc` cancels.
  `J`/`K` or `Shift+↓`/`Shift+↑` move it down/up; selection follows it.
  Changes save immediately. `1`–`9` play preset N in the saved order; `s` stops.
- In **LOOK**, `←`/`→` or `h`/`l` change values; `Enter` steps forward.
  Values wrap. Settings save immediately. While playing, changes restart the
  video once, 600 ms after the last change, from the beginning.
- Status, the current preset dot and feedback appear in the box. Long names
  and URLs are shortened. The menu centers itself, caps its width at 60 columns
  (minimum 40). The outer popup is 70 columns wide; its height grows with the
  preset count from 26 to 40 rows. Only the preset list scrolls when needed,
  with dim `↑ N more` / `↓ N more` indicators; VIDEO, LOOK and the footer stay
  visible. Below 20 rows, decoration is removed but the selected preset stays
  visible (the title is also omitted below 13 rows). Preset rows have a contextual
  footer, abbreviated at narrow widths. Set `NO_COLOR` for plain box text.
  If the socket API is unavailable, opening falls back to the manifest's 70×26
  popup. Socket requests have a two-second absolute deadline; the CLI fallback
  is also limited to two seconds and reports a failure instead of hanging.
- The first frame appears after about 10 seconds, while yt-dlp starts the
  stream. The video plays muted.

### Menu shortcuts

| Keys | Action |
| --- | --- |
| `↑`/`↓`, `j`/`k` | Move selection |
| `Enter` | Play/select; save inline input |
| `←`/`→`, `h`/`l` | Change LOOK setting |
| `r`, `u` | Rename / edit URL of selected preset |
| `d`, then `y`/`n` | Delete selected preset / cancel |
| `J`/`K`, `Shift+↓`/`Shift+↑` | Move selected preset down/up |
| `1`–`9`, `s` | Play preset N / stop |
| `Esc` | Cancel input, otherwise close |
| `q`, `Ctrl+C` | Close (`q` is text during input) |

`prefix+shift+b` stops the video without opening the menu.

Everything also works from a shell, run from the plugin root (the
`plugin_root` field of `herdr plugin list`):

```sh
node bin/herdr-cli-video-background.mjs start 'https://www.youtube.com/watch?v=FQoNuiPV4Qo'
node bin/herdr-cli-video-background.mjs save nebula  # save last video as a preset
node bin/herdr-cli-video-background.mjs start nebula
node bin/herdr-cli-video-background.mjs set quality 1440p
node bin/herdr-cli-video-background.mjs set brightness 7%
node bin/herdr-cli-video-background.mjs stop
```

`help` lists every command.

After restarting Ghostty, press `prefix+b` then `enter`: the video is bound to
the terminal it was started on.

## Your herdr, Ghostty and pi setup

The plugin needs no change to your configuration: with a default herdr, a
default Ghostty and a default pi the video shows behind the panes and the
sidebar. A few optional settings make it look better. All of them live in your
own config files, not in the plugin.

**Rule of thumb:** the video shows only where a cell has the terminal's default
background. Anything with an explicit background color (herdr panels, pi's
message and tool boxes, the active tab) stays opaque on purpose, so it stays
readable.

### herdr

- **Default theme (catppuccin):** panes and sidebar show the video, the tab row
  keeps its dark band. Tested 2026-11-28 with an empty `config.toml`.
- **Any theme, tab row and status area over the video too:** add

  ```toml
  [theme.custom]
  panel_bg = "reset"
  ```

  With `theme.name = "terminal"`, `panel_bg = "reset"` makes herdr draw the text
  on the accent (active tab) with `surface_dim`. If that text looks grey, set
  `surface_dim` to a dark color, for example `surface_dim = "#17131f"`.
- **`theme.custom.sidebar_bg`:** if you set it, the sidebar gets that solid
  background. Remove it to see the video there.

### Ghostty

- `background-opacity` is not needed and can stay at `1`. The video is drawn by
  Ghostty inside the window, so it also works in native fullscreen.
- **Thin black strip at the top and left:** that is Ghostty's window padding,
  which images cannot cover. To remove it:

  ```ini
  window-padding-x = 0
  window-padding-y = 0
  window-padding-balance = false
  ```

  The bottom and right edges are covered by the player itself, which draws one
  cell past the grid.
- Padding changes apply after reloading the config (`cmd+shift+,`). Restart the
  video afterwards.

### pi and other apps

Nothing to configure. pi's default themes give messages, tool output and code
blocks their own background, so they stay readable over the video. Plain text
and the editor sit on the dimmed video. Any other terminal app behaves the same
way.

## Settings

Settings live in the plugin config file. Print its path with
`node bin/herdr-cli-video-background.mjs config`:

```json
{
  "width": 1920,
  "fps": 30,
  "blur": 4,
  "target": 0.1,
  "minDim": 0.5,
  "maxDim": 0.92,
  "presets": {},
  "presetOrder": []
}
```

| Key | Menu | Values | Meaning |
| --- | --- | --- | --- |
| `width` | Quality | 720p, 1080p, 1440p, 4K | Frame size. The source stream follows it. 720p costs about half of 1080p; with blur on they look almost the same. |
| `blur` | Blur | off, 2, 4, 6, 8 | Blur radius in frame pixels. |
| `target` | Brightness | 5% to 20% | How bright the video is kept. Lower is darker and more readable. |
| `fps` | Frame rate | 24, 30, 60 | Frames per second sent to the terminal. |
| `minDim`, `maxDim` | file only | 0 to 1 | Limits for the veil opacity. |

The menu debounces restarts by 600 ms; `set` restarts a playing video immediately.
Edits to the file apply to the next video you start.

`presetOrder` stores preset names in display/shortcut/list order, including
integer-like names. Older configs derive it from `Object.keys(presets)`;
unknown or duplicate entries are dropped and missing names appended. The
`presets` object remains compatible with older configs.

The config normally lives at
`~/.config/herdr/plugins/config/patternlover.cli-video-background/config.json`.
`HERDR_PLUGIN_CONFIG_DIR` overrides the directory. On first load, if the new
file is missing, the old `patternlover.video-background/config.json` is copied
first, or `~/.config/herdr-video-background/config.json` as a fallback. Existing
new config files are never overwritten by migration.

## Development

No npm dependencies. Run `npm test` (Node.js 20+). The player in `lib/player.mjs`
is separate from the pure menu model and injected menu I/O tests.

Generate the colored menu preview without starting herdr or the player:

```sh
node scripts/render-preview.mjs
```

Open `docs/menu-preview.html`: it includes LOOK and Play selections at 60
columns, a 40-column compact view and the centered 70×26 popup. The preview
converts the actual ANSI output to HTML; the dark green gradient only mimics
the video background. Install JetBrains Mono (or JetBrainsMono Nerd Font)
for the reference typography.

`docs/menu.png` is the `?view=look` preview captured at a 572×426 CSS-pixel
viewport with a device scale factor of 2 (1144×852 PNG), including a small
margin. Only `docs/menu.png` and `docs/menu-preview.html` are retained;
use `?view=play`, `?view=narrow` or `?view=popup` in the HTML for the other views.
The README mockup is checked against the real NO_COLOR render by the tests.

## Cost

Measured on an Apple M3 Pro with the defaults (1920 px, 30 fps, blur 4): about
60% of one CPU core in total, split between ffmpeg (about 30%), Ghostty and
Node. Decoding runs on the GPU. The CPU work is the blur and copying 6 MB per
frame to the terminal. With `"width": 960` the cost roughly halves, and with
the blur on it looks almost the same.

## How it works

1. `yt-dlp` downloads the stream and pipes it into `ffmpeg`, which decodes it in
   hardware, scales and crops it to 16:9 and blurs it.
2. The player reads one raw RGB frame per tick, writes it to a temporary file
   and sends a Kitty graphics command (`t=f`) to the tty of the herdr client,
   that is, Ghostty itself, not a pane.
3. The image sits at `z < -1073741824`, below cells with a background color,
   and is stretched over the whole window. A second image, a black veil with an
   alpha computed from the video's average brightness, sits just above it.

## Troubleshooting

- **`prefix+b` does nothing while an SSH machine is selected.** herdr runs
  plugin actions on the machine you are viewing, and the video can only be
  drawn by your local terminal. Select a local tab first, then press `prefix+b`.

- **Nothing appears.** Run the `status` command and read the log it prints.
  Check that you are in Ghostty 1.4 or later and that herdr runs locally.
- **The video stops after a Ghostty restart.** This is expected: start it again.
- **Two Ghostty windows with herdr.** The video goes to the herdr client started
  most recently. Pass `--tty /dev/ttysNNN` to choose a window.
- **"only Ghostty 1.4+ is tested" warning.** herdr runs in another terminal.
  The video needs Kitty graphics z-index layers and file transmission; without
  them nothing is drawn.
- **Colors look washed out.** Lower `target` in the settings (for example `0.07`)
  for a darker veil, or raise `blur`.
