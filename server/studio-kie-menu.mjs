// Kie's menu for the Studio, built from Kie's own description of its models.
//
// server/kie-models.json is read from docs.kie.ai by scripts/kie-models.py: for every picture, video and sound
// model, the name its order is placed under and every field it takes (its kind, its choices, its start, whether
// Kie requires it). Nothing about a model is typed in by hand here, but for the few things marked "said here".
// This file turns that description into lines on the menu, and a line into an order:
// - what a field is for is told from its name and its choices: the words (what a picture shows, what a voice
//   says), the shape, the length. The rest is the model's own settings.
// - a field that takes the address of a picture, a video or a sound file is a place in the box: a first frame,
//   a last frame, reference pictures, a video, a sound file. Where each thing you add goes is decided in
//   web/studio-fit.js, which the page uses too.
// - Kie lists "from words" and "from a picture" as two models. Where it has both, they are one line here: the
//   line orders the one that fits what is in the box.
// - a model that needs something the box cannot give (a mask, an earlier job) is left out, and the reason is
//   kept.
//
// - how long the words may be is the model's own limit, where Kie states one (Seedance 2.5: 20,480 characters;
//   Kling 2.6: 2,500). The Studio has no limit of its own, and never cuts words.
//
// What this cannot know: rules Kie only writes in sentences ("do not use A together with B"). An order Kie
// refuses comes back with Kie's own words, and those are shown. Kie's sentence about a place goes to the page
// with it, so such a rule can be read where the thing is added.
import { KINDS, fitOf, problemOf, placeName } from "../web/studio-fit.js";

const capital = (text) => (text ? text[0].toUpperCase() + text.slice(1) : "");

// ---------------------------------------------------------------- shapes
// A shape is written as width:height here, or "auto" where the model decides. Some models name their sizes.
const SIZE_NAMES = { square: "1:1", square_hd: "1:1", portrait_4_3: "3:4", portrait_3_2: "2:3", portrait_16_9: "9:16", landscape_4_3: "4:3", landscape_3_2: "3:2", landscape_16_9: "16:9", landscape_21_9: "21:9" };
const AUTO = new Set(["auto", "adaptive"]);
const SHAPE_FIELDS = ["aspect_ratio", "ratio", "image_size", "size"]; // the one Kie asks for now comes before the one it replaced
// The field for the words: what to make, or (for a voice) what it says.
const WORDS_FIELDS = ["prompt", "text"];
const wordsOf = (fields) => WORDS_FIELDS.find((name) => fields[name]?.type === "string" && !fields[name].choices) || "";

/** A choice of a model as a shape, or "" when it is none. */
const asShape = (value) => {
  const text = String(value);
  return /^\d+:\d+$/.test(text) ? text : AUTO.has(text.toLowerCase()) ? "auto" : SIZE_NAMES[text] || "";
};
const FIRST_SHAPE = { picture: "1:1", video: "9:16" }; // where a model has it: a picture starts square, a video tall

function shapeOf(fields, kind) {
  const name = SHAPE_FIELDS.find((one) => Array.isArray(fields[one]?.choices) && fields[one].choices.length > 0 && fields[one].choices.every(asShape));
  if (!name) return null;
  const about = fields[name];
  const own = {}; // a shape -> the model's own word for it
  for (const choice of about.choices) {
    const shape = asShape(choice);
    // Of two sizes with one shape ("square", "square_hd") the sharper one is used.
    if (!(shape in own) || /_hd$/.test(String(choice))) own[shape] = choice;
  }
  const list = [...Object.keys(own).filter((shape) => shape !== "auto"), ...("auto" in own ? ["auto"] : [])];
  const documented = asShape(about.start ?? "");
  const start = list.includes(FIRST_SHAPE[kind]) ? FIRST_SHAPE[kind] : documented && documented !== "auto" && list.includes(documented) ? documented : list[0];
  return { field: name, own, list, start, required: about.required === true };
}

// ---------------------------------------------------------------- lengths
/** A range of seconds, in steps that fit a short menu: every second while it is short, then every fifth. */
function steps(from, to) {
  const all = [];
  for (let n = from; n <= to; n++) all.push(n);
  if (all.length <= 12) return all;
  return all.filter((n) => n <= 10 || n % 5 === 0 || n === to);
}

/** The range a field's sentence gives, where Kie says it only in words. */
function rangeIn(sentence) {
  const found =
    /minimum:\s*(\d+)\D+maximum:\s*(\d+)/i.exec(sentence) || /\[\s*(\d+)\s*,\s*(\d+)\s*\]/.exec(sentence) || /(\d+)\s*s?\s*[-–~]\s*(\d+)\s*(?:s\b|seconds?)/i.exec(sentence) || /\((\d+)\s*[-–]\s*(\d+)\)/.exec(sentence);
  const [from, to] = found ? [Number(found[1]), Number(found[2])] : [0, 0];
  return from >= 1 && to > from && to <= 120 ? [from, to] : null;
}

function lengthOf(fields) {
  const about = fields.duration;
  if (!about) return null;
  const own = new Map(); // seconds -> the model's own value for them, where it lists its lengths
  let list = [];
  if (Array.isArray(about.choices)) {
    for (const choice of about.choices) if (Number.isFinite(Number(choice)) && Number(choice) > 0) own.set(Number(choice), choice);
    list = [...own.keys()].sort((a, b) => a - b);
  } else {
    const range = typeof about.min === "number" && typeof about.max === "number" ? [Math.max(1, Math.ceil(about.min)), Math.floor(about.max)] : rangeIn(about.about || "");
    if (range) list = steps(range[0], range[1]);
  }
  if (!list.length) return null;
  const start = [Number(about.start), Number(about.example), 5].find((n) => list.includes(n)) ?? list[0];
  return { field: "duration", own, list, start, text: about.type === "string" };
}

// ---------------------------------------------------------------- the places for what you add
// A model takes the address of a picture, a video or a sound file in fields of its own: "image_url",
// "image_urls", "first_frame_url", "reference_image_urls", "video_url", "audio_url"... Each such field is a
// place in the box. Not "image_size" or "num_images", which only have the word in their name.
const NOT_A_PICTURE = /mask|video|audio|voice|clip|file|link|style_image|subject_image|loop|^(num|max)_/;
/** A field that takes an address (of a picture, a video, a sound file), or a list of them. */
const isAddress = (about) => (about.type === "string" || about.type === "list of string") && !about.choices;
const isPicture = (name, about) => (/(image|frame)s?(_urls?|_input)?$/.test(name) || name === "input_urls") && !NOT_A_PICTURE.test(name) && isAddress(about);
/**
 * "video" or "sound" for a field that takes the address of one, else "". Its name ends in "_url" or "_urls", or
 * it is named after the thing ("reference_video", "reference_voice", "video_list") and Kie's sentence speaks of
 * a URL. A list of ids ("audio_ids") is no address.
 */
function mediaOf(name, about, kind) {
  if (!isAddress(about)) return "";
  if (kind === "sound" && /^upload_urls?(_list)?$/.test(name)) return "sound"; // a sound model works on a sound file
  const named = /(video|clip|audio|voice)s?_urls?$/.test(name) || (/(video|clip|audio|voice)s?(_list)?$/.test(name) && /\burls?\b/i.test(about.about || ""));
  return !named ? "" : /video|clip/.test(name) ? "video" : "sound";
}
const LATER_FRAME = /last|tail|end_/; // where a video should end up
// The order of a model's places for pictures of one kind: where a picture usually goes comes first.
const PICTURE_ORDER = { video: ["first_frame_url", "first_frame_image_url", "first_frame", "image_url", "image_urls", "input_urls", "image", "image_input"], picture: ["image_urls", "image_url", "input_urls", "image_input", "image"] };
const ROLE_ORDER = ["start", "end", "middle", "reference"];

/** How many things a list takes, where Kie says it only in words. 0: not said. */
function countIn(sentence) {
  const text = String(sentence || "");
  if (/only (one|1)\b/i.test(text)) return 1;
  // "Max 7 images", "up to 8 images". Kie's sentence is sometimes cut right after the number.
  const said = /\bmax(?:imum)?(?: of)?\s*(\d+)\s*(?:images?|items?|videos?|files?|audios?|$)/i.exec(text) || /\bup to (\d+)\s*(?:images?|items?|videos?|files?|audios?|$)/i.exec(text);
  if (said) return Number(said[1]);
  // "if length is 2, index 0 is the first frame and index 1 is the last": the longest list it speaks of.
  const lengths = [...text.matchAll(/\blength is (\d+)/gi)].map((found) => Number(found[1]));
  return lengths.length ? Math.max(...lengths) : 0;
}

/** The biggest file a place takes, in MB, where Kie's sentence says it. 0: not said. */
function sizeIn(sentence) {
  const text = String(sentence || "");
  const said = /max(?:imum)?\s*(?:file\s*)?size:?\s*([\d.]+)\s*MB/i.exec(text) || /not exceed(?:ing)?\s*([\d.]+)\s*MB/i.exec(text) || /no larger than\s*([\d.]+)\s*MB/i.exec(text) || /limited to\s*([\d.]+)\s*M\b/i.exec(text);
  return said ? Number(said[1]) : 0;
}

/**
 * The places of a model, in the order the box shows them: pictures (where it starts, where it ends, frames in
 * between, references), then videos, then sound. Within one kind, what Kie requires comes first.
 */
function placesOf(fields, kind) {
  const names = Object.keys(fields);
  // A model with a first frame of its own keeps its other pictures as references.
  const hasFirst = names.some((name) => /first_frame/.test(name) && isPicture(name, fields[name]));
  const places = [];
  for (const name of names) {
    const about = fields[name];
    const what = isPicture(name, about) ? "picture" : mediaOf(name, about, kind);
    if (!what) continue;
    const list = about.type === "list of string";
    const first = /first_frame/.test(name);
    const role = /reference/.test(name) ? "reference" : what !== "picture" ? "start" : /keyframe/.test(name) ? "middle" : LATER_FRAME.test(name) ? "end" : hasFirst && !first ? "reference" : "start";
    places.push({
      field: name,
      kind: what,
      role,
      list,
      most: list ? Math.max(1, about.most ?? (countIn(about.about) || 1)) : 1,
      required: about.required === true,
      forced: false, // needed here although Kie does not require it: see menuFrom
      first,
      about: String(about.about || "").replace(/^required\.\s*/i, "").replace(/\s+/g, " ").trim().slice(0, 300),
      maxMB: sizeIn(about.about),
    });
  }
  const rank = (place) => {
    const usual = place.kind === "picture" ? (PICTURE_ORDER[kind] || PICTURE_ORDER.picture).indexOf(place.field) : 0;
    return KINDS.indexOf(place.kind) * 100_000 + ROLE_ORDER.indexOf(place.role) * 10_000 + (place.required ? 0 : 1000) + (usual >= 0 ? usual : 100);
  };
  return places.sort((a, b) => rank(a) - rank(b));
}

// ---------------------------------------------------------------- settings
// The settings that are shown, by Kie's name for them, with the name they get here. A setting Kie requires is
// shown also when it is not on this list. Everything else (seeds, extra prompts, switches that need more than a
// switch) is left at the model's own default.
const SETTING_NAMES = {
  resolution: "Resolution",
  image_resolution: "Resolution",
  output_resolution: "Resolution",
  size: "Size",
  quality: "Quality",
  mode: "Mode",
  rendering_speed: "Speed",
  style: "Style",
  output_format: "File type",
  background: "Background",
  fps: "Frames per second",
  upscale_factor: "Enlarge",
  dynamic_range: "Dynamic range",
  acceleration: "Acceleration",
  complexity: "Complexity",
  length: "Length",
  skill: "Made for",
  num_images: "How many",
  voice: "Voice",
  model: "Version",
  instrumental: "Instrumental",
  sound_loop: "Loop",
  sound_key: "Key",
  sound: "Sound",
  audio: "Sound",
  generate_audio: "Sound",
  enable_audio: "Sound",
  generate_audio_switch: "Sound",
  enable_pro: "Pro mode",
  camera_fixed: "Camera stays still",
  watermark: "Watermark",
};
const CHOICE_NAMES = { png: "PNG", jpg: "JPEG", jpeg: "JPEG", webp: "WebP", gif: "GIF", svg: "SVG", mp4: "MP4", mov: "MOV", std: "Standard", xhigh: "Extra high", sdr: "SDR", hdr: "HDR", true: "On", false: "Off" };
const nameOfChoice = (value) => {
  const text = String(value);
  if (CHOICE_NAMES[text.toLowerCase()]) return CHOICE_NAMES[text.toLowerCase()];
  if (/^\d+k$/i.test(text)) return text.toUpperCase();
  // A version with a word after it: "V6_MINI" is "V6 Mini".
  if (/^[A-Z]\d+(_[A-Z0-9]+)+$/.test(text)) return text.split("_").map((part, at) => (at ? capital(part.toLowerCase()) : part)).join(" ");
  return /^[a-z_]+$/.test(text) || (/^[A-Z_]+$/.test(text) && text.length > 3) ? capital(text.toLowerCase().replace(/_/g, " ")) : text;
};
/** The name a setting gets here, from the name a service has for it: one wording for every source. */
export const settingName = (id) => SETTING_NAMES[id] || capital(String(id).replace(/_/g, " "));
export const choiceName = nameOfChoice;
const sentence = (about) => String(about || "").replace(/^required\.\s*/i, "").slice(0, 160);
/** How many lines high a video is, when a choice says so ("720p", "1080P"). */
const linesOf = (value) => (/^(\d{3,4})p$/i.exec(String(value)) ? Number(/^(\d{3,4})/.exec(String(value))[1]) : 0);

// For these, Kie's example shows what can be done, not where to start: music starts the simple way, with vocals.
const EXAMPLE_IS_NO_START = /^(custom_?mode|instrumental)$/i;
const exampleOf = (name, about) => (EXAMPLE_IS_NO_START.test(name) ? undefined : about.example);

/** The choices Kie's own sentence says to use ("Use V6, V6_MINI or V6_WILD."), where it names some of them. Else all. */
function usableOf(about) {
  const said = /\bUse ([A-Za-z0-9_.]+(?:(?:, or |, and |, | or | and )[A-Za-z0-9_.]+)*)\.(?:\s|$)/.exec(String(about.about || ""));
  const named = said ? said[1].split(/, or |, and |, | or | and /) : [];
  const usable = about.choices.filter((value) => named.includes(String(value)));
  return usable.length && usable.length === named.length ? usable : about.choices;
}

/** Where a choice can be listened to first, from Kie's sentence: its address with "{id}" where the choice goes. */
function listenOf(about) {
  const said = /(https:\/\/[^\s<>]+\/)<[a-z_]+>(\.(?:mp3|wav|m4a|ogg))/i.exec(String(about.about || ""));
  return said ? `${said[1]}{id}${said[2]}` : "";
}

function settingOf(name, about, kind) {
  const required = about.required === true;
  if (about.type === "boolean") {
    const on = about.start ?? exampleOf(name, about) ?? false;
    return {
      id: name,
      name: SETTING_NAMES[name],
      about: sentence(about.about),
      switch: true,
      start: String(on === true),
      always: required || about.start !== undefined, // sent also when you did not touch it
      choices: [
        { id: "true", name: "On", value: true },
        { id: "false", name: "Off", value: false },
      ],
    };
  }
  // Kie's own name for a choice where it gives one (a voice is listed by an id, and named in the field's sentence).
  const choices = usableOf(about).map((value) => ({ id: String(value), name: about.names?.[String(value)] || nameOfChoice(value), value }));
  const has = (value) => value !== undefined && choices.some((choice) => choice.id === String(value));
  // Where it starts: where Kie documents it. Else, for a setting Kie requires, at Kie's example. Else at the
  // model's own word for "you decide", where it has one.
  const ownAuto = choices.find((choice) => /^auto$/i.test(choice.id));
  let start = has(about.start) ? String(about.start) : required ? (has(about.example) ? String(about.example) : choices[0].id) : ownAuto ? ownAuto.id : "";
  // A video is not started below 720p where the model can do better: Kie's own start is often its cheapest.
  if (kind === "video" && start && linesOf(start) > 0 && linesOf(start) < 720) {
    const better = choices.filter((choice) => linesOf(choice.id) >= 720).sort((a, b) => linesOf(a.id) - linesOf(b.id))[0];
    if (better) start = better.id;
  }
  return {
    id: name,
    name: settingName(name),
    about: sentence(about.about),
    said: String(about.about || ""), // Kie's whole sentence: it says what a choice means ("std mode: (1280×720)"), which a price hangs on
    switch: false,
    start,
    always: start !== "",
    // Where there is no start to name, "Auto" leaves it to the model: nothing is sent then.
    choices: start === "" ? [{ id: "", name: "Auto", value: undefined }, ...choices] : choices,
    long: choices.length > 12, // too many for a row of chips: the page shows a list to look through
    listen: listenOf(about),
  };
}

// ---------------------------------------------------------------- one model, as it is ordered
const WHY = { mask: "needs a mask", job: "needs an earlier job", more: "needs more than the box can give", data: "gives words or data, not something to see or hear" };
// What Kie's description does not say, said here: a model that works on a video (or on a sound file), though
// Kie requires none.
const NEEDS = { "kling-3.0-omni/transformation": "video_urls", "ai-music-api/upload-and-cover-audio": "upload_url" };
const WORDS_FIRST = /^text-to-(image|video)$/;
// The part of a model's name that says how it is ordered: from words, or from a picture.
const HOW = /(^|[-/])(text-to-image|image-to-image|text-to-video|image-to-video|image-edit|edit-image|edit)(?=$|[-/])/;
/** How a model's name says it is ordered: "words", "picture", or "" where the name does not say. */
export const wayIn = (model) => {
  const how = HOW.exec(model)?.[2] || "";
  return !how ? "" : WORDS_FIRST.test(how) ? "words" : "picture";
};
/** A model's name without the way it is ordered: the model for words and the model for a picture share it. */
export const baseOf = (model) => model.replace(HOW, "$1").replace(/[-/]+$/, "");

// "Only valid when custom_mode is true", "Only effective when custom_mode=false", "Only available when Custom
// Mode (custom_mode: true) is enabled": a field that belongs to one way of ordering.
const TIED = /only (?:valid|effective|available) when (?:[A-Za-z ]*\()?([A-Za-z_]+)\s*(?:is|=|:)\s*(true|false)/i;

/** How one of Kie's models is ordered, or why it cannot be ordered from the box. */
function specOf(described) {
  const { model, kind } = described;
  // A yes or no that Kie requires and that is not one of the settings is the same for every order: music is
  // ordered the simple way. A field Kie ties to the other way ("Only valid when custom_mode is true") is left
  // alone: it is not offered, and not sent.
  const flags = Object.fromEntries(Object.entries(described.fields).filter(([name, about]) => about.required === true && about.type === "boolean" && !(name in SETTING_NAMES)).map(([name, about]) => [name, about.start ?? exampleOf(name, about) ?? false]));
  const otherWay = (about) => {
    const said = TIED.exec(String(about.about || ""));
    return Boolean(said) && said[1] in flags && String(flags[said[1]]) !== said[2].toLowerCase();
  };
  const fields = Object.fromEntries(Object.entries(described.fields).filter(([, about]) => !otherWay(about)));
  const requiredNames = Object.keys(fields).filter((name) => fields[name].required);
  // Something Kie requires the address of: a switch named "audio" is no sound file.
  const needs = (what) => requiredNames.some((name) => what.test(name) && isAddress(fields[name]));
  if (/identification|detection|lyrics|transcribe/.test(model)) return { why: WHY.data };
  if (needs(/mask/)) return { why: WHY.mask };
  if (needs(/(task|audio)_id$/)) return { why: WHY.job };

  const places = placesOf(fields, kind);
  for (const place of places) if (place.field === NEEDS[model]) place.forced = true;
  const shape = shapeOf(fields, kind);
  const length = lengthOf(fields);
  const wordsField = wordsOf(fields);
  const used = new Set([wordsField, shape?.field, length?.field, ...places.map((place) => place.field)].filter(Boolean));
  const settings = [];
  const fixed = {}; // what Kie requires and nobody needs to pick
  for (const [name, about] of Object.entries(fields)) {
    if (used.has(name)) continue;
    const required = about.required === true;
    const choices = Array.isArray(about.choices) && about.choices.length > 0;
    const shown = name in SETTING_NAMES || (required && choices);
    if (shown && (about.type === "boolean" || choices)) {
      const setting = settingOf(name, about, kind);
      // One choice is no choice: it goes with the order when Kie requires it or documents it.
      if (!setting.switch && about.choices.length === 1) {
        if (setting.always) fixed[name] = about.choices[0];
      } else settings.push(setting);
    } else if (required) {
      // A text Kie requires (a title, a style) is yours to write, and the box has one place for words: Kie's
      // example is not sent in its place.
      if (about.type === "string" && !choices && about.start === undefined) return { why: WHY.more };
      const value = about.start ?? exampleOf(name, about) ?? (about.type === "boolean" ? false : choices ? about.choices[0] : undefined);
      if (value === undefined || about.type.startsWith("list") || about.type === "object") return { why: WHY.more };
      fixed[name] = value;
    }
  }
  // Kie's list of required fields sometimes forgets the words that its own sentence calls required.
  const prompt = wordsField ? (fields[wordsField].required || /^required/i.test(fields[wordsField].about || "") ? "required" : "optional") : "";
  if (!prompt && !places.length) return { why: WHY.more };
  // A video that starts from a picture takes its shape from the picture, where Kie does not insist on a shape.
  const decides = kind === "video" && Boolean(shape) && places.some((place) => place.kind === "picture" && place.role === "start") && ("auto" in shape.own || !shape.required);
  // How long the words may be, in characters, where Kie states it for this model. 0: not stated.
  const wordsMost = wordsField ? Number(fields[wordsField].longest) || 0 : 0;
  return { spec: { model, prompt, wordsField, wordsMost, places, shape, length, settings, fixed, decides } };
}

// ---------------------------------------------------------------- names
// A name as Kie writes it, without the kind of order. The few that still read badly are said by hand below.
const NAMES = {
  "google/imagen4": "Imagen 4",
  "google/imagen4-fast": "Imagen 4 Fast",
  "google/imagen4-ultra": "Imagen 4 Ultra",
  "flux-2/flex-text-to-image": "Flux-2 Flex",
  "bytedance/seedance-2": "Seedance 2.0",
  "happyhorse/text-to-video": "HappyHorse",
  "happyhorse/reference-to-video": "HappyHorse Reference to Video",
  "happyhorse-1-1/text-to-video": "HappyHorse 1.1",
  "happyhorse-1-1/reference-to-video": "HappyHorse 1.1 Reference to Video",
  "wan/2-6-flash-image-to-video": "Wan 2.6 Flash",
  "wan/2-6-flash-video-to-video": "Wan 2.6 Flash Video to Video",
  "kling-2.6/motion-control": "Kling 2.6 Motion Control",
  "kling-3.0/motion-control": "Kling 3.0 Motion Control",
  "happyhorse/video-edit": "HappyHorse Video Edit",
  "volcengine/video-to-video-lip-sync": "Volcengine Lip Sync",
  "pixverse-v6/transition": "PixVerse V6 Transition",
  "infinitalk/from-audio": "Infinitalk",
  "ltx/2-5-fast-audio-to-video": "LTX 2.5 Fast Audio to Video",
  // Sound: Kie titles these pages by what they do ("Generate Music"), or by the bare name of the order.
  "elevenlabs/text-to-speech-multilingual-v2": "ElevenLabs Multilingual v2",
  "elevenlabs/text-to-speech-turbo-2-5": "ElevenLabs Turbo 2.5",
  "elevenlabs/audio-isolation": "ElevenLabs Voice Isolation",
  "ai-music-api/generate": "Suno Music",
  "ai-music-api/sounds": "Suno Sound Effects",
  "ai-music-api/speech": "Suno Speech",
  "ai-music-api/upload-and-cover-audio": "Suno Cover",
  "ai-music-api/upload-and-extend-audio": "Suno Extend a Sound File",
};
function nameOf(described) {
  if (NAMES[described.model]) return NAMES[described.model];
  return described.title
    .replace(/^Google - /, "")
    .replace(/^Bytedance (?=Seedance)/, "")
    .replace(/\s+-\s+/g, " ")
    .replace(/\b(text|image)[ -]to[ -](image|video)\b/gi, " ")
    .replace(/([a-z])(\d)/g, "$1 $2")
    .replace(/\s+/g, " ")
    .replace(/[-\s]+$/, "")
    .trim();
}

// ---------------------------------------------------------------- the menu
/**
 * The lines of the menu, and what was left out. `first`: lines to put in front, by id.
 * A line: { id, kind, name, family, from: "words" | "picture" | "both", words, picture }, where `words` says
 * how it is ordered from words alone and `picture` how it is ordered with things added: a picture, and for
 * some models a video or a sound file (null when it is not made that way).
 */
export function menuFrom(raw, { first = [] } = {}) {
  const left = [];
  const able = [];
  for (const described of raw.models || []) {
    const { spec, why } = specOf(described);
    if (!spec) {
      left.push({ model: described.model, title: described.title, why });
      continue;
    }
    const how = HOW.exec(described.model)?.[2] || "";
    // From its name where the name says it, else from what it takes. A model that is made of frames starts
    // from a picture, also where Kie does not require the first one.
    const material = spec.places.length > 0;
    const needy = spec.places.some((place) => place.required || place.forced);
    const framed = /keyframe/.test(described.model) && material;
    const way = how ? (WORDS_FIRST.test(how) && spec.prompt ? "words" : material ? "picture" : "words") : !material ? "words" : needy || !spec.prompt || framed ? "picture" : "both";
    able.push({ described, spec, how, way, group: `${described.kind}|${described.family}|${baseOf(described.model)}` });
  }

  // "From words" and "from a picture" of one model become one line: first the one that says "image to …", else the one that edits.
  const partnerOf = new Map();
  const taken = new Set();
  for (const one of able) {
    if (one.way !== "words") continue;
    const others = able.filter((other) => other.way === "picture" && other.group === one.group && !taken.has(other));
    const partner = others.find((other) => /^image-to-/.test(other.how)) || others.find((other) => other.how);
    if (!partner) continue;
    partnerOf.set(one, partner);
    taken.add(partner);
  }

  const entries = [];
  for (const one of able) {
    if (taken.has(one)) continue;
    const partner = partnerOf.get(one);
    const { described, spec } = one;
    const alone = one.way === "picture" ? null : spec; // how it is made from words alone
    // With things added: its partner, else itself where it has a place for something.
    const withThings = partner ? partner.spec : one.way !== "words" || spec.places.length ? spec : null;
    // A model that is not made from words alone needs something to start from, also where Kie requires nothing:
    // the picture it starts from, else its first place.
    if (!alone && !withThings.places.some((place) => place.required || place.forced)) {
      const first = withThings.places.find((place) => place.kind === "picture" && place.role === "start") || withThings.places[0];
      if (first) first.forced = true;
    }
    entries.push({ id: described.model, kind: described.kind, name: nameOf(described), family: described.family, from: !alone ? "picture" : withThings ? "both" : "words", words: alone, picture: withThings });
  }
  const front = first.map((id) => entries.find((entry) => entry.id === id)).filter(Boolean);
  return { entries: [...front, ...entries.filter((entry) => !front.includes(entry))], left };
}

/** One way a line is made, as the page is told: whether it needs words, its shapes, lengths, settings and places. */
const modeFrom = (spec, alone) =>
  spec && {
    words: alone ? "required" : spec.prompt, // without anything added there is nothing but the words
    says: spec.wordsField === "text", // the words are spoken, not a description of what to make
    wordsMost: spec.wordsMost || 0, // the most characters the words may have (0: the model states no limit)
    shapes: spec.shape ? spec.shape.list : [],
    shape: spec.shape ? spec.shape.start : "",
    decides: spec.decides, // a picture in the place the video starts from decides the shape
    seconds: spec.length ? spec.length.list : [],
    second: spec.length ? spec.length.start : 0,
    settings: spec.settings.map(({ id, name, about, switch: isSwitch, start, choices, long, listen }) => ({ id, name, about, switch: isSwitch, start, choices: choices.map((choice) => ({ id: choice.id, name: choice.name })), ...(long ? { long: true } : {}), ...(listen ? { listen } : {}) })),
    places: spec.places.map((place) => ({ id: place.field, kind: place.kind, role: place.role, name: placeName(place), most: place.most, need: place.required || place.forced, about: place.about, maxMB: place.maxMB })),
  };

/** What a line takes in each way it is made: from words alone, and with things added. null: not made that way. */
export const modesOf = (entry) => ({ words: modeFrom(entry.words, true), picture: modeFrom(entry.picture, false) });

/** What a line takes when it is made from words alone (or with things added), or null when it is not made that way. */
export const modeOf = (entry, withThings) => modesOf(entry)[withThings ? "picture" : "words"];

/**
 * The order for a line, as Kie takes it. `given`: what was added, each { kind, place, address }: the place it
 * was put in (or "": it finds its own, see web/studio-fit.js) and the address Kie reads it from.
 * `refs`: the short way to say "these pictures, wherever they belong".
 */
export function taskOf(entry, { prompt = "", shape = "", seconds = 0, given = null, refs = [], settings = {} }) {
  const things = given || refs.map((address) => ({ kind: "picture", place: "", address }));
  const fit = fitOf(modesOf(entry), things);
  const problem = problemOf(fit, entry.name, things);
  if (problem) throw new Error(problem);
  const spec = entry[fit.way];
  const input = {};
  if (spec.prompt && prompt) input[spec.wordsField] = prompt;
  for (const place of spec.places) {
    const addresses = things.filter((_, at) => fit.placed[at] === place.field).map((thing) => thing.address);
    if (addresses.length) input[place.field] = place.list ? addresses : addresses[0];
  }
  if (spec.shape) {
    const { field, own, start } = spec.shape;
    if (!fit.decided) input[field] = own[shape] ?? own[start];
    else if ("auto" in own) input[field] = own.auto; // Kie's own word for "as the picture is"
  }
  if (spec.length) {
    const { field, own, list, start, text } = spec.length;
    const n = list.includes(Number(seconds)) ? Number(seconds) : start;
    input[field] = own.has(n) ? own.get(n) : text ? String(n) : n;
  }
  for (const setting of spec.settings) {
    const picked = setting.choices.find((choice) => choice.id !== "" && choice.id === String(settings[setting.id] ?? ""));
    const choice = picked || (setting.always ? setting.choices.find((one) => one.id === setting.start) : null);
    if (choice) input[setting.id] = choice.value;
  }
  return { model: spec.model, input: { ...input, ...spec.fixed } };
}

/** What the page is told about a line when it is picked: what it takes in each way it is made. */
export const viewOf = (entry) => ({ ...lineOf(entry), known: true, modes: modesOf(entry) });

/** How many things of a kind a way takes (or, with `needed`, cannot do without). */
const countOf = (spec, kind, needed = false) => (spec ? spec.places.filter((place) => place.kind === kind && (!needed || place.required || place.forced)).reduce((sum, place) => sum + (needed ? 1 : place.most), 0) : 0);

/**
 * A line as the list shows it: `takes` says how many pictures, videos and sound files it can take, `needs` how
 * many it cannot do without. What else it takes is read when it is picked.
 */
export const lineOf = (entry) => ({
  id: entry.id,
  kind: entry.kind,
  name: entry.name,
  family: entry.family,
  from: entry.from,
  known: false,
  takes: Object.fromEntries(KINDS.map((kind) => [kind, Math.max(countOf(entry.words, kind), countOf(entry.picture, kind))])),
  needs: Object.fromEntries(KINDS.map((kind) => [kind, entry.words ? 0 : countOf(entry.picture, kind, true)])),
});
