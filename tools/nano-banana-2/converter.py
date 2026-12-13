#!/usr/bin/env python3
"""
Nano Banana 3 — JSON Prompt Converter
Converts natural language prompts to structured JSON without LLMs.
Usage: python converter.py "a woman at a coffee shop in the morning, warm vibes"
"""

import re
import json
import sys

# ── Lookup tables ──────────────────────────────────────────────────────────────

TIME_MAP = {
    "morning": "sunrise", "sunrise": "sunrise", "dawn": "sunrise",
    "golden hour": "golden_hour", "golden": "golden_hour", "sunset": "golden_hour",
    "dusk": "blue_hour", "twilight": "blue_hour", "evening": "blue_hour",
    "night": "midnight", "midnight": "midnight", "nighttime": "midnight",
    "midday": "midday", "noon": "midday", "afternoon": "midday",
}

WEATHER_MAP = {
    "rain": "stormy", "rainy": "stormy", "raining": "stormy", "storm": "stormy",
    "snow": "snowing", "snowy": "snowing", "snowing": "snowing",
    "fog": "foggy", "foggy": "foggy", "mist": "foggy", "misty": "foggy",
    "overcast": "overcast", "cloudy": "overcast",
    "clear": "clear_skies", "sunny": "clear_skies",
}

MOOD_LIGHTING_MAP = {
    "warm":      {"type": "tungsten_lamp",      "direction": "front_lit"},
    "cozy":      {"type": "tungsten_lamp",      "direction": "side_lit"},
    "intimate":  {"type": "tungsten_lamp",      "direction": "side_lit"},
    "dramatic":  {"type": "natural_sunlight",   "direction": "rim_light"},
    "epic":      {"type": "natural_sunlight",   "direction": "rim_light"},
    "moody":     {"type": "god_rays",           "direction": "side_lit"},
    "cinematic": {"type": "natural_sunlight",   "direction": "rim_light"},
    "ethereal":  {"type": "god_rays",           "direction": "overhead"},
    "magical":   {"type": "god_rays",           "direction": "overhead"},
    "dark":      {"type": "neon_lights",        "direction": "side_lit"},
    "gloomy":    {"type": "natural_sunlight",   "direction": "silhouette"},
    "bright":    {"type": "natural_sunlight",   "direction": "front_lit"},
    "airy":      {"type": "natural_sunlight",   "direction": "front_lit"},
    "neon":      {"type": "neon_lights",        "direction": "side_lit"},
    "cyberpunk": {"type": "neon_lights",        "direction": "rim_light"},
    "flash":     {"type": "hard_direct_flash",  "direction": "front_lit"},
}

COLOR_PALETTE_MAP = {
    "warm":      "warm amber tones, golden yellows, dusty oranges — no cool blues",
    "cozy":      "warm ambers, cream whites, dusty rose — no harsh or cool tones",
    "cool":      "cool blues, steel grays, icy whites — no warm yellows or reds",
    "moody":     "deep shadows, muted earth tones, desaturated — no bright colors",
    "dramatic":  "high-contrast darks and lights, rich shadows — limited palette",
    "vibrant":   "bold saturated colors — rich and punchy",
    "pastel":    "soft pastels, muted pinks, lavender, mint — no harsh tones",
    "dark":      "deep blacks, muted charcoals, low-key palette — minimal highlights",
    "neon":      "electric blues, hot pinks, acid greens on dark backgrounds",
    "cinematic": "teal and orange grade, slightly desaturated midtones",
    "vintage":   "faded warm tones, aged yellows, muted reds — film-like",
    "ethereal":  "soft whites, pale blues, shimmering highlights — dreamlike",
    "cyberpunk": "neon purples, electric blues, hot pinks against dark grays",
    "bright":    "clean whites, pure colors, high key — no dark shadows",
    "airy":      "soft whites, pale pastels, bright and open — no dark tones",
}

STYLE_TAG_MAP = {
    "film":         ["film-aesthetic", "analog"],
    "analog":       ["film-aesthetic", "analog"],
    "cinematic":    ["cinematic", "film-aesthetic"],
    "editorial":    ["editorial", "fashion"],
    "fashion":      ["fashion", "editorial"],
    "street":       ["street-photography", "documentary"],
    "documentary":  ["documentary", "photojournalism"],
    "portrait":     ["portrait", "intimate"],
    "commercial":   ["commercial", "product"],
    "product":      ["commercial", "product"],
    "architectural":["architecture", "brutalist"],
    "brutalist":    ["brutalist", "architecture"],
    "vintage":      ["vintage", "retro", "analog"],
    "retro":        ["retro", "vintage"],
    "cyberpunk":    ["cyberpunk", "sci-fi", "neon"],
    "fantasy":      ["fantasy", "magical"],
    "dreamy":       ["dreamy", "ethereal"],
    "ethereal":     ["ethereal", "dreamy"],
    "minimalist":   ["minimalist", "clean"],
    "luxury":       ["luxury", "high-end", "editorial"],
}

NEGATIVE_PROMPT_BASE = [
    "blurry", "plastic skin", "oversaturated", "noise", "watermark", "text artifacts"
]

GENDER_PATTERNS = [
    (r"\bwoman\b|\bgirl\b|\blady\b|\bfemale\b", "woman"),
    (r"\bman\b|\bguy\b|\bmale\b|\bdude\b",      "man"),
    (r"\bboy\b",                                 "young man"),
    (r"\bperson\b|\bindividual\b|\bfigure\b",    "person"),
    (r"\bchild\b|\bkid\b",                       "child"),
]

AGE_PATTERN = re.compile(r"(\d{1,2})[\s\-]?(?:year[s]?[- ]old|yo\b|y\.o\.)", re.I)
AGE_DESCRIPTORS = {
    "young":   "mid 20s", "teenage": "late teens", "elderly": "late 60s",
    "old":     "late 60s", "middle.aged": "mid 40s", "toddler": "3 years old",
    "baby":    "1 year old", "child": "8 years old", "kid": "8 years old",
}

HAIR_COLORS = [
    "blonde", "blond", "brunette", "brown", "black", "red", "auburn",
    "silver", "gray", "grey", "white", "platinum", "pink", "blue", "purple",
]
HAIR_STYLES = [
    "curly", "wavy", "straight", "braids", "bun", "ponytail", "short", "long",
    "pixie", "buzz cut", "afro", "curtain bangs", "bangs", "dreadlocks",
]
CLOTHING_ITEMS = [
    "leather jacket", "denim jacket", "trench coat", "bomber jacket",
    "blazer", "hoodie", "sweater", "shirt", "dress", "skirt", "jeans",
    "pants", "suit", "scarf", "crop top", "tank top", "blouse", "cardigan",
]
POSE_MAP = {
    "sitting": "seated, relaxed posture",
    "seated":  "seated, relaxed posture",
    "standing": "standing upright",
    "walking": "mid-stride, natural walk",
    "running": "dynamic running pose",
    "leaning": "leaning casually against surface",
    "lying":   "reclining, horizontal",
}

ANIMAL_SUBJECTS = [
    "dog", "cat", "horse", "bird", "wolf", "fox", "tiger", "lion", "bear", "rabbit",
    "dragonfly", "butterfly", "bee", "moth", "beetle", "spider", "ant", "ladybug",
    "grasshopper", "mantis", "firefly", "wasp", "fly", "mosquito", "cricket",
]
OBJECT_SUBJECTS = [
    "coffee", "mug", "cup", "bottle", "book", "phone", "laptop", "car",
    "motorcycle", "flower", "plant", "watch", "sneaker", "shoe", "bag", "camera",
]

LOCATION_PATTERNS = [
    (r"coffee shop|cafe|café|coffeehouse",  "coffee shop"),
    (r"beach|ocean|sea|shore|coastal",      "beach"),
    (r"forest|woods|woodland",              "forest"),
    (r"city street|urban street|alley",     "city street"),
    (r"rooftop",                            "brutalist rooftop"),
    (r"mountain|mountains|peak|alpine",     "mountain landscape"),
    (r"office|workspace|coworking",         "modern office"),
    (r"kitchen",                            "modern kitchen"),
    (r"bedroom|apartment",                  "modern apartment"),
    (r"studio",                             "photography studio"),
    (r"tokyo|shibuya|japan",                "tokyo street"),
    (r"paris|parisian|france",              "parisian street"),
    (r"new york|nyc|manhattan",             "new york city street"),
    (r"subway|metro|underground",           "subway station"),
    (r"library|bookstore",                  "library"),
    (r"warehouse|industrial",               "industrial warehouse"),
    (r"garden|park|botanical",              "botanical garden"),
    (r"desert|sand dunes",                  "desert landscape"),
    (r"cyberpunk|neon city",                "cyberpunk cityscape"),
    (r"space|cosmos|galaxy",                "outer space"),
]

LENS_MAP = {
    "portrait":   "85mm", "editorial":  "85mm", "fashion":    "85mm",
    "street":     "35mm", "documentary":"35mm",
    "landscape":  "16mm", "wide":       "16mm", "architectural":"16mm",
    "product":    "50mm", "commercial": "50mm",
}

MACRO_PATTERN = re.compile(r"\b(macro|ultra macro|micro|close-?up photography)\b", re.I)

FRAMING_MAP = {
    "close up": "close_up", "close-up": "close_up",
    "extreme close": "extreme_close_up", "headshot": "close_up",
    "full body": "full_body", "full-body": "full_body",
    "wide shot": "wide_shot", "wide": "wide_shot",
}

# ── Extractors ─────────────────────────────────────────────────────────────────

def _search(pattern, text):
    return re.search(r"\b" + re.escape(pattern) + r"\b", text, re.I)

def _find(patterns, text):
    for pattern, value in patterns:
        if re.search(pattern, text, re.I):
            return value
    return None

def extract_age(text):
    m = AGE_PATTERN.search(text)
    if m:
        return f"{m.group(1)} years old"
    for word, age in AGE_DESCRIPTORS.items():
        if re.search(word, text, re.I):
            return age
    return None

def extract_hair(text):
    hair = {}
    for color in HAIR_COLORS:
        if _search(color, text):
            hair["color"] = color
            break
    for style in HAIR_STYLES:
        if re.search(r"\b" + re.escape(style) + r"\b", text, re.I):
            hair["style"] = style
            break
    return hair or None

def extract_clothing(text):
    found = [{"item": item} for item in CLOTHING_ITEMS if _search(item, text)]
    return found or None

def detect_subject_type(text):
    # Check persons first — prevents "coffee" in "coffee shop" from winning
    for pattern, label in GENDER_PATTERNS:
        if re.search(pattern, text, re.I):
            return "person", label
    for animal in ANIMAL_SUBJECTS:
        if _search(animal, text):
            return "animal", animal
    for obj in OBJECT_SUBJECTS:
        if _search(obj, text):
            return "object", obj
    return "object", "subject"

def build_subject(text, subject_type, subject_label):
    subject = {"type": subject_type}
    if subject_type == "person":
        age = extract_age(text)
        desc = f"{age} {subject_label}" if age else subject_label
        subject["description"] = desc
        hair = extract_hair(text)
        if hair:
            subject["hair"] = hair
        clothing = extract_clothing(text)
        if clothing:
            subject["clothing"] = clothing
        for keyword, pose in POSE_MAP.items():
            if _search(keyword, text):
                subject["pose"] = pose
                break
    else:
        subject["description"] = subject_label
    return subject

# ── Converter ──────────────────────────────────────────────────────────────────

def convert_prompt(text):
    subject_type, subject_label = detect_subject_type(text)
    subject = build_subject(text, subject_type, subject_label)

    location = _find(LOCATION_PATTERNS, text)
    time     = _find([(k, v) for k, v in TIME_MAP.items()], text)
    weather  = _find([(k, v) for k, v in WEATHER_MAP.items()], text)

    mood = None
    lighting = {"type": "natural_sunlight", "direction": "front_lit"}
    for m, l in MOOD_LIGHTING_MAP.items():
        if _search(m, text):
            mood, lighting = m, l
            break

    color_palette = next(
        (v for k, v in COLOR_PALETTE_MAP.items() if _search(k, text)),
        "neutral tones, slightly muted — avoid oversaturation"
    )

    tags = []
    for keyword, tag_list in STYLE_TAG_MAP.items():
        if _search(keyword, text):
            tags.extend(tag_list)
    tags = list(dict.fromkeys(tags))[:4]  # deduplicate, keep first 4

    is_macro = bool(MACRO_PATTERN.search(text))
    lens = next(
        (v for k, v in LENS_MAP.items() if _search(k, text)),
        "180mm macro" if (is_macro and subject_type == "animal") else "100mm macro" if is_macro else ("85mm" if subject_type == "person" else "50mm")
    )
    framing = next(
        (v for k, v in FRAMING_MAP.items() if re.search(re.escape(k), text, re.I)),
        "extreme_close_up" if is_macro else "medium_shot"
    )
    # Nano Banana 3: resolution (default 2K; 4K/8K when requested).
    lower = text.lower()
    if "8k" in lower:
        resolution = "8K"
    elif "4k" in lower:
        resolution = "4K"
    else:
        resolution = "2K"
    aspect_ratio = (
        "9:16" if re.search(r"vertical|reel|story|tiktok|shorts", text, re.I) else
        "16:9" if re.search(r"wide|cinematic|landscape|panoramic", text, re.I) else
        "1:1"  if re.search(r"square|instagram", text, re.I) else
        "4:5"
    )

    result = {
        "user_intent": text.strip(),
        "meta": {
            "aspect_ratio": aspect_ratio,
            "resolution": resolution,
            "quality": "ultra_photorealistic",
            "seed": 42,
        },
        "subject": [subject],
        "scene": {
            "location": location or "neutral background",
            "lighting": lighting,
        },
        "technical": {
            "lens": lens,
            "aperture": "f/8" if is_macro else ("f/1.8" if subject_type == "person" else "f/5.6"),
        },
        "composition": {
            "framing": framing,
            "angle": "eye_level",
            "focus_point": "face" if subject_type == "person" else "product",
        },
        "colorRestriction": color_palette,
        "advanced": {
            "negative_prompt": NEGATIVE_PROMPT_BASE,
        },
    }

    # Nano Banana 3: transparent background (PNG with alpha).
    if "transparent" in lower or "прозрачн" in lower:
        result["scene"]["background"] = "transparent"
    if time:
        result["scene"]["time"] = time
    if weather:
        result["scene"]["weather"] = weather
    if tags:
        result["tags"] = tags

    return result

# ── CLI ────────────────────────────────────────────────────────────────────────

def main():
    if len(sys.argv) > 1:
        prompt = " ".join(sys.argv[1:])
    else:
        print("Nano Banana 3 — JSON Prompt Converter")
        print("Enter your prompt:")
        prompt = input("> ").strip()

    result = convert_prompt(prompt)
    print(json.dumps(result, indent=2))

if __name__ == "__main__":
    main()
