// What Kie charges, tied to what is set in the box: the price before Make.
//
// server/kie-prices.json is Kie's own public price list, read from kie.ai/pricing by scripts/kie-prices.py:
// one row for every price, with its words ("LTX 2.5 Pro, image to video, 1080p"), the credits, what they are
// for ("second", "image", "video", "1000 characters"), and the link of the row (the page it is listed on, and
// often the model an order is placed under). No price is typed in by hand here.
//
// One model has several rows, told apart by words only: "1080p with audio", "4K no video", "1/2K", "Pro-10.0s".
// This file reads those words and ties each row to the model's own settings, so the box can say what an order
// will cost as it is set (web/studio-price.js picks the rows that fit; the page uses it too):
// - how sharp ("720p", "4K"): the setting of the model that has those choices, whatever Kie calls it. Where a
//   choice is a word ("std", "pro"), Kie's own sentence about the setting says how sharp it is.
// - with sound or without: the model's switch for sound.
// - how long ("5.0s", "10s"), for a price that is for the whole video.
// - with a video in the box or without ("with video input").
// - from words or from a picture ("text-to-video", "image-to-video"), where one page lists both.
// - a few settings that pick a price by a word of their own: quality, speed, enlarge, dynamic range, and what a
//   long image is made for and how long it is.
// - what is charged on top: for each picture you add ("input image", "(each)"), and add-ons ("HDR add-on").
// A row that speaks of something the model has no setting for is kept as it is: several rows then fit, and the
// price is a range. A row is never tied by a guess. What this cannot know: rules Kie writes nowhere in the row.
//
// What is said here by hand: on which page Kie lists a model, where the row's link does not name the model
// (LISTED), and which settings pick a price by a word (TIERS). A check goes through the real files and says
// when a pointer is no longer needed or its page is gone (pointersOff).
import { wayIn, baseOf } from "./studio-kie-menu.mjs";

// Where Kie lists a model whose rows do not name it: the page (and, where one page lists several models, words
// its rows carry), or the model whose rows count for it too (one price for both ways of ordering).
const LISTED = {
  "bytedance/seedream": { page: "/seedream" },
  "z-image": { page: "/z-image" },
  "google/nano-banana": { page: "/nano-banana" },
  "nano-banana-pro": { page: "/nano-banana-pro" },
  "nano-banana-2": { page: "/nano-banana-2" },
  "topaz/image-upscale": { page: "/topaz-image-upscale" },
  "recraft/remove-background": { page: "/recraft-remove-background" },
  "recraft/crisp-upscale": { page: "/recraft-crisp-upscale" },
  "qwen/text-to-image": { page: "/qwen-image" },
  "qwen/image-to-image": { page: "/qwen-image" },
  "qwen/image-edit": { page: "/qwen/image-edit" },
  "qwen2-1/text-to-image": { page: "/qwen-image-2.1" },
  "wan/2-7-image": { page: "/wan-2-7-image" },
  "kie/image-upscale": { page: "/image-upscaler" },
  "seedream/5-pro-image-to-image": { page: "/seedream-5-0-pro" },
  "ideogram/character": { page: "/ideogram/character" },
  "kling-2.6/image-to-video": { page: "/kling-2-6" },
  "kling-2.6/motion-control": { page: "/kling-2.6-motion-control" },
  "kling-3.0/motion-control": { page: "/kling-3-motion-control" },
  "kling-3.0/video": { page: "/kling-3-0" },
  "kling/v3-turbo-text-to-video": { page: "/kling-3-0-turbo" },
  "kling/v3-turbo-image-to-video": { page: "/kling-3-0-turbo" },
  "kling-4.0/reference-to-video": { page: "/kling-4-0" }, // what HDR costs on top
  "kling-4.0/keyframe-to-video": { page: "/kling-4-0" },
  "wan/2-2-a14b-speech-to-video-turbo": { page: "/wan-speech-to-video-turbo" },
  "wan/2-2-animate-move": { page: "/wan-animate", has: "animate move" },
  "wan/2-2-animate-replace": { page: "/wan-animate", has: "animate replace" },
  "wan/3-0-video": { page: "/wan3.0-video" },
  "wan/3-0-video-prime": { page: "/wan3.0-video-prime" },
  "topaz/video-upscale": { page: "/topaz-video-upscaler" },
  "infinitalk/from-audio": { page: "/infinitalk" },
  "volcengine/video-to-video-lip-sync": { page: "/volcengine-video-to-video-lip-sync" },
  "video/upscale": { page: "/video-upscaler" },
  "pixverse-v6-max/text-to-video": { model: "pixverse-v6-max/image-to-video" },
  "pixverse-v6/text-to-video": { model: "pixverse-v6/image-to-video" },
  "gpt-image-2-6/flare-image-to-image": { model: "gpt-image-2-6/flare-text-to-image" },
  "gpt-image-2-6/sunburst-image-to-image": { model: "gpt-image-2-6/sunburst-text-to-image" },
};

// Settings that pick a price by a word of their own, by Kie's name for them. A setting that says how sharp the
// result is needs no mention here: it is known by its choices ("720p", "4K").
const TIERS = new Set(["quality", "rendering_speed", "upscale_factor", "dynamic_range", "length", "skill"]);
/** How sharp, as a row or a choice says it: "720p", "1080p", "4k", "1.5k". */
const SHARP = /^(?:\d{3,4}p|\d(?:\.\d)?k)$/;
const FLAT = new Set(["video", "request", "generation", "upscale", "2 images"]); // a price for the whole order

const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/**
 * How sharp a choice is, where Kie's sentence about the setting says it: "std mode: 16:9 (1280×720)" is 720
 * lines high, "Basic outputs 1K images" is 1K. "": the sentence does not say.
 */
function sharpnessSaid(sentence, id) {
  const text = String(sentence || "");
  const dots = new RegExp(`(?:^|[^a-z0-9])${escaped(id)}(?: mode)?\\s*:\\s*[^()]{0,24}\\((\\d{3,4})\\s*[×x]\\s*(\\d{3,4})\\)`, "i").exec(text);
  if (dots) return `${Math.min(Number(dots[1]), Number(dots[2]))}p`;
  const outputs = new RegExp(`(?:^|[^a-z0-9])${escaped(id)} outputs (\\d(?:\\.\\d)?k)\\b`, "i").exec(text);
  return outputs ? outputs[1].toLowerCase() : "";
}

/** The words a row can name each choice of a setting by: the choice itself, and how sharp Kie says it is. */
function choiceWords(setting) {
  const by = new Map();
  for (const choice of setting.choices) {
    if (choice.id === "") continue; // "Auto": nothing is sent
    const id = choice.id.toLowerCase();
    const said = SHARP.test(id) ? "" : sharpnessSaid(setting.said, choice.id);
    by.set(choice.id, [id, ...(setting.id === "upscale_factor" ? [`${id}x`] : []), ...(said ? [said] : [])]);
  }
  return by;
}

/** What a row says besides the model: everything after the first comma, in small letters. */
const variantOf = (row) => (row.words.includes(",") ? row.words.slice(row.words.indexOf(",") + 1).trim().toLowerCase() : "");

/**
 * One row of the list as a price option of one way a model is ordered (`spec`, from the menu), or null when the
 * row is for another way, or for something this model does not offer.
 */
function optionOf(row, spec, tied) {
  const said = variantOf(row);
  // From words or from a picture, where the row says one of them and the model's name says the other.
  const fromWords = /\btext[- ]to[- ](?:image|video)\b/.test(said);
  const fromPicture = /\bimage[- ]to[- ](?:image|video)\b|\bimage[- ]edit(?:ing)?\b|(?:^|,\s*)edit\b/.test(said);
  const rowWay = /\btext\s*\/\s*image\b/.test(said) || (fromWords && fromPicture) ? "" : fromWords ? "words" : fromPicture ? "picture" : "";
  const way = wayIn(spec.model);
  if (rowWay && way && rowWay !== way) return null;

  // The part of a row that only says what kind of order it is ("long-image", "video", "image-to-video") names
  // no setting: in "long-image, E-commerce Long 1K" only the second "long" is the page's length.
  const kinds = spec.model.toLowerCase().split("/");
  const naming = said
    .split(",")
    .map((part) => part.trim())
    .filter((part) => !kinds.includes(part.replace(/\s+/g, "-")) && !/^(?:[a-z]+\s*\/\s*)?[a-z]+[- ]to[- ][a-z]+$/.test(part))
    .join(", ");
  // "1/2K" is one price for 1K and for 2K. Then the words one by one: "with audio-1080P" is "with", "audio", "1080p".
  // A word written with a dash also counts as one word: "E-commerce" is "ecommerce".
  const plain = naming.replace(/(\d)\s*\/\s*(\d(?:\.\d)?)(k)\b/g, "$1$3 $2$3");
  const tokens = new Set([...plain.split(/[^a-z0-9.]+/), ...plain.split(/[^a-z0-9.-]+/).map((word) => word.replace(/-/g, ""))].filter(Boolean));
  const sharp = [...tokens].filter((token) => SHARP.test(token));
  const when = {};
  let switchedOn = false; // the row names a choice that is no sharpness: something that is switched on ("HDR")
  for (const { setting, words, isSharp } of tied) {
    const named = [...words].filter(([, names]) => names.some((name) => tokens.has(name))).map(([id]) => id);
    if (named.length) {
      when[setting.id] = named;
      if (!isSharp) switchedOn = true;
    }
    // A row for a sharpness this model does not offer never counts for it.
    else if (isSharp && sharp.length) return null;
  }
  // A model that is always made at one sharpness (Kie requires it, and it is the only choice).
  if (sharp.length && !tied.some((one) => one.isSharp)) {
    const fixed = Object.values(spec.fixed).map((value) => String(value).toLowerCase()).filter((value) => SHARP.test(value));
    if (fixed.length && !fixed.some((value) => sharp.includes(value))) return null;
  }
  // With sound or without: the model's own switch for it.
  const sound = /\b(?:without|no)(?: native)? audio\b/.test(said) ? "false" : /\bwith(?: native)? audio\b/.test(said) ? "true" : "";
  const soundSwitch = spec.settings.find((setting) => setting.switch && setting.name === "Sound");
  if (sound && soundSwitch) when[soundSwitch.id] = [sound];

  const option = { credits: row.credits, unit: row.unit };
  if (Object.keys(when).length) option.when = when;
  // How long, for a price that is for the whole video ("5.0s", "10s"). A price for a second or a picture has none.
  const length = FLAT.has(String(row.unit).toLowerCase()) ? [...tokens].map((token) => /^(\d+)(?:\.0)?s$/.exec(token)).find(Boolean) : null;
  if (length) option.seconds = Number(length[1]);
  if (/\b(?:without|no) video\b/.test(said)) option.video = false;
  else if (/\bwith video\b/.test(said)) option.video = true;
  // Charged on top: for each picture you add, or as an add-on for something that is switched on.
  if (/\(each\)|\binput image\b|^input\b|\breference image\b/.test(said)) {
    option.extra = "each";
    if (/first image free/.test(said)) option.free = 1;
  } else if (/\badd-?on\b/.test(said)) {
    if (!switchedOn) return null; // an add-on for nothing this model can switch on
    option.extra = "more";
  }
  return option;
}

/** The rows Kie lists for the model an order is placed under. */
function rowsFor(name, kept, listed) {
  const lower = name.toLowerCase();
  const base = baseOf(name).toLowerCase();
  const pointer = listed[name];
  const first = (row) => row.words.split(",")[0].trim().toLowerCase();
  return kept.rows.filter(
    (row) =>
      row.model === name ||
      // A row that names only a page: the model it begins with, by its whole name ("acme/zoom", not "acme/zoom-pro").
      (!row.model && (first(row) === lower || first(row) === base)) ||
      (pointer?.model !== undefined && row.model === pointer.model) ||
      (pointer?.page !== undefined && !row.model && row.page === pointer.page && (!pointer.has || row.words.toLowerCase().includes(pointer.has))),
  );
}

/** The price options of one way a model is ordered: { options, unsure }. */
function listFor(spec, kept, listed) {
  // The settings a row can be tied to by its words: those that say how sharp, and those that pick a price by a word.
  const tied = spec.settings
    .filter((setting) => !setting.switch)
    .map((setting) => {
      const words = choiceWords(setting);
      return { setting, words, isSharp: [...words.values()].some((names) => names.some((name) => SHARP.test(name))) };
    })
    .filter((one) => one.isSharp || TIERS.has(one.setting.id));
  const options = rowsFor(spec.model, kept, listed).map((row) => optionOf(row, spec, tied)).filter(Boolean);
  // Where some rows say "with video input", the rows that do not speak of a video are the price without one.
  if (options.some((option) => option.video === true)) for (const option of options) if (option.video === undefined && !option.extra) option.video = false;
  // A switch Kie documents no start for is not sent until you set it: Kie decides then.
  return { options, unsure: spec.settings.filter((setting) => setting.switch && !setting.always).map((setting) => setting.id) };
}

/**
 * The prices of a line of the menu, for each way it is made: { read, usd, words, picture }, each way
 * { options, unsure } or null where the line is not made that way. `read`: the day the list was read.
 * `usd`: what a credit is worth in dollars, as Kie lists it.
 */
export function pricesFor(entry, kept, { listed = LISTED } = {}) {
  const words = entry.words ? listFor(entry.words, kept, listed) : null;
  const picture = !entry.picture ? null : entry.picture === entry.words ? words : listFor(entry.picture, kept, listed);
  return { read: kept.read, usd: kept.usdPerCredit, words, picture };
}

/**
 * The pointers said by hand that are off: one that names no model the menu orders, and one that finds no row
 * the list would not give without it (its page is gone, or Kie's rows name the model by now).
 */
export function pointersOff(entries, kept, listed = LISTED) {
  const ordered = new Set(entries.flatMap((entry) => [entry.words?.model, entry.picture?.model]).filter(Boolean));
  return Object.keys(listed).filter((name) => !ordered.has(name) || rowsFor(name, kept, listed).length === rowsFor(name, kept, {}).length);
}
