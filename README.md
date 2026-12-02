# herdr-cli-video-background

![Menu](docs/menu.png)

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
- Pauses only when you cannot see it: terminal window covered, minimized,
  hidden, on another Space, display asleep or screen locked. ffmpeg and
  yt-dlp are frozen and the last frame stays. A terminal that is visible but
  not focused keeps playing: on a second display, or after clicking the
  desktop. It resumes within half a second.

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

- Optional, for pausing only when the terminal cannot be seen: `swiftc`, from
  the Xcode Command Line Tools (`xcode-select --install`). The first video
  compiles a small helper into `.build/` of the plugin (about 2 seconds).
  Without it, the video pauses whenever another app is in front.

## Install

```sh
herdr plugin install patternlover/herdr-cli-video-background
```

To work on a local checkout, use `herdr plugin link /path/to/herdr-cli-video-background` instead.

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
  ● Playing nebula                              1080p · 30 fps

  VIDEO  ─────────────────────────────────────────────────────
    Play last video                                     nebula
    Play YouTube URL…
    Stop

  PRESETS  ───────────────────────────────────────────────────
  ▸ nebula  ●
    └  Play  Rename  URL  Move  Delete
    grass
    violet neon
    Save current as preset…

  LOOK  ──────────────────────────────────────────────────────
    Quality       ‹ 1080p         ›
    Blur          ‹ ■■■■□□□□    4 ›
    Brightness    ‹ ■■□□□□□□  10% ›
    Frame rate    ‹ 30 fps        ›

  ↑↓ move   ←→ change   ⏎ select   esc back
```

herdr draws the single rounded frame and its **Video background** title;
the mockup above is the actual 64-column NO_COLOR render with Play selected
in the open preset bar, without that outer frame (verified 2026-11-29).
Color mode uses a lavender pill for the chosen action and muted red for Delete.

- `↑`/`↓` move between selectable rows, wrapping at the ends.
  `⏎` selects. `Esc` goes back in a sub-mode, otherwise closes.
- Select **Play YouTube URL…** to type or paste a URL. `Backspace` edits,
  `Enter` confirms and `Esc` cancels. The same input is used to name a preset
  with **Save current as preset…**. Last-video actions are disabled until a
  video has been played.
- `⏎` on a preset opens an action bar directly below it:
  **Play · Rename · URL · Move · Delete**.
  `←`/`→` choose an action, `⏎` runs it, `Esc` closes the bar.
  Play is preselected, so `⏎` twice plays. Rename and URL open a
  prefilled inline input: `⏎` saves, `Esc` cancels back to the bar. Names are trimmed,
  non-empty, at most 24 characters and unique (case-insensitive); `__proto__`,
  `constructor` and `prototype` are reserved. URLs accept
  HTTP(S), or `youtube.com` / `youtu.be` without a scheme. Errors keep the editor
  open. Saving a URL does not restart playback: choose Play to start it.
- **Move** enters a live reorder mode: `↕` marks the preset, `↑`/`↓` move it
  without wrapping. `⏎` saves the new order; `Esc` restores the original order
  without saving. Both return to the action bar. The footer becomes
  `↑↓ move   ⏎ done   esc cancel`; `←`/`→` do nothing in this mode.
- **Delete** replaces the bar with **Delete <name>? · Cancel · Delete**,
  with Cancel preselected. `←`/`→` choose, `⏎` confirms, `Esc` returns to the bar.
  The bar stays one row below the highlighted preset, with a dim `└` connector.
  Action labels keep their columns when selection changes. Narrow bars remove
  connector spacing first, shorten Rename to Name, then tighten the gaps;
  confirmation keeps both choices and shortens only the preset name if needed.
- In **LOOK**, `←`/`→` change values and stop at either end (no wrap).
  `⏎` does nothing. Settings save immediately. While playing, changes restart the
  video once, 600 ms after the last change, from the beginning.
- Status, the current preset dot and feedback appear inside herdr's frame.
  Long names and URLs are shortened. Content has two-column side padding,
  centers when wider than 64 columns and has a minimum width of 36.
  The outer popup stays 70 columns wide; its height grows with the preset count
  from 26 to 40 rows, reserving space for the action bar and herdr's border.
  Only presets scroll, with dim `↑ N more` / `↓ N more` indicators;
  the selected preset and its bar stay visible together. Short windows remove
  decoration before actions. The footer uses the same four keys;
  sub-modes show `esc back`, except Move with its shorter done/cancel hints.
  At narrow widths the 42-column footer is clipped rather than reflowed.
  Set `NO_COLOR` for plain text.
  If the socket API is unavailable, opening falls back to the manifest's 70×26
  popup. Socket requests have a two-second absolute deadline; the CLI fallback
  is also limited to two seconds and reports a failure instead of hanging.
- The first frame appears after about 10 seconds, while yt-dlp starts the
  stream. The video plays muted.

### Menu shortcuts

| Keys | Action |
| --- | --- |
| `↑`/`↓` | Move between menu rows; reorder a preset in Move mode |
| `←`/`→` | Change LOOK value; choose preset action or deletion option |
| `⏎` | Activate VIDEO/save row; open preset bar; run action; save input or order |
| `Esc` | Back/cancel in a sub-mode, otherwise close |

`prefix+shift+b` stops the video without opening the menu.

Everything also works from a shell, run from the plugin root (the
`plugin_root` field of `herdr plugin list`):

```sh
node bin/herdr-cli-video-background.mjs start 'https://www.youtube.com/watch?v=FQoNuiPV4Qo'
node bin/herdr-cli-video-background.mjs save nebula  # save last video as a preset
node bin/herdr-cli-video-background.mjs start nebula
node bin/herdr-cli-video-background.mjs set quality 720p
node bin/herdr-cli-video-background.mjs set brightness 7%
node bin/herdr-cli-video-background.mjs stop
```

`help` lists every command.

After restarting Ghostty, press `prefix+b` then `enter`: the video is bound to
the terminal it was started on.

## Starter presets

A fresh install comes with seven presets. They are loaded only when there is no
config yet: delete or rename them freely, they do not come back. All are long
(1 to 12 hours), 4K and SDR, checked on 2026-11-29. Videos belong to their
creators and play from YouTube.

| Preset | Video | Channel |
| --- | --- | --- |
| Blue sky | [Blue Sky Screensaver, 10 h](https://www.youtube.com/watch?v=1VMI7nffU-Q) | Aerial Earth |
| Waterfalls | [Waterfalls from Above, 10 h](https://www.youtube.com/watch?v=tu8DoBIOLv8) | Aerial Earth |
| Misty forest | [Misty Forest Serenity, 1 h](https://www.youtube.com/watch?v=qDYundukhjc) | Frame Focus |
| Floating in space | [Floating In Space, 8 h](https://www.youtube.com/watch?v=5_Blq9W9cT8) | VISUALDON |
| Deep space | [Cosmic Relaxation, NASA footage, 8 h](https://www.youtube.com/watch?v=Y_plhk1FUQA) | Nature Relaxation Films |
| Synthwave sunset | [Calming Ocean Sunset Ambience, 12 h](https://www.youtube.com/watch?v=aSk-D86aOtc) | VISUALDON |
| Liquid ink | [Abstract Liquid Background, 9 h](https://www.youtube.com/watch?v=hOgVAYpHPCc) | Ambient Escape |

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
| `width` | Quality | 720p, 1080p | Frame size. The source stream follows it. 720p costs less than 1080p; with blur on they look almost the same. 1080p is the maximum: YouTube's H.264 streams stop there, so 1440p and 4K were CPU upscales of the 1080p video. Older configs with 1440p or 4K load as 1080p. |
| `blur` | Blur | off, 2, 4, 6, 8 | Blur radius in frame pixels. |
| `target` | Brightness | 5% to 20% | How bright the video is kept. Lower is darker and more readable. |
| `fps` | Frame rate | 24 fps, 30 fps, video | Highest rate sent to the terminal. A video never plays faster than its own rate: with 30 fps, a 60 fps video plays at 30; with video (stored as 60), a 30 fps video plays at 30 and a 60 fps one at 60. |
| `minDim`, `maxDim` | file only | 0 to 1 | Limits for the veil opacity. |
| `cacheMaxBytes` | file only | bytes; 0 disables | Maximum cached download; default 1073741824 (1 GiB). |
| `pauseInBackground` | file only | true, false | Pause while no terminal window can be seen; default true. |

The menu debounces restarts by 600 ms; `set` restarts a playing video immediately.
Edits to the file apply to the next video you start.

`presetOrder` stores preset names in display/list order, including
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

Open `docs/menu-preview.html`: it includes LOOK, Play, preset actions (Play or
Delete selected), delete confirmation and move mode at 64 columns, compact
36-column views and the centered 70×26 popup.
The preview adds herdr-style rounded chrome (#768186 border, #a798d7 title)
around the real content; the menu itself does not draw a frame. The preview
converts the actual ANSI output to HTML; the dark green gradient only mimics
the video background. Install JetBrains Mono (or JetBrainsMono Nerd Font)
for the reference typography.

`docs/menu.png` remains the unchanged screenshot of the real popup. Use
`?view=actions`, `?view=delete`, `?view=confirm` or `?view=move` to inspect the
preset modes. Compact variants: `?view=actions-narrow`, `?view=confirm-narrow`,
`?view=move-narrow`. The original `look`, `play`, `narrow` and `popup` views remain.
The README mockup is checked against the real NO_COLOR render by the tests.

## Cost

Cross benchmark on 2026-12-02: Apple M3 Pro, macOS 26.5, Ghostty 1.4,
ffmpeg 9.1, local copies of a 30 fps and a 60 fps YouTube video, drawn on a
real Ghostty window. 42 settings (720p and 1080p, every blur and frame rate),
v1.1.0 and v1.2.2 back to back (v1.3.0 draws the same way while in front and
adds the background pause). Totals are Ghostty + ffmpeg + Node, as a share
of one core, comparing only runs with the same app in front:

| Case | Change of the total, median (range) |
| --- | --- |
| Frame rate at or below the video's (most videos are 24-30 fps) | -14% (-7 to -25%) |
| 30 fps video, frame rate set to 60 in v1.1.0 (now "video") | -42% (-33 to -47%) |
| 60 fps video at 60 | -21% (-18 to -25%) |
| 60 fps video at 30 | -19% (-12 to -22%) |

Examples at 1080p with Ghostty in front: 30 fps video, blur 6, 30 fps:
82% -> 68%; same video at 60: 101% -> 66%; 60 fps video at 60, blur off:
90% -> 68%.

- Node: about 14 points less (median); it no longer copies 6 MB per frame,
  ffmpeg writes each frame file itself.
- ffmpeg: about 3 points more, for writing that file. Ghostty: unchanged
  (+1 point); it costs 20-40% in front and 3-10% when covered, set by the
  frame size. RGBA frames spare it an RGB->RGBA conversion.
- Every video frame is drawn: at least 98% of the video's frames per second
  in every run. Frames are never repeated to reach a rate the video lacks.
- While the terminal cannot be seen (covered, minimized, other Space,
  screen locked) ffmpeg and Ghostty drop to 0% and Node to about 0.4%; the
  visibility helper costs about 0.07% (2026-12-02). This is where most time is
  spent on a working day, so it is the largest saving.

Earlier measurements: a 1440p or 4K frame from YouTube's 1080p H.264 stream
cost ffmpeg 54-97% of a core alone (now capped at 1080p). v1.2.0 and v1.2.1
drew only about 10 of 30 frames per second, which looked like stutter: do not
use them. 720p costs less than 1080p and, with the blur on, looks almost the
same.

## How it works

Cache and failure handling verified: 2026-11-29.
The first download is also cached privately in the runtime directory. Once
complete, ffmpeg loops the local file without restarting the downloader.
`cacheMaxBytes` defaults to 1 GiB (1073741824 bytes); 0 disables caching.
Downloads over the cap fall back to re-downloading each loop. Caches are removed
on stop; abandoned caches of dead players are removed on startup. Failures back
off exponentially; six consecutive attempts without frames stop playback,
with the reason shown by `status` and when opening the menu.

1. `yt-dlp` downloads the stream and pipes it into `ffmpeg`, which decodes it in
   hardware, scales and crops it to 16:9 and blurs it.
2. ffmpeg writes each RGBA frame to one file in the private runtime directory,
   atomically (temporary file plus rename), so the terminal never reads a
   half-written frame. ffmpeg reads at the video's own speed (`-readrate 1`),
   never above it (`fps=min(N,source_fps)`), and is frozen (SIGSTOP) while no
   terminal window can be seen. A helper (`lib/visibility.swift`) checks the
   on-screen window list twice a second: owner, layer and bounds only, so no
   Screen Recording permission is needed.
   It also pipes a 64×36 thumbnail to the player for the veil. Every 8 ms the
   player checks the frame file; when a new one is in place (new inode) it
   sends a Kitty graphics command (`t=f`, `f=32`) for that file to the tty of
   the herdr client, that is, Ghostty itself, not a pane.
3. The image sits at `z < -1073741824`, below cells with a background color,
   and is stretched over the whole window. A second image, a black veil with an
   alpha computed from the thumbnail's average brightness, sits just above it.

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
