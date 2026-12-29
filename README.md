# Sneaker Studio

**[Try it in your browser](https://jeffers97.github.io/sneaker-studio/)**

Design a sneaker in your size in the browser, then download it for 3D printing. The geometry engine is written in [Blood](https://github.com/anomalyco/blood) and runs as WebAssembly, so there is no server.

## What it does

- Sizes for US Men 7–13, US Women 5–10 and EU 38–46, left or right foot
- Sliders for fit, collar, toe box, wall thickness, heel height, drop, toe spring and tread
- Three tread patterns and six colorways
- Show or hide each part, pull the shoe apart, see the foot form inside, or switch to wireframe
- Fit check against the standard measurements for the chosen size
- Named designs, saved in your browser
- STL downloads: an upper, midsole and outsole that fit together, or the whole shoe in one file, with the parts overlapping slightly so your slicer joins them

## How it works

Many modeling tools build a shoe by cutting solids out of each other, which can leave tiny gaps that confuse a slicer. This engine builds each part as one continuous skin instead:

1. **Outline.** The foot measurements become a smooth outline with an exact length, ball width and heel width.
2. **Rings.** Each part is a stack of rings that follow the outline. The upper runs up the outside, over the collar and back down the inside, so its walls have real thickness.
3. **Caps.** The first and last rings are filled with a grid. On the outsole, that grid is pushed down to form the tread.
4. **Check.** After every change, the engine counts edges that aren't shared by exactly two triangles. Zero means the part is closed, and the page shows the result.

The tests check every part at the slider limits and confirm that the foot never touches the upper.

## Run it

You need Node 22, Clang, `wasm-ld` (part of LLD) and [Blood 0.0.26](https://github.com/anomalyco/blood/releases/tag/v0.0.26). Blood is pre-alpha, so other versions may not work.

```bash
npm install
npm run engine   # compile the Blood engine to WebAssembly
npm run dev
```

`npm test` runs the engine's tests and `npm run build` makes the finished site in `dist/`.

## Project layout

| Path | What's there |
|---|---|
| `engine/shoe.blood` | The shoe: outline, upper, midsole, outsole and foot form |
| `engine/mesh.blood` | Closed meshes made from rings and caps |
| `engine/math.blood` | Vectors and curves |
| `engine/api.blood` | The function the web page calls |
| `src/` | The page: 3D view, controls and STL files |

## Before you print

This is a design tool, not tested footwear. The shapes are checked by software, but nobody has worn or load-tested a print. The sizes are approximate, so print the foot form first and compare it with your foot. Use a flexible filament such as TPU for anything you plan to wear.
