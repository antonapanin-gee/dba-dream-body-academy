# Nano Banana 2 — JSON Prompting Research
> Research date: 2026-02-28
> Sources: Reddit, X, GitHub, blogs, tutorials

---

## What is Nano Banana 2?

Nano Banana 2 (also called **Nano Banana Pro**) is Google's AI image generation model, built on **gemini-2.5-flash-image**. Key specs:

- **4K resolution** output
- **5-character consistency** — keeps characters stable across multiple generations
- **Flash speeds** — fast inference compared to full diffusion pipelines
- Accessible via **Gemini Ultra** subscription (Ultra tier removes watermarks)
- Community discussion on r/promptingmagic, r/Bard, r/GoogleGemini

> Note: Some users on r/Bard reported regression compared to NB1 outputs — this is an active debate in the community.

---

## Nano Banana 3 — update (December 2026)

> This folder stays `tools/nano-banana-2/` so existing links keep working — the set has been updated for Nano Banana 3.

Nano Banana 3 (`gemini-nano-banana-3`, released 8 December 2026) is the most accurate model in the Nano Banana line. Source: Google, “Introducing Nano Banana 3” (blog.google).

### What is new

- Targeted object edits — isolate an object by tap or prompt and edit just that part.
- Cut an image into 3–6 PNG layers, or a layered SVG.
- Transparent backgrounds (PNG with alpha).
- Native 1K/2K output, upscaled to 4K and 8K.
- Precise hex colours and fonts.
- Stable characters and multi-step edits.
- Up to 4 images per request (10 on Pro/Ultra).
- Pricing/access — API is paid tier only; 1K costs the same as before ($0.0336), 8K is $0.3402.

### How this affects JSON prompts

- The JSON-prompt approach still applies unchanged.
- State the resolution in `meta`, e.g. `"resolution": "8K"` (default `"2K"`; the converter derives `"4K"`/`"8K"` from `4k`/`8k` in the text).
- For a transparent background, set `"background": "transparent"` in `scene` — the converter does this when the text contains `transparent` or Russian `прозрачн`.
- Name the target object precisely when asking for an object edit.
- Ask for layers / layered SVG explicitly when you need them.
- Use exact hex colours, e.g. `"#1E3A5F"`, and exact font names.

## Why JSON Prompting?

JSON prompting forces the model to categorize information into discrete fields rather than parsing a wall of text. The research-backed advantages:

| Metric | Natural Language | JSON Prompting |
|--------|-----------------|----------------|
| Color accuracy | ~68% | ~92% |
| Inference speed | 500ms–1.2s | 200–700ms |
| Batch processing | baseline | ~40% faster |
| Reproducibility | low | high (via seed) |

**Core benefits:**
- **Separation of concerns** — prevents background color from bleeding into subject's clothes
- **Weighted focus** — model pays more attention to isolated key-value pairs than buried adjectives
- **Reproducibility** — swap one field without regenerating everything
- **The "handle" concept** — change lighting without changing composition; they're separate keys

---

## Schema Variant A — Simple / Photographer Schema

> Source: [fofr.ai](https://www.fofr.ai/prompting-with-json), popular for portraits and editorial work

Best for: **portraits, editorial, fashion, street photography**

```json
{
  "label": "short internal name for this prompt",
  "tags": ["film-aesthetic", "retro", "street"],
  "subject": [
    "28yo woman",
    "short dark hair with curtain bangs",
    "worn denim jacket",
    "neutral expression"
  ],
  "madeOutOf": "cotton twill, worn leather patches, vintage enamel pin",
  "arrangement": "Subject sits centered, cross-legged on concrete steps",
  "lighting": "overcast diffused daylight, soft shadows, no direct sun",
  "camera": {
    "lens": "35mm",
    "aperture": "f/2.8"
  },
  "colorRestriction": "Muted earth tones, faded indigo denim, dusty concrete grays"
}
```

### Field Reference (Schema A)

| Field | Type | Purpose |
|-------|------|---------|
| `label` | string | Internal reference name — not rendered |
| `tags` | array | High-level aesthetic anchors (e.g., "film-aesthetic", "brutalist") |
| `subject` | array | Physical traits as a **list** — break into specific lines, not one long sentence |
| `madeOutOf` | string | Materials and textures — the most underused but impactful field |
| `arrangement` | string | Pose and spatial placement of the subject |
| `lighting` | string | Light source, direction, and quality |
| `camera.lens` | string | Focal length — drives perspective distortion and framing |
| `camera.aperture` | string | Depth of field control |
| `colorRestriction` | string | Limits the palette — prevents "rainbow vomit" |

---

## Schema Variant B — Full / Production Schema

> Source: [GitHub Gist by alexewerlof](https://gist.github.com/alexewerlof/1d13401a7647339469141dc2960e66a9), the most comprehensive community-maintained schema

Best for: **product shots, commercial work, complex scenes, reproducible generation**

```json
{
  "user_intent": "editorial portrait for fashion magazine",
  "meta": {
    "aspect_ratio": "4:5",
    "quality": "ultra_photorealistic",
    "guidance_scale": 7.5,
    "steps": 40,
    "seed": 42,
    "safety_filter": "block_some"
  },
  "subject": [
    {
      "type": "person",
      "description": "late 20s woman, sharp cheekbones, olive skin",
      "hair": {
        "style": "curtain_bangs",
        "color": "dark_brown"
      },
      "clothing": [
        {
          "item": "blazer",
          "color": "ivory",
          "fabric": "silk",
          "fit": "oversized"
        }
      ],
      "accessories": [
        {
          "item": "thin gold necklace",
          "material": "gold",
          "location": "neck"
        }
      ],
      "pose": "leaning against wall, arms crossed",
      "expression": "confident, direct gaze"
    }
  ],
  "scene": {
    "location": "brutalist architecture rooftop",
    "time": "golden_hour",
    "weather": "clear_skies",
    "lighting": {
      "type": "natural_sunlight",
      "direction": "rim_light"
    }
  },
  "technical": {
    "camera_model": "Hasselblad X2D",
    "lens": "85mm",
    "aperture": "f/1.4",
    "shutter_speed": "1/500",
    "iso": "400",
    "film_stock": "Kodak Portra 400"
  },
  "composition": {
    "framing": "medium_shot",
    "angle": "eye_level",
    "focus_point": "face"
  },
  "text_rendering": {
    "enabled": false
  },
  "style_modifiers": {},
  "advanced": {
    "negative_prompt": ["blurry", "plastic skin", "oversaturated", "noise"],
    "magic_prompt_enhancer": true,
    "hdr_mode": true
  }
}
```

---

## Schema Variant C — Minimal / Six-Category Schema

> Source: [godofprompt.ai](https://www.godofprompt.ai/blog/write-json-prompts-for-gemini-nano-banana)

Best for: **beginners, object/product shots, non-portrait scenes**

```json
{
  "style": {
    "primary": "photorealistic",
    "rendering_quality": "high-resolution",
    "lighting": "natural"
  },
  "technical": {
    "aperture": "f/1.8",
    "depth_of_field": "shallow",
    "exposure": "balanced"
  },
  "materials": {
    "primary": "oak wood",
    "secondary": "glass",
    "texture": "smooth"
  },
  "environment": {
    "location": "modern office",
    "time_of_day": "morning",
    "weather": "clear"
  },
  "composition": {
    "framing": "rule of thirds",
    "angle": "eye-level",
    "focus_subject": "coffee mug on desk"
  },
  "quality": {
    "resolution": "4K",
    "sharpness": "crisp",
    "post_processing": "cinematic grading"
  }
}
```

---

## Complete Field Reference — All Schemas Combined

### `meta` / Global Settings

| Field | Options | Notes |
|-------|---------|-------|
| `aspect_ratio` | `"16:9"`, `"9:16"`, `"1:1"`, `"4:3"`, `"4:5"`, `"21:9"` | 9:16 for vertical/Reels |
| `quality` | `"ultra_photorealistic"`, `"standard"`, `"raw"`, `"anime_v6"`, `"3d_render_octane"` | |
| `guidance_scale` | 1.0–20.0 (default: 7.5) | Higher = more literal to prompt |
| `steps` | 10–100 (default: 40) | More steps = more detail, slower |
| `seed` | any integer | Key for reproducibility — lock this to regenerate exact scene |
| `safety_filter` | `"block_none"`, `"block_few"`, `"block_some"`, `"block_most"` | |

### `subject` — Character/Object Array

| Field | Options / Notes |
|-------|----------------|
| `type` | `"person"`, `"animal"`, `"cyborg"`, `"monster"`, `"robot"`, `"vehicle"`, `"object"` |
| `description` | Visual traits as a string |
| `hair.style` | `"buzz_cut"`, `"pixie_cut"`, `"afro"`, `"curtain_bangs"`, `"braids"`, 60+ options |
| `hair.color` | Natural and fantasy colors |
| `clothing` | Array: `{item, color, fabric, pattern, fit, layer}` |
| `accessories` | Array: `{item, material, location}` |
| `pose` | Spatial placement string |
| `expression` | Emotional context string |
| `face.preserve_original` | boolean — for character consistency across generations |

### `scene` / `environment` — Setting

| Field | Options |
|-------|---------|
| `location` | `"tokyo street"`, `"mars colony"`, `"cyberpunk alley"`, `"brutalist rooftop"`, etc. |
| `time` | `"golden_hour"`, `"blue_hour"`, `"midnight"`, `"sunrise"`, `"midday"` |
| `weather` | `"clear_skies"`, `"stormy"`, `"snowing"`, `"foggy"`, `"overcast"` |
| `lighting.type` | `"natural_sunlight"`, `"neon_lights"`, `"god_rays"`, `"tungsten_lamp"`, `"hard_direct_flash"` |
| `lighting.direction` | `"front_lit"`, `"rim_light"`, `"silhouette"`, `"side_lit"`, `"overhead"` |

### `technical` — Virtual Camera

| Field | Options / Notes |
|-------|----------------|
| `camera_model` | `"Sony A7R IV"`, `"Hasselblad X2D"`, `"iPhone 15 Pro"`, `"Canon 5D Mark IV"` |
| `lens` | `"16mm"` (ultra-wide/dramatic), `"35mm"` (environmental), `"50mm"` (natural), `"85mm"` (portrait) |
| `aperture` | `"f/1.2"` (creamy bokeh) → `"f/16"` (everything sharp) |
| `shutter_speed` | `"1/8000"` (freeze motion) → `"long_exposure_bulb"` (light trails) |
| `iso` | `"100"` (clean) → `"12800"` (grainy/film look) |
| `film_stock` | `"Kodak Portra 400"`, `"CineStill 800T"`, `"Ilford HP5 Plus"`, `"Fuji Velvia 50"` |

### `composition`

| Field | Options |
|-------|---------|
| `framing` | `"close_up"`, `"medium_shot"`, `"full_body"`, `"wide_shot"`, `"extreme_close_up"` |
| `angle` | `"eye_level"`, `"dutch_angle"`, `"overhead"`, `"pov"`, `"low_angle"`, `"bird_eye"` |
| `focus_point` | `"face"`, `"hands"`, `"background"`, `"product"` |

### `text_rendering` — For Images with Text

| Field | Options / Notes |
|-------|----------------|
| `enabled` | boolean |
| `text_content` | string — max 5 words recommended |
| `placement` | `"neon_sign_on_wall"`, `"printed_on_tshirt"`, `"smart_phone_screen"`, `"billboard"` |
| `font_style` | `"bold_sans_serif"`, `"cyberpunk_digital"`, `"neon_tube"`, `"handwritten"` |

### `advanced`

| Field | Options / Notes |
|-------|----------------|
| `negative_prompt` | Array of strings — things to exclude: `["blurry", "plastic skin", "oversaturated"]` |
| `magic_prompt_enhancer` | boolean (default: true) — let the model enhance your prompt |
| `hdr_mode` | boolean (default: true) |

---

## Key Best Practices

### 1. Break Subject into a List, Not a Paragraph
```json
// BAD
"subject": "28 year old woman with dark curtain bangs wearing a denim jacket looking neutral"

// GOOD
"subject": [
  "28yo woman",
  "dark hair with curtain bangs",
  "worn denim jacket",
  "neutral expression"
]
```

### 2. `madeOutOf` / `materials` Is the Secret Weapon
Specifying material changes how light reflects off surfaces — "cotton camisole" vs "spandex" produces different results even at the same camera settings. This is the most underused field.

### 3. Always Define `colorRestriction`
Every source agrees this is the single biggest quality lever. Without it, the model defaults to high saturation across the full spectrum.
```json
"colorRestriction": "warm tungsten tones, dusty rose, aged cream — no cool blues or greens"
```

### 4. Seed + Steps = Reproducibility
Lock `seed` to regenerate the same composition with different lighting or clothing. Increase `steps` (40→60) only when you need more detail in complex scenes.

### 5. Treat Camera Fields as Real Photography Decisions
- `lens: "85mm"` = compressed perspective, background separation, ideal for portraits
- `lens: "16mm"` = dramatic distortion, wide environment, architectural
- `aperture: "f/1.4"` = subject sharp, background blurred
- `aperture: "f/11"` = everything sharp, landscape/product

### 6. `lighting.direction` Creates Drama
- `rim_light` = halo separation between subject and background
- `front_lit` = flat, commercial, passport photo energy
- `silhouette` = subject dark, background lit
- `side_lit` = strong shadows, editorial/dramatic

---

## The Translator Prompt Concept

> Source: Nate's Newsletter (Substack) — "No one wrote a pro-grade control system for Nano Banana"

The proven app pattern:
1. User inputs natural language: *"a woman at a coffee shop in the morning, warm vibes"*
2. AI translator converts to structured JSON using the schema above
3. User pastes JSON directly into Nano Banana 2
4. Non-technical users never write JSON — the conversion layer handles everything

This is the architecture for the app you're building. The system prompt is the key component.

---

## GitHub Resources

| Repository | What it contains |
|-----------|-----------------|
| [alexewerlof/nano-banana-json-schema](https://gist.github.com/alexewerlof/1d13401a7647339469141dc2960e66a9) | Full JSON schema with all fields — the most complete reference |
| [pauhu/gemini-image-prompting-handbook](https://github.com/pauhu/gemini-image-prompting-handbook) | Open-source JSON schema + `validate_prompt.py` validator tool |
| [ZeroLu/awesome-nanobanana-pro](https://github.com/ZeroLu/awesome-nanobanana-pro) | Curated prompt library with examples |
| [antifragile0/Awesome-Nano-Banana-Prompts](https://github.com/antifragile0/Awesome-Nano-Banana-Prompts) | 1000+ copy-ready JSON prompts: product, portrait, character, 3D |
| [YouMind-OpenLab/awesome-nano-banana-pro-prompts](https://github.com/YouMind-OpenLab/awesome-nano-banana-pro-prompts) | 10,000+ prompts, 16 languages, with preview images |
| [GitHub30/Reproducible-Photorealistic-Nano-Banana-Pro-JSON-Prompts](https://github.com/GitHub30/Reproducible-Photorealistic-Nano-Banana-Pro-JSON-Prompts) | Focused on reproducibility and photorealism techniques |
| [JimmyLv/awesome-nano-banana](https://github.com/JimmyLv/awesome-nano-banana) | Showcase of generated images with prompts |
| [Ravinder82/NanoBanana_Prompt_Generator](https://github.com/Ravinder82/NanoBanana_Prompt_Generator) | Prompt generator playground (similar app concept) |

---

## Web Sources

- [Atlabs.ai — Nano Banana Pro JSON Prompting Guide](https://www.atlabs.ai/blog/nano-banana-pro-json-prompting-guide-master-structured-ai-image-generation)
- [fofr.ai — Prompting Nano Banana Pro with JSON](https://www.fofr.ai/prompting-with-json)
- [godofprompt.ai — How to Write JSON Prompts for Gemini Nano Banana](https://www.godofprompt.ai/blog/write-json-prompts-for-gemini-nano-banana)
- [aiformarketings.com — Nano Banana JSON Prompt Format](https://aiformarketings.com/blog/nano-banana-json-guide/)
- [mindbees.com — JSON Prompts Gemini Nano Banana Guide](https://www.mindbees.com/blog/json-prompts-gemini-nano-banana-guide-2025/)
- [clicky.co.uk — Studio Quality Imagery Using Nano Banana Pro & JSON Prompts](https://www.clicky.co.uk/blog/studio-quality-imagery-using-nano-banana-pro-json-prompts-for-an-incredible-level-of-detail/)
- [Nate's Newsletter (Substack) — Pro-Grade Control Translator Prompt](https://natesnewsletter.substack.com/p/no-one-wrote-a-pro-grade-control)
- [eWeek — Best Nano Banana 2 Prompts 2026](https://www.eweek.com/news/best-nano-banana-2-prompts-gemini-3-1-flash-image/)
- [skywork.ai — Prompt Engineering Best Practices for Nano Banana Pro](https://skywork.ai/blog/ai-image/prompt-engineering-best-practices-nano-banana-pro-2025/)
- [higgsfield.ai — Nano Banana Pro Expert Use Cases](https://higgsfield.ai/blog/Nano-Banana-Pro-Expert-Use-Cases)
- [Chase Jarvis — Does JSON Prompting Actually Work?](https://chasejarvis.com/blog/does-json-prompting-actually-work-tested-with-nano-banana/)
- [metricsmule.com — Best Nano Banana Prompts](https://metricsmule.com/ai/best-nano-banana-prompts/)
- [glbgpt.com — Ultimate Guide of Nano Banana Pro Prompt](https://www.glbgpt.com/hub/the-ultimate-guide-of-nano-banana-pro-prompt/)

---

## Reddit Threads

| Thread | Subreddit | Notes |
|--------|-----------|-------|
| [Google and Gemini announce Nano Banana 2 is officially here](https://www.reddit.com/r/promptingmagic/comments/1rfg0md/google_and_gemini_announce_nano_banana_2_is/) | r/promptingmagic | Launch thread — Ultra removes watermarks, 4K, character consistency |
| [Nano Banana 2 shows significant regression compared to NB1](https://www.reddit.com/r/Bard/comments/1rhj0dc/nano_banana_2_shows_significant_regression/) | r/Bard | Quality regression reports, users asking how to switch back |

---

## App Architecture Notes

For your basic-prompt → JSON converter app:

**Recommended stack approach:**
- Use **Schema Variant B** (full schema) as your data model
- Build a Claude API system prompt that acts as the translator
- Expose a simple textarea input; output the formatted JSON
- Optional: let users toggle which fields to include (simple vs advanced mode)

**The system prompt pattern** (from Nate's Newsletter research):
```
You are a careful AI image prompt engineer for Nano Banana 2 (gemini-2.5-flash-image).
Convert natural language descriptions into valid JSON using the Nano Banana Pro schema.
Follow the schema exactly. Infer sensible values for unspecified fields.
Always include: subject, scene.lighting, technical.lens, technical.aperture, colorRestriction, advanced.negative_prompt.
Output only valid JSON — no explanation, no markdown fences.
```

**TypeScript type definition** for Schema B (for building your form/UI):
```typescript
interface NanaBananaPrompt {
  user_intent?: string;
  meta: {
    aspect_ratio: "16:9" | "9:16" | "1:1" | "4:3" | "4:5" | "21:9";
    quality: "ultra_photorealistic" | "standard" | "raw" | "anime_v6" | "3d_render_octane";
    guidance_scale?: number; // 1.0–20.0, default 7.5
    steps?: number;          // 10–100, default 40
    seed?: number;
    safety_filter?: "block_none" | "block_few" | "block_some" | "block_most";
  };
  subject: Array<{
    type: "person" | "animal" | "cyborg" | "robot" | "vehicle" | "object";
    description: string;
    hair?: { style: string; color: string };
    clothing?: Array<{ item: string; color?: string; fabric?: string; fit?: string }>;
    accessories?: Array<{ item: string; material?: string; location?: string }>;
    pose?: string;
    expression?: string;
  }>;
  scene: {
    location: string;
    time?: string;
    weather?: string;
    lighting: { type: string; direction?: string };
  };
  technical?: {
    camera_model?: string;
    lens?: string;
    aperture?: string;
    shutter_speed?: string;
    iso?: string;
    film_stock?: string;
  };
  composition?: {
    framing?: string;
    angle?: string;
    focus_point?: string;
  };
  text_rendering?: {
    enabled: boolean;
    text_content?: string;
    placement?: string;
    font_style?: string;
  };
  advanced?: {
    negative_prompt?: string[];
    magic_prompt_enhancer?: boolean;
    hdr_mode?: boolean;
  };
}
```
