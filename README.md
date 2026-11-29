# herdr-video-background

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
herdr plugin install patternlover/herdr-video-background
```

This is a private repository: you need read access, and `git` must be able to
clone it (for example through `gh auth login`). To work on a local checkout,
use `herdr plugin link /path/to/herdr-video-background` instead.

Add two keybindings to `~/.config/herdr/config.toml`:

```toml
[[keys.command]]
key = "prefix+b"
type = "plugin_action"
command = "patternlover.video-background.pick"
description = "video background: menu"

[[keys.command]]
key = "prefix+shift+b"
type = "plugin_action"
command = "patternlover.video-background.stop"
description = "video background: stop"
```

Then run `herdr server reload-config`.

## Use

Press `prefix+b` (with the default prefix, `ctrl+b` then `b`). A small menu
opens; every action is one key:

```text
Video background  ▶ nebula

  enter  play last video          u  play a YouTube URL
  1      nebula
  2      grass
  s      stop                     a  save last video as preset
                                  d  delete a preset

  q  quality    1080p     b  blur   4
  l  brightness 10%       f  fps    30
  (uppercase goes back: Q B L F)

  esc / x  close
```

- `u` asks for a YouTube URL, `1`-`9` play a saved preset, `enter` plays the
  last video again.
- `q`, `b`, `l`, `f` step through quality, blur, brightness and frame rate;
  the uppercase key steps back. If a video is playing it restarts with the new
  setting (it starts again from the beginning).
- The first frame appears after about 10 seconds, while yt-dlp starts the
  stream. The video plays muted.

`prefix+shift+b` stops the video without opening the menu.

Everything also works from a shell, run from the plugin root (the
`plugin_root` field of `herdr plugin list`):

```sh
node bin/herdr-video-background.mjs start 'https://www.youtube.com/watch?v=FQoNuiPV4Qo'
node bin/herdr-video-background.mjs save nebula      # save the last video as a preset
node bin/herdr-video-background.mjs start nebula
node bin/herdr-video-background.mjs set quality 1440p
node bin/herdr-video-background.mjs set brightness 7%
node bin/herdr-video-background.mjs stop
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
`node bin/herdr-video-background.mjs config`:

```json
{
  "width": 1920,
  "fps": 30,
  "blur": 4,
  "target": 0.1,
  "minDim": 0.5,
  "maxDim": 0.92,
  "presets": {}
}
```

| Key | Menu | Values | Meaning |
| --- | --- | --- | --- |
| `width` | `q` quality | 720p, 1080p, 1440p, 4K | Frame size. The source stream follows it. 720p costs about half of 1080p; with blur on they look almost the same. |
| `blur` | `b` | off, 2, 4, 6, 8 | Blur radius in frame pixels. |
| `target` | `l` brightness | 5% to 20% | How bright the video is kept. Lower is darker and more readable. |
| `fps` | `f` | 24, 30, 60 | Frames per second sent to the terminal. |
| `minDim`, `maxDim` | file only | 0 to 1 | Limits for the veil opacity. |

The menu and `set` restart a playing video so changes apply at once. Edits
to the file apply to the next video you start.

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
