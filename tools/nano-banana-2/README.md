# Nano Banana 2 — JSON Prompting Tools

Tools for generating images and covers for DBA — Dream Body Academy with structured JSON prompts for Nano Banana 2 (Gemini image generation).

## Files

- `nano-banana-2-json-prompting-research.md` — research notes on JSON prompting for Nano Banana 2.
- `converter.py` — converts a plain-text prompt into a structured JSON prompt. Python standard library only, no extra dependencies.
- `index.html` — browser generator for JSON prompts. Open the file in a browser; no server needed.

## Converter

```bash
python3 converter.py "a fitness trainer reviewing a client's progress in a bright gym"
```

It prints a JSON prompt with `subject`, `scene`, `technical`, `composition`, `colorRestriction`, and `advanced`.

## Generator

Open `index.html` in a browser, describe the scene, click **Generate JSON**, then copy the result.

## When to use

Use these tools when generating images or covers for DBA — for example app artwork, workout and program covers, and marketing images for trainers and clients.

Note: generated JSON is a prompt, not an image. Paste it into Nano Banana 2 / Gemini image generation to generate the image.
