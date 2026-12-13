# Nano Banana 3 — JSON Prompting Tools

Tools for generating images and covers for DBA — Dream Body Academy with structured JSON prompts for Nano Banana 3 (Gemini image generation).

## Files

- `nano-banana-2-json-prompting-research.md` — research notes on JSON prompting for Nano Banana 3.
- `converter.py` — converts a plain-text prompt into a structured JSON prompt. Python standard library only, no extra dependencies.
- `index.html` — browser generator for JSON prompts. Open the file in a browser; no server needed.

## Nano Banana 3 — what's new

The set is updated for Nano Banana 3 (`gemini-nano-banana-3`, released 8 December 2026), the most accurate model in the Nano Banana line.

- Targeted object edits — isolate an object by tap or prompt and edit just that part.
- Cut an image into 3–6 PNG layers, or a layered SVG.
- Transparent backgrounds (PNG with alpha).
- Resolution — native 1K/2K, upscaled to 4K and 8K; the converter puts the resolution in `meta` (`"resolution": "2K"` by default, `"4K"` / `"8K"` when the text says so).
- Precise hex colours and exact font names.
- Stable characters and multi-step edits.
- Up to 4 images per request (10 on Pro/Ultra).

## Converter

```bash
python3 converter.py "a fitness trainer reviewing a client's progress in a bright gym"
```

It prints a JSON prompt with `subject`, `scene`, `technical`, `composition`, `colorRestriction`, and `advanced`.

Nano Banana 3 example — 8K with a transparent background:

```bash
python3 converter.py "a woman at a coffee shop in the morning, warm vibes, 8k, transparent background"
```

Its output has `"resolution": "8K"` in `meta` and `"background": "transparent"` in `scene`. Nano Banana 3: `meta` also always includes `resolution` ("2K" by default; "4K" / "8K" when the text says so), and `scene.background` is included only when a transparent background is requested.

## Generator

Open `index.html` in a browser, describe the scene, click **Generate JSON**, then copy the result.

## When to use

Use these tools when generating images or covers for DBA — for example app artwork, workout and program covers, and marketing images for trainers and clients.

Note: generated JSON is a prompt, not an image. Paste it into Nano Banana 3 / Gemini image generation to generate the image.
