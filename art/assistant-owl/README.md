# Construction owl

Open [preview.html](preview.html) in a browser to inspect all 28 actions offline. Click an action, then click a frame to pause on it. Use the arrows to step or the play button to resume. The viewer repeats even the one-shot actions for inspection.

## Using the artwork

- [animated/](animated/) contains a transparent animated PNG for each action. Use these files directly in an image element for simple playback.
- [frames/](frames/) contains 224 transparent 96 × 96 PNGs, numbered `00.png` through `07.png` in each action folder. The set includes 194 distinct drawings. Some actions share a resting pose or revisit an earlier drawing.
- [atlas.png](atlas.png) and [animations.json](animations.json) are the two files needed for a custom player. [poses.png](poses.png) shows one representative pose per action.
- [source/](source/) contains the [character model sheet](source/model.png), [image generation prompts](source/prompt.md), procedural pixel animation source, and offline player template.

## Playing the sheet

The sheet measures 768 × 2688 pixels. Each row holds eight frames of one action, ordered from left to right. Coordinates use the upper-left corner as the origin and start at zero. For frame index `i` of an action, crop a 96 × 96 square at `(i * 96, action.row * 96)`. Show it for `action.durationsMs[i]` milliseconds. Repeat if `action.loop` is true. Otherwise return to idle or switch to the next state when the last frame finishes.

Keep the local anchor at (48, 86), just below the feet. Walk and fly cycles animate in place so the app controls travel distance. Keep the full transparent padding, including on frames with tools and symbols. Use nearest-neighbor scaling at whole multiples of 96 pixels. For the web, use `image-rendering: pixelated` or set `context.imageSmoothingEnabled = false` on a canvas. For reduced motion, use the still at `action.files[action.posterFrame]`.

| Group | Actions |
| --- | --- |
| At rest | idle, blink, sleep, wake |
| Conversation | wave, listen, think, speak, nod, shake, point-left, point-right |
| Work | type, write, blueprint, inspect, hammer |
| Feedback | idea, question, alert, success, error, celebrate, wait |
| Movement | walk-left, walk-right, fly-left, fly-right |

## Editing

The built-in image generation tool produced the model sheet. The pixel artwork and motion are defined in [build.mjs](source/build.mjs). The white hard hat uses its own palette so it can be changed independently of the reflective vest. With Node.js 22 or newer, run `node source/build.mjs` from this folder to regenerate the stills, animated PNGs, sprite sheet, JSON, pose overview, and offline player. The script overwrites those exports. Save any manual edits separately first.
