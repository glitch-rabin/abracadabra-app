// The price before Make: what an order will cost about, from Kie's own public price list
// (server/kie-prices.json, where there is one: the public copy has none).
// - Kie lists one model's prices as rows told apart by words ("1080p with audio", "4K no video"). Which row
//   counts is decided from what is set in the box. Where that cannot be told, the price is a range, never one
//   made-up number; where nothing is listed, it says so.
// - The checks use small made-up models and rows, one rule each.
// Nothing is ordered for real and nothing goes online.
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { menuFrom, modesOf } from "../studio-kie-menu.mjs";
import { pricesFor } from "../studio-kie-prices.mjs";
import { priceOf, priceWords, spentWords } from "../../web/studio-price.js";
import { fitOf } from "../../web/studio-fit.js";

/** One field of a made-up model: its kind, and what else Kie says about it. */
const f = (type, more = {}) => ({ type, about: "", ...more });
const words = f("string", { required: true });
const model = (id, kind, title, fields, family = "Acme") => ({ model: id, kind, family, title, about: "", page: "", fields });
const lineOf = (...models) => {
  const { entries, left } = menuFrom({ models });
  assert.deepEqual(left, [], "nothing is left out");
  assert.equal(entries.length, 1, "one line on the menu");
  return entries[0];
};
/** One row of the price list: its words, the credits, for what, and the model or the page its link names. */
const row = (said, credits, unit, at = {}) => ({ words: said, credits, unit, model: at.model || "", page: at.page || "" });
const A_PICTURE = { kind: "picture", place: "" };
const A_VIDEO = { kind: "video", place: "" };
/** What an order costs: the line, the rows Kie lists, and what is set in the box. */
function cost(entry, rows, { settings = {}, seconds, given = [], chars = 0, listed } = {}) {
  const fit = fitOf(modesOf(entry), given);
  assert.ok(fit.mode, "the line can be made this way");
  const prices = pricesFor(entry, { read: "2026-11-23", usdPerCredit: 0.005, rows }, listed ? { listed } : undefined);
  return priceOf(prices[fit.way], { settings: fit.mode.settings, picked: settings, seconds: seconds ?? fit.mode.second, given, chars });
}
const total = (low, high = low) => ({ per: "", low, high });
const near = (price, low, high = low) => {
  assert.equal(price?.per, "", `one price for the whole order (got ${JSON.stringify(price)})`);
  assert.ok(Math.abs(price.low - low) < 1e-9 && Math.abs(price.high - high) < 1e-9, `${low} to ${high} credits (got ${price.low} to ${price.high})`);
};

const zoom = () => lineOf(model("acme/zoom-text-to-image", "picture", "Acme - Zoom Text to Image", { prompt: words }));
const film = (more = {}) => lineOf(model("acme/film", "video", "Acme - Film", { prompt: words, duration: f("string", { choices: ["5", "8", "10"], start: "5" }), resolution: f("string", { choices: ["720p", "1080p"], start: "720p" }), ...more }));

test("a price belongs to the model its link names", () => {
  const rows = [row("Acme Zoom, text-to-image", 4, "image", { model: "acme/zoom-text-to-image" }), row("Other Thing, text-to-image", 9, "image", { model: "other/thing" })];
  assert.deepEqual(cost(zoom(), rows), total(4));
  // Nothing listed for a model: it says so, and names no number.
  assert.deepEqual(cost(zoom(), [rows[1]]), { per: "none" });
  const prices = pricesFor(zoom(), { read: "2026-11-23", usdPerCredit: 0.005, rows });
  assert.deepEqual([prices.read, prices.usd, prices.picture], ["2026-11-23", 0.005, null], "the day the list was read and what a credit is worth go along; a way it is not made has no prices");
});

test("a row whose link names only a page belongs to the order its words begin with", () => {
  const bare = lineOf(model("acme/zoom", "picture", "Acme - Zoom", { prompt: words }));
  assert.deepEqual(cost(bare, [row("acme/zoom, 1k", 4, "image", { page: "/zoom" }), row("acme/zoom-pro, 1k", 9, "image", { page: "/zoom" })]), total(4), "by its whole name, not by how the name starts");
  // "acme/zoom-text-to-image" is listed as "acme/zoom", with the way it is ordered in the words.
  assert.deepEqual(cost(zoom(), [row("acme/zoom, text-to-image, 1K", 6, "image", { page: "/zoom" }), row("acme/zoom, image-to-image, 1K", 7, "image", { page: "/zoom" })]), total(6));
});

test("a page Kie lists a model under can be said by hand, with the words its rows carry", () => {
  const move = lineOf(model("acme/2-2-animate-move", "video", "Acme - Animate Move", { prompt: words, video_url: f("string", { required: true }) }));
  const rows = [row("acme 2.2 Animate, 2.2 Animate Move, 1.0s-720p", 12.5, "second", { page: "/acme-animate" }), row("acme 2.2 Animate, 2.2 Animate Replace, 1.0s-720p", 6, "second", { page: "/acme-animate" })];
  assert.deepEqual(cost(move, rows, { given: [A_VIDEO] }), { per: "none" }, "not found by itself");
  assert.deepEqual(cost(move, rows, { given: [A_VIDEO], listed: { "acme/2-2-animate-move": { page: "/acme-animate", has: "animate move" } } }), { per: "second", low: 12.5, high: 12.5 }, "per second of a video whose length is not known here: the price of a second");
  // A model that is listed under the name of its other way.
  const fromWords = lineOf(model("acme/reel-text-to-video", "video", "Acme - Reel Text to Video", { prompt: words, duration: f("string", { choices: ["5"], start: "5" }) }));
  const shared = [row("acme reel, Text /Image to Video, 720p", 8, "second", { model: "acme/reel-image-to-video" })];
  near(cost(fromWords, shared, { listed: { "acme/reel-text-to-video": { model: "acme/reel-image-to-video" } } }), 40);
});

test("what is set decides which row counts, and a second is charged for every second", () => {
  const rows = [row("Acme Film, video, 720p", 10, "second", { model: "acme/film" }), row("Acme Film, video, 1080P", 20, "second", { model: "acme/film" })];
  near(cost(film(), rows), 50); // it starts at 720p and 5 seconds
  near(cost(film(), rows, { settings: { resolution: "1080p" }, seconds: 10 }), 200);
  // "1.0s" in a price for a second is the second itself, not a length to match.
  near(cost(film(), [row("Acme Film, video, 1.0s-720p", 12.5, "second", { model: "acme/film" })]), 62.5);
});

test("a model that is always made at one sharpness takes the row for it", () => {
  const fixed = lineOf(model("acme/move", "video", "Acme - Move", { prompt: words, video_url: f("string", { required: true }), resolution: f("string", { choices: ["720p"], required: true }) }));
  assert.deepEqual(modesOf(fixed).picture.settings, [], "one choice is no choice: it is not shown");
  const rows = [row("Acme Move, 480p", 6, "second", { model: "acme/move" }), row("Acme Move, 720p", 12.5, "second", { model: "acme/move" })];
  assert.deepEqual(cost(fixed, rows, { given: [A_VIDEO] }), { per: "second", low: 12.5, high: 12.5 });
});

test("a price for a whole video: the row for the length that is set", () => {
  const rows = [row("Acme Film, video, 5.0s-720p", 60, "video", { model: "acme/film" }), row("Acme Film, video, 10.0s-720p", 120, "video", { model: "acme/film" }), row("Acme Film, video, 10s 1080p", 210, "video", { model: "acme/film" })];
  near(cost(film(), rows), 60);
  near(cost(film(), rows, { seconds: 10 }), 120);
  near(cost(film(), rows, { seconds: 10, settings: { resolution: "1080p" } }), 210);
  assert.deepEqual(cost(film(), rows, { seconds: 8 }), { per: "none" }, "a length no row speaks of has no listed price");
  assert.deepEqual(cost(film(), rows, { seconds: 5, settings: { resolution: "1080p" } }), { per: "none" }, "nor has a pair of settings that is not listed together");
});

test("with sound and without: the model's own switch decides", () => {
  const rows = [row("Acme Film, video, with audio-5.0s", 126, "video", { model: "acme/film" }), row("Acme Film, video, without audio-5.0s", 63, "video", { model: "acme/film" }), row("Acme Film, video, 8s (no audio)", 90, "video", { model: "acme/film" }), row("Acme Film, video, 8s (with native audio)", 140, "video", { model: "acme/film" })];
  const loud = film({ sound: f("boolean", { required: true, start: true }) });
  near(cost(loud, rows), 126);
  near(cost(loud, rows, { settings: { sound: "false" } }), 63);
  near(cost(loud, rows, { seconds: 8 }), 140);
  near(cost(loud, rows, { seconds: 8, settings: { sound: "false" } }), 90);
  // A switch Kie documents no start for is not sent until you set it: Kie decides then, so the price is a range.
  const maybe = film({ enable_audio: f("boolean") });
  near(cost(maybe, rows), 63, 126);
  assert.deepEqual(cost(maybe, rows).open, ["Sound"]);
  assert.equal(cost(film(), rows).open, undefined, "a model without the switch has nothing to set");
  near(cost(maybe, rows, { settings: { enable_audio: "true" } }), 126);
  // A model without a switch for sound: both rows stay.
  near(cost(film(), rows), 63, 126);
});

test("a setting left to the model gives a range, never one number", () => {
  const auto = lineOf(model("acme/zoom", "picture", "Acme - Zoom", { prompt: words, resolution: f("string", { choices: ["1K", "2K", "4K"] }) }));
  const rows = [row("acme/zoom, 1K", 6, "image", { page: "/zoom" }), row("acme/zoom, 2K", 10, "image", { page: "/zoom" }), row("acme/zoom, 4K", 16, "image", { page: "/zoom" })];
  assert.equal(modesOf(auto).words.settings[0].start, "", "it starts on Auto: nothing is sent");
  near(cost(auto, rows), 6, 16);
  assert.deepEqual(cost(auto, rows).open, ["Resolution"], "the range says which setting would settle it");
  near(cost(auto, rows, { settings: { resolution: "2K" } }), 10);
  // One row for two choices: "1/2K".
  const two = [row("acme/zoom, 1/2K", 18, "image", { page: "/zoom" }), row("acme/zoom, 4K", 24, "image", { page: "/zoom" })];
  near(cost(auto, two, { settings: { resolution: "1K" } }), 18);
  near(cost(auto, two, { settings: { resolution: "2K" } }), 18);
  near(cost(auto, two, { settings: { resolution: "4K" } }), 24);
  // A choice no row speaks of, while the others are listed: no price, not the price of another choice.
  assert.deepEqual(cost(auto, rows.slice(0, 2), { settings: { resolution: "4K" } }), { per: "none" });
});

test("rows that speak of something the box has no setting for all stay: a range", () => {
  const sharper = lineOf(model("acme/upscale", "picture", "Acme - Upscale", { image_url: f("string", { required: true }), upscale_factor: f("string", { choices: ["1", "2", "4"], start: "2", required: true }) }));
  near(cost(sharper, [row("Acme Upscale, image-upscale, 2K", 10, "image", { model: "acme/upscale" }), row("Acme Upscale, image-upscale, 4K", 20, "image", { model: "acme/upscale" })], { given: [A_PICTURE] }), 10, 20);
  // Where the rows do speak of the setting ("upscale factor 1x/2x"), it decides.
  const rows = [row("Acme Upscale, upscale factor 1x/2x", 8, "image", { model: "acme/upscale" }), row("Acme Upscale, upscale factor 4x", 14, "image", { model: "acme/upscale" })];
  near(cost(sharper, rows, { given: [A_PICTURE] }), 8);
  near(cost(sharper, rows, { given: [A_PICTURE], settings: { upscale_factor: "4" } }), 14);
});

test("from words and from a picture are priced apart", () => {
  const { entries } = menuFrom({ models: [model("acme/zoom-text-to-image", "picture", "Acme - Zoom Text to Image", { prompt: words }), model("acme/zoom-image-to-image", "picture", "Acme - Zoom Image to Image", { prompt: words, image_urls: f("list of string", { required: true }) })] });
  assert.equal(entries.length, 1, "one line for both ways");
  const rows = [row("acme/zoom, text-to-image", 4, "megapixel", { page: "/zoom" }), row("acme/zoom, image-to-image", 5, "image", { page: "/zoom" }), row("acme/zoom, text-to-image / image-to-image, big", 9, "image", { page: "/zoom" })];
  assert.deepEqual(cost(entries[0], rows.slice(0, 2)), { per: "megapixel", low: 4, high: 4 }, "by the megapixel: how large it gets is not known here, so it is the price of one");
  assert.deepEqual(cost(entries[0], rows.slice(0, 2), { given: [A_PICTURE] }), total(5));
  near(cost(entries[0], rows.slice(1), { given: [A_PICTURE] }), 5, 9); // a row that names both ways counts for both
});

test("a video in the box: the rows that say so, and rows that do not speak of one count as without", () => {
  const takesVideo = film({ reference_video_urls: f("list of string"), sound: f("boolean", { required: true, start: true }) });
  const rows = [row("acme/film, 720p no video", 41, "second", { page: "/film" }), row("acme/film, 720p with video", 25.5, "second", { page: "/film" })];
  near(cost(takesVideo, rows), 205);
  near(cost(takesVideo, rows, { given: [A_VIDEO] }), 127.5);
  // Where the list only has the price without a video, nothing is listed for an order with one.
  assert.deepEqual(cost(takesVideo, rows.slice(0, 1), { given: [A_VIDEO] }), { per: "none" });
  const mixed = [row("acme/film, 720p no native audio", 15.1, "second", { page: "/film" }), row("acme/film, 720p with native audio", 20.2, "second", { page: "/film" }), row("acme/film, 720p with video input", 22.7, "second", { page: "/film" })];
  near(cost(takesVideo, mixed), 101);
  near(cost(takesVideo, mixed, { settings: { sound: "false" } }), 75.5);
  near(cost(takesVideo, mixed, { given: [A_VIDEO] }), 113.5);
});

test("a voice is charged by the characters you type", () => {
  const voice = lineOf(model("acme/speak", "sound", "Acme - Speak", { text: words }));
  const rows = [row("Acme Speak, multilingual", 12, "1000 characters", { model: "acme/speak" })];
  assert.deepEqual(cost(voice, rows), { per: "characters", low: 12, high: 12 }, "nothing typed yet: the price of a thousand");
  near(cost(voice, rows, { chars: 500 }), 6);
  near(cost(voice, rows, { chars: 50 }), 0.6);
});

test("pictures you add are charged on top, where Kie lists that", () => {
  const edit = lineOf(model("acme/edit", "picture", "Acme - Edit", { prompt: words, image_urls: f("list of string", { required: true, most: 4 }), resolution: f("string", { choices: ["1K", "2K"], start: "1K" }) }));
  const rows = [row("Acme edit, output, 1K", 4.8, "image", { model: "acme/edit" }), row("Acme edit, output, 2K", 6, "image", { model: "acme/edit" }), row("Acme edit, input, 1K", 0.5, "image", { model: "acme/edit" }), row("Acme edit, input, 2K", 0.7, "image", { model: "acme/edit" })];
  near(cost(edit, rows, { given: [A_PICTURE] }), 5.3);
  near(cost(edit, rows, { given: [A_PICTURE, A_PICTURE, A_PICTURE], settings: { resolution: "2K" } }), 8.1);
  const each = [row("Acme edit, image, 1K", 11.3, "image", { model: "acme/edit" }), row("Acme edit, image, reference image or element (each)", 0.5, "image", { model: "acme/edit" })];
  near(cost(edit, each, { given: [A_PICTURE, A_PICTURE] }), 12.3);
  const free = [row("Acme edit, image-to-image, 1K", 7, "image", { model: "acme/edit" }), row("Acme edit, input image, First image free", 0.5, "image", { model: "acme/edit" })];
  near(cost(edit, free, { given: [A_PICTURE] }), 7);
  near(cost(edit, free, { given: [A_PICTURE, A_PICTURE, A_PICTURE] }), 8);
});

test("an add-on counts only when it is switched on", () => {
  const hdr = film({ dynamic_range: f("string", { choices: ["sdr", "hdr"], start: "sdr" }) });
  const rows = [row("acme film, video, 1080P", 42.5, "second", { model: "acme/film" }), row("acme film, video, 720P", 28.5, "second", { model: "acme/film" }), row("acme film, HDR add-on, 1080P (output seconds only)", 8.5, "second", { model: "acme/film" }), row("acme film, HDR add-on, 4K (output seconds only)", 14, "second", { model: "acme/film" })];
  near(cost(hdr, rows, { settings: { resolution: "1080p" } }), 212.5);
  near(cost(hdr, rows, { settings: { resolution: "1080p", dynamic_range: "hdr" } }), 255);
  near(cost(hdr, rows), 142.5); // 720p, where no add-on is listed
  // A model that cannot switch it on is never charged for it.
  near(cost(film(), rows, { settings: { resolution: "1080p" } }), 212.5);
});

test("a model that is charged by what it takes has no price before it is made", () => {
  const rows = [row("Acme Zoom, text-to-image, Text Input", 900, "million tokens", { model: "acme/zoom-text-to-image" }), row("Acme Zoom, text-to-image, Image Output", 5400, "million tokens", { model: "acme/zoom-text-to-image" })];
  assert.deepEqual(cost(zoom(), rows), { per: "use" });
});

test("Kie's own sentence says how sharp a choice is", () => {
  const about = "Required. Generation mode. std has standard resolution, pro has higher resolution, 4K has 4K resolution. Resolution mapping: - std mode: 16:9 (1280×720), 9:16 (720×1280), 1:1 (720×720) - pro mode: 16:9 (1920×1080), 9:16 (1080×1920), 1:1 (10";
  const kling = lineOf(model("acme/video", "video", "Acme - Video", { prompt: words, duration: f("string", { choices: ["5", "10"], start: "5" }), sound: f("boolean", { required: true, start: true }), mode: f("string", { choices: ["std", "pro", "4K"], required: true, example: "pro", about }) }));
  const rows = [
    row("Acme 3.0, video, with audio-1080P", 30.2, "second", { model: "acme/video" }),
    row("Acme 3.0, video, with audio-4K", 75.5, "second", { model: "acme/video" }),
    row("Acme 3.0, video, with audio-720P", 22.7, "second", { model: "acme/video" }),
    row("Acme 3.0, video, without audio-1080P", 20.2, "second", { model: "acme/video" }),
    row("Acme 3.0, video, without audio-720P", 15.1, "second", { model: "acme/video" }),
  ];
  near(cost(kling, rows), 151); // it starts on pro, with sound
  near(cost(kling, rows, { settings: { mode: "std" } }), 113.5);
  near(cost(kling, rows, { settings: { mode: "4K" }, seconds: 10 }), 755);
  near(cost(kling, rows, { settings: { mode: "std", sound: "false" } }), 75.5);
});

test("a word in the model's name, or in the way it is made, is not taken for a setting", () => {
  const named = lineOf(model("acme/video", "video", "Acme - Video", { prompt: words, duration: f("string", { choices: ["5"], start: "5" }), mode: f("string", { choices: ["std", "pro"], required: true, example: "std" }) }));
  near(cost(named, [row("Acme Pro, video, 720p", 10, "second", { model: "acme/video" })]), 50);
  const motion = lineOf(model("acme/motion", "video", "Acme - Motion", { prompt: words, video_urls: f("list of string", { required: true }), character_orientation: f("string", { choices: ["image", "video"], required: true, example: "video" }) }));
  const rows = [row("acme motion, video to video, 720P", 12.6, "second", { model: "acme/motion" })];
  assert.deepEqual(cost(motion, rows, { given: [A_VIDEO] }), { per: "second", low: 12.6, high: 12.6 });
  assert.deepEqual(cost(motion, rows, { given: [A_VIDEO], settings: { character_orientation: "image" } }), { per: "second", low: 12.6, high: 12.6 });
  // "long-image" is the kind of order. Only the "Long" after it is the page's length.
  const page = lineOf(model("acme/long-image", "picture", "Acme - Long Image", { prompt: words, length: f("string", { choices: ["short", "medium", "long"], start: "medium" }), skill: f("string", { choices: ["ecommerce", "webpage"], start: "ecommerce", required: true }) }));
  const pages = [row("acme image, long-image, E-commerce Long", 141, "image", { model: "acme/long-image" }), row("acme image, long-image, E-commerce Medium", 84.5, "image", { model: "acme/long-image" }), row("acme image, long-image, Webpage", 99, "image", { model: "acme/long-image" })];
  near(cost(page, pages), 84.5);
  near(cost(page, pages, { settings: { length: "long" } }), 141);
  near(cost(page, pages, { settings: { skill: "webpage" } }), 99);
  // Only a setting that picks a price is tied by a word. A background or a file type never is.
  const clear = lineOf(model("acme/zoom-text-to-image", "picture", "Acme - Zoom Text to Image", { prompt: words, background: f("string", { choices: ["transparent", "opaque"], start: "opaque" }) }));
  assert.deepEqual(cost(clear, [row("Acme Zoom, text-to-image, transparent", 4, "image", { model: "acme/zoom-text-to-image" })]), total(4));
});

test("how many pictures: each one is charged", () => {
  const many = lineOf(model("acme/zoom", "picture", "Acme - Zoom", { prompt: words, num_images: f("string", { choices: ["1", "2", "4"], start: "1" }) }));
  const rows = [row("acme/zoom", 5, "image", { page: "/zoom" })];
  near(cost(many, rows), 5);
  near(cost(many, rows, { settings: { num_images: "4" } }), 20);
  // How many is left to the model: the price of one picture.
  const open = lineOf(model("acme/zoom", "picture", "Acme - Zoom", { prompt: words, num_images: f("string", { choices: ["1", "2", "4"] }) }));
  assert.deepEqual(cost(open, rows), { per: "picture", low: 5, high: 5 });
});

test("a price for one request, one upscale or a pair of pictures is the price of the order", () => {
  for (const unit of ["request", "generation", "upscale", "2 images", "video"]) assert.deepEqual(cost(zoom(), [row("Acme Zoom, text-to-image", 12, unit, { model: "acme/zoom-text-to-image" })]), total(12), unit);
  near(cost(zoom(), [row("Acme Zoom, text-to-image", 4, "2 images", { model: "acme/zoom-text-to-image" }), row("Acme Zoom, text-to-image(quality)", 5, "generation", { model: "acme/zoom-text-to-image" })]), 4, 5);
  assert.deepEqual(cost(zoom(), [row("Acme Zoom, text-to-image", 0.3, "minute", { model: "acme/zoom-text-to-image" })]), { per: "minute", low: 0.3, high: 0.3 });
});

test("a model whose source lists no prices has none to show", () => {
  assert.equal(priceOf(null, { settings: [], picked: {} }), null);
  assert.equal(priceOf(undefined, {}), null);
  assert.deepEqual(priceWords(null, 0.005), { text: "", money: "", more: "" });
});

test("the price in words: about so many credits, and what that is in dollars", () => {
  const said = (price) => priceWords(price, 0.005);
  assert.deepEqual(said(total(102)), { text: "About 102 credits", money: "$0.51", more: "" });
  assert.deepEqual(said(total(1)), { text: "About 1 credit", money: "under 1 cent", more: "" });
  assert.deepEqual(said(total(105.7)), { text: "About 106 credits", money: "$0.53", more: "" });
  assert.deepEqual(said(total(3.24)), { text: "About 3.2 credits", money: "$0.02", more: "" });
  assert.deepEqual(said(total(0.6)), { text: "About 0.6 credits", money: "under 1 cent", more: "" });
  assert.deepEqual(said(total(0.004)), { text: "Under 0.01 credits", money: "under 1 cent", more: "" });
  assert.deepEqual(said(total(2510)), { text: "About 2,510 credits", money: "$12.55", more: "" });
  assert.deepEqual(said(total(0)), { text: "No charge", money: "", more: "Kie lists this at 0 credits." });
  assert.deepEqual(said(total(63, 158)), { text: "63 to 158 credits", money: "$0.32 to $0.79", more: "Kie has more than one price for this model, and nothing that is set here says which one applies." });
  // A range that a setting would settle names the setting.
  assert.deepEqual(said({ ...total(6, 16), open: ["Resolution"] }), { text: "6 to 16 credits", money: "$0.03 to $0.08", more: "Set Resolution to see one price." });
  assert.equal(said({ ...total(30, 120), open: ["Resolution", "Sound"] }).more, "Set Resolution and Sound to see one price.");
  assert.equal(said({ per: "second", low: 8, high: 14, open: ["Resolution"] }).more, "How long it gets decides the price. Set Resolution to see one price.");
  assert.deepEqual(said({ per: "second", low: 20.4, high: 20.4 }), { text: "20.4 credits a second", money: "$0.10", more: "How long it gets decides the price." });
  assert.deepEqual(said({ per: "second", low: 1, high: 1 }), { text: "1 credit a second", money: "under 1 cent", more: "How long it gets decides the price." });
  assert.deepEqual(said({ per: "second", low: 8, high: 14 }), { text: "8 to 14 credits a second", money: "$0.04 to $0.07", more: "How long it gets decides the price. Kie has more than one price for this model, and nothing that is set here says which one applies." });
  assert.deepEqual(said({ per: "picture", low: 5, high: 5 }), { text: "5 credits a picture", money: "$0.03", more: "How many pictures it makes decides the price." });
  assert.deepEqual(said({ per: "megapixel", low: 4, high: 4 }), { text: "4 credits a megapixel", money: "$0.02", more: "How large the picture gets decides the price. A picture of 1,000 by 1,000 dots is one megapixel." });
  assert.deepEqual(said({ per: "characters", low: 12, high: 12 }), { text: "12 credits for 1,000 characters", money: "$0.06", more: "Type the words to see the price." });
  assert.deepEqual(said({ per: "minute", low: 0.3, high: 0.3 }), { text: "0.3 credits a minute", money: "", more: "How long it is decides the price." });
  assert.deepEqual(said({ per: "use" }), { text: "Priced by use", money: "", more: "Kie charges this model by what it takes, so there is no price before it is made. What it cost shows once it is made." });
  assert.deepEqual(said({ per: "none" }), { text: "No price listed", money: "", more: "Kie's price list has no line for this, as it is set. What it cost shows once it is made." });
});

test("what a made thing cost, in words: what was charged, else what the list said", () => {
  assert.deepEqual(spentWords({ credits: 98, estimate: { low: 102, high: 102 } }, 0.005), { text: "Cost 98 credits", money: "$0.49", charged: true });
  assert.deepEqual(spentWords({ credits: 105.7 }, 0.005), { text: "Cost 105.7 credits", money: "$0.53", charged: true }, "what was charged is said as it was charged, not rounded to a whole");
  assert.deepEqual(spentWords({ credits: 1 }, 0.005), { text: "Cost 1 credit", money: "under 1 cent", charged: true });
  assert.deepEqual(spentWords({ credits: 0 }, 0.005), { text: "No charge", money: "", charged: true });
  assert.deepEqual(spentWords({ credits: 4 }, 0), { text: "Cost 4 credits", money: "", charged: true }, "a source that says no worth of a credit: no dollars");
  // The source did not say what it charged: what its list said before it was made.
  assert.deepEqual(spentWords({ credits: null, estimate: { low: 9, high: 9 } }, 0.005), { text: "Listed at about 9 credits", money: "$0.05", charged: false });
  assert.deepEqual(spentWords({ credits: null, estimate: { low: 6, high: 16 } }, 0.005), { text: "Listed at 6 to 16 credits", money: "$0.03 to $0.08", charged: false });
  assert.deepEqual(spentWords({ credits: null, estimate: null }, 0.005), { text: "", money: "", charged: false });
  assert.deepEqual(spentWords(), { text: "", money: "", charged: false });
});

test("a price that makes no sense is said to be not known, on both pages, and never stops one from being drawn", async () => {
  const pages = [{ priceWords, spentWords }];
  const older = new URL("../../web/classic/studio-price.js", import.meta.url);
  if (fs.existsSync(older)) pages.push(await import(older)); // not part of every copy of the app
  const unknown = { text: "Price not known", money: "", more: "" };
  for (const page of pages) {
    for (const per of ["bogus", "constructor", "toString", "__proto__", 7, {}, []]) assert.deepEqual(page.priceWords({ low: 4, high: 4, per }, 0.005), unknown, String(per));
    for (const odd of [{}, { low: "x", high: null }, { low: NaN, high: NaN }, { low: -4, high: -4 }, { low: Infinity, high: Infinity }]) for (const per of ["", "second"]) assert.deepEqual(page.priceWords({ ...odd, per }, 0.005), unknown, JSON.stringify(odd));
    for (const odd of ["x", 7, true, []]) assert.deepEqual(page.priceWords(odd, 0.005), unknown);
    // One of the two is enough, and no `per` is the price of the whole order.
    assert.equal(page.priceWords({ high: 4 }, 0.005).text, "About 4 credits");
    assert.equal(page.priceWords({ low: 4, per: "" }, NaN).text, "About 4 credits");
    for (const open of ["x", 7, [null, {}]]) assert.equal(page.priceWords({ low: 4, high: 6, per: "", open }, 0.005).text, "4 to 6 credits");
    assert.deepEqual(page.spentWords({ credits: NaN, estimate: { low: 4, high: 4, per: "bogus" } }, 0.005), { text: "Listed at about 4 credits", money: "$0.02", charged: false });
    assert.deepEqual(page.spentWords({ credits: -4, estimate: {} }, 0.005), { text: "", money: "", charged: false });
  }
});

// ---------------------------------------------------------------- without the list
// The public copy has no price list (it is Kie's). Here the app runs from a copy of its own files without it.
test("without the list a model says where its prices are, names no number, and nothing is reported as broken", async () => {
  const at = fs.mkdtempSync(path.join(os.tmpdir(), "no-prices-"));
  try {
    const here = fileURLToPath(new URL("../..", import.meta.url));
    fs.symlinkSync(path.join(here, "web"), path.join(at, "web"));
    if (fs.existsSync(path.join(here, "node_modules"))) fs.symlinkSync(path.join(here, "node_modules"), path.join(at, "node_modules"));
    fs.cpSync(path.join(here, "server"), path.join(at, "server"), { recursive: true, filter: (file) => !file.endsWith("kie-prices.json") && path.basename(file) !== "tests" });
    fs.copyFileSync(path.join(here, "package.json"), path.join(at, "package.json"));
    const ask = `import { KieSource } from ${JSON.stringify(path.join(at, "server", "studio-kie.mjs"))}; const view = KieSource.prototype.modelView.call({}, "nano-banana-2-1"); console.log(JSON.stringify([view.id, view.prices ?? null, view.pricesAt]));`;
    const said = spawnSync(process.execPath, ["--input-type=module", "-e", ask], { encoding: "utf8", cwd: at });
    assert.equal(said.stderr, "", "a list that was never there is no fault");
    assert.deepEqual(JSON.parse(said.stdout), ["nano-banana-2-1", null, "kie.ai/pricing"]);
  } finally { fs.rmSync(at, { recursive: true, force: true }); }
  assert.deepEqual(priceWords({ per: "away", at: "kie.ai/pricing" }, 0), { text: "Prices: kie.ai/pricing", money: "", more: "What it cost shows once it is made." });
});
