// Kie's menu, built from Kie's own description of its models (server/kie-models.json, read from docs.kie.ai by
// scripts/kie-models.py). No model is typed in by hand: what a model is called, what it takes and how its order
// is filled in all come from that description.
// - The first checks use small made-up descriptions, one behaviour each.
// - The last ones go through the real file: every model on the menu must be orderable in each way it offers,
//   with everything Kie requires and nothing Kie does not know.
// Where a thing you add goes among a model's places is decided in web/studio-fit.js (its own checks:
// studio-fit.test.mjs). Here: which places a model has, and how an order is filled in.
// Nothing is ordered and nothing goes online.
// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { menuFrom, modeOf, modesOf, taskOf, viewOf, lineOf } from "../studio-kie-menu.mjs";
import { fitOf } from "../../web/studio-fit.js";

const REF = "https://files.example/start.png";
const CLIP = "https://files.example/clip.mp4";
const VOICE = "https://files.example/voice.mp3";
const NONE = { picture: 0, video: 0, sound: 0 };
/** What a line takes with this many pictures in the box, as the box would show it. */
const withPictures = (entry, n = 1) => fitOf(modesOf(entry), Array.from({ length: n }, () => ({ kind: "picture", place: "" }))).mode;
/** Something added to the box: its kind, the address Kie reads it from, and the place it was put in (or none). */
const thing = (kind, address, place = "") => ({ kind, address, place });
/** One field of a made-up model: its kind, and what else Kie says about it. */
const f = (type, more = {}) => ({ type, about: "", ...more });
const words = f("string", { required: true });
const model = (id, kind, title, fields, family = "Acme") => ({ model: id, kind, family, title, about: "", page: "", fields });
const menu = (...models) => menuFrom({ models });
const only = (...models) => {
  const { entries, left } = menu(...models);
  assert.deepEqual(left, [], "nothing is left out");
  assert.equal(entries.length, 1, "one line on the menu");
  return entries[0];
};

test("a model made from words is one line, named without the kind of order", () => {
  const entry = only(model("acme/zoom-text-to-image", "picture", "Acme - Zoom Text to Image", { prompt: words, aspect_ratio: f("string", { choices: ["1:1", "16:9"] }) }));
  assert.deepEqual([entry.id, entry.name, entry.kind, entry.family, entry.from], ["acme/zoom-text-to-image", "Acme Zoom", "picture", "Acme", "words"]);
  assert.ok(modeOf(entry, false), "it is made from words");
  assert.equal(modeOf(entry, true), null, "and not from a picture");
  assert.deepEqual(lineOf(entry), { id: "acme/zoom-text-to-image", kind: "picture", name: "Acme Zoom", family: "Acme", from: "words", known: false, takes: NONE, needs: NONE });
});

test("the model for words and the model for a picture are one line", () => {
  const fromWords = model("acme/zoom-text-to-image", "picture", "Acme - Zoom Text to Image", { prompt: words });
  const fromPicture = model("acme/zoom-image-to-image", "picture", "Acme - Zoom Image to Image", { prompt: words, image_urls: f("list of string", { required: true }) });
  const edit = model("acme/zoom-edit", "picture", "Acme - Zoom Edit", { prompt: words, image_url: f("string", { required: true }) });
  const { entries, left } = menu(fromWords, fromPicture, edit);
  assert.deepEqual(left, []);
  assert.deepEqual(entries.map((entry) => [entry.id, entry.name, entry.from]), [
    ["acme/zoom-text-to-image", "Acme Zoom", "both"],
    ["acme/zoom-edit", "Acme Zoom Edit", "picture"],
  ]);
  assert.equal(taskOf(entries[0], { prompt: "A kite" }).model, "acme/zoom-text-to-image");
  assert.equal(taskOf(entries[0], { prompt: "A kite", refs: [REF] }).model, "acme/zoom-image-to-image");

  // Without a model that says "image to image", the one that edits is the partner. A name without any kind of
  // order in it ("acme/zoom") pairs the same way.
  const pair = menu(model("acme/zoom", "picture", "Acme - Zoom", { prompt: words }), edit);
  assert.deepEqual(pair.entries.map((entry) => [entry.id, entry.name, entry.from]), [["acme/zoom", "Acme Zoom", "both"]]);
  assert.equal(taskOf(pair.entries[0], { prompt: "A kite", refs: [REF] }).model, "acme/zoom-edit");

  // A picture and a video are never one line, also under one name.
  const two = menu(model("acme/zoom-text-to-image", "picture", "Zoom Text to Image", { prompt: words }), model("acme/zoom-image-to-video", "video", "Zoom Image to Video", { prompt: words, image_url: f("string", { required: true }) }));
  assert.deepEqual(two.entries.map((entry) => [entry.kind, entry.name, entry.from]), [
    ["picture", "Zoom", "words"],
    ["video", "Zoom", "picture"],
  ]);
});

test("an order from words carries the words, the shape and the length under the model's own names", () => {
  const entry = only(
    model("acme/move-text-to-video", "video", "Move Text to Video", {
      prompt: words,
      aspect_ratio: f("string", { choices: ["16:9", "9:16", "1:1"], start: "16:9" }),
      duration: f("string", { choices: ["5", "10"], required: true }),
      resolution: f("string", { choices: ["720p", "1080p"], start: "720p" }),
    }),
  );
  const mode = modeOf(entry, false);
  assert.deepEqual([mode.words, mode.shapes, mode.seconds, mode.second], ["required", ["16:9", "9:16", "1:1"], [5, 10], 5]);
  assert.equal(mode.shape, "9:16", "a video starts tall, where the model has that shape");
  assert.deepEqual(taskOf(entry, { prompt: "A wave", shape: "1:1", seconds: 10 }), { model: "acme/move-text-to-video", input: { prompt: "A wave", aspect_ratio: "1:1", duration: "10", resolution: "720p" } });
  // A shape or a length the model does not have falls back to the model's own start.
  assert.deepEqual(taskOf(entry, { prompt: "A wave", shape: "7:3", seconds: 99 }).input, { prompt: "A wave", aspect_ratio: "9:16", duration: "5", resolution: "720p" });

  // A length Kie wants as a number goes as a number. A range is offered second by second while it is short.
  const numbered = only(model("acme/run", "video", "Run", { prompt: words, duration: f("integer", { min: 3, max: 8, start: 5 }) }));
  assert.deepEqual(modeOf(numbered, false).seconds, [3, 4, 5, 6, 7, 8]);
  assert.deepEqual(taskOf(numbered, { prompt: "Go", seconds: 7 }).input, { prompt: "Go", duration: 7 });
  // A picture starts square, where the model has that shape.
  const picture = only(model("acme/still", "picture", "Still", { prompt: words, aspect_ratio: f("string", { choices: ["16:9", "1:1", "9:16"] }) }));
  assert.equal(modeOf(picture, false).shape, "1:1");
});

test("a long range of lengths is offered in a few steps", () => {
  const lengths = (about, more = {}) => modeOf(only(model("acme/run", "video", "Run", { prompt: words, duration: f("number", { about, ...more }) })), false).seconds;
  assert.deepEqual(lengths("", { min: 4, max: 30 }), [4, 5, 6, 7, 8, 9, 10, 15, 20, 25, 30]);
  assert.deepEqual(lengths("", { min: 1, max: 12 }), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  // Where Kie gives the range only in words, it is read from the words.
  assert.deepEqual(lengths("The duration of the generated video (in seconds) (6-30). (Minimum: 6, Maximum: 30, Step: 1)"), [6, 7, 8, 9, 10, 15, 20, 25, 30]);
  assert.deepEqual(lengths("Required. The duration of the generated video in seconds Optional duration: 3s - 15s"), [3, 4, 5, 6, 7, 8, 9, 10, 15]);
  assert.deepEqual(lengths("Video duration in 4-30 seconds. - Special values -1: Pass -1 for automatic duration selection"), [4, 5, 6, 7, 8, 9, 10, 15, 20, 25, 30]);
  assert.deepEqual(lengths("Output video duration in seconds. Default: 5. Without video input, the range is [2, 30].", { start: 5 }), [2, 3, 4, 5, 6, 7, 8, 9, 10, 15, 20, 25, 30]);
  assert.deepEqual(lengths("Default: 5. When there is no video input, the value must be within [2, 30]. When reference videos are provided: more."), [2, 3, 4, 5, 6, 7, 8, 9, 10, 15, 20, 25, 30]);
  // Nothing said about the length: none is offered, and none is sent.
  const silent = only(model("acme/run", "video", "Run", { prompt: words, duration: f("string", { about: "Video duration." }) }));
  assert.deepEqual(modeOf(silent, false).seconds, []);
  assert.deepEqual(taskOf(silent, { prompt: "Go", seconds: 5 }).input, { prompt: "Go" });
});

test("a picture to start from goes into the model's own field: one address, or a list", () => {
  const one = only(model("acme/zoom-edit", "picture", "Zoom Edit", { prompt: words, image_url: f("string", { required: true }) }));
  assert.deepEqual(taskOf(one, { prompt: "Night", refs: [REF] }), { model: "acme/zoom-edit", input: { prompt: "Night", image_url: REF } });
  const list = only(model("acme/zoom-edit", "picture", "Zoom Edit", { prompt: words, input_urls: f("list of string", { required: true, most: 4 }) }));
  assert.deepEqual(taskOf(list, { prompt: "Night", refs: [REF] }).input, { prompt: "Night", input_urls: [REF] });
  // A video with several places for a picture starts from it as its first frame.
  const frames = only(model("acme/move", "video", "Move", { prompt: f("string"), reference_image_urls: f("list of string"), last_frame_url: f("string"), first_frame_url: f("string") }));
  assert.equal(frames.from, "both");
  assert.deepEqual(taskOf(frames, { prompt: "Push in", refs: [REF] }).input, { prompt: "Push in", first_frame_url: REF });
  assert.deepEqual(taskOf(frames, { prompt: "A wave" }).input, { prompt: "A wave" });
  // The field Kie requires is where the picture goes, also when the model has a first frame as an extra.
  const required = only(model("acme/move", "video", "Move", { prompt: f("string"), first_frame_url: f("string"), image_urls: f("list of string", { required: true }) }));
  assert.deepEqual([required.from, taskOf(required, { refs: [REF] }).input], ["picture", { image_urls: [REF] }]);
  // "How many pictures" has the word in its name and is no place for a picture.
  const counted = only(model("acme/face", "picture", "Face", { prompt: words, reference_image_urls: f("list of string"), num_images: f("string", { choices: ["1", "2"], start: "1" }), max_images: f("string") }));
  assert.deepEqual(taskOf(counted, { prompt: "On a beach", refs: [REF] }).input, { prompt: "On a beach", reference_image_urls: [REF], num_images: "1" });
});

test("a video that starts from a picture takes its shape from the picture", () => {
  const shapes = f("string", { choices: ["16:9", "9:16", "adaptive"], start: "adaptive" });
  const entry = only(model("acme/move", "video", "Move", { prompt: f("string"), first_frame_url: f("string"), aspect_ratio: shapes }));
  assert.deepEqual(withPictures(entry).shapes, [], "no shape to pick: the picture decides");
  assert.deepEqual(modeOf(entry, false).shapes, ["16:9", "9:16", "auto"], "from words the shape is yours");
  assert.equal(taskOf(entry, { prompt: "Push in", shape: "9:16", refs: [REF] }).input.aspect_ratio, "adaptive");
  assert.equal(taskOf(entry, { prompt: "A wave", shape: "9:16" }).input.aspect_ratio, "9:16");
  // A model that has no word for "as the picture is" is sent no shape then.
  const plain = only(model("acme/move", "video", "Move", { prompt: f("string"), image_urls: f("list of string"), aspect_ratio: f("string", { choices: ["16:9", "9:16"], start: "16:9" }) }));
  assert.equal("aspect_ratio" in taskOf(plain, { prompt: "Push in", shape: "9:16", refs: [REF] }).input, false);
  // A picture that is only a reference does not decide the shape: the one you picked goes.
  const reference = only(model("acme/move", "video", "Move", { prompt: words, reference_image_urls: f("list of string"), aspect_ratio: f("string", { choices: ["16:9", "9:16"] }) }));
  assert.deepEqual(withPictures(reference).shapes, ["16:9", "9:16"]);
  assert.deepEqual([modeOf(reference, true).decides, modeOf(entry, true).decides, modeOf(plain, true).decides], [false, true, true], "the page is told which models let the picture decide");
  assert.equal(taskOf(reference, { prompt: "Push in", shape: "16:9", refs: [REF] }).input.aspect_ratio, "16:9");
  // A changed picture keeps the shape you picked.
  const edit = only(model("acme/zoom-edit", "picture", "Zoom Edit", { prompt: words, image_urls: f("list of string", { required: true }), aspect_ratio: f("string", { choices: ["1:1", "4:5", "auto"] }) }));
  assert.deepEqual(withPictures(edit).shapes, ["1:1", "4:5", "auto"]);
  assert.equal(taskOf(edit, { prompt: "Night", shape: "4:5", refs: [REF] }).input.aspect_ratio, "4:5");
  assert.equal(taskOf(edit, { prompt: "Night", shape: "auto", refs: [REF] }).input.aspect_ratio, "auto");
});

test("sizes with names are offered as shapes", () => {
  const entry = only(model("acme/still", "picture", "Still", { prompt: words, image_size: f("string", { choices: ["square", "square_hd", "portrait_4_3", "portrait_16_9", "landscape_4_3", "landscape_16_9", "landscape_21_9"], start: "square_hd" }) }));
  assert.deepEqual(modeOf(entry, false).shapes, ["1:1", "3:4", "9:16", "4:3", "16:9", "21:9"]);
  assert.equal(entry.from, "words", "a size is not a picture to start from, whatever it is called");
  const free = only(model("acme/still", "picture", "Still", { prompt: words, image_size: f("string"), frame_rate: f("string") }));
  assert.equal(free.from, "words", "also where the size is typed freely");
  assert.equal(taskOf(entry, { prompt: "A kite", shape: "3:4" }).input.image_size, "portrait_4_3");
  assert.equal(taskOf(entry, { prompt: "A kite", shape: "1:1" }).input.image_size, "square_hd", "of two squares, the sharper one");
  // The field Kie now asks for wins over the one it replaced.
  const both = only(model("acme/still", "picture", "Still", { prompt: words, aspect_ratio: f("string", { choices: ["1:1", "9:16"] }), image_size: f("string", { choices: ["1:1", "9:16"], start: "1:1" }) }));
  assert.deepEqual(taskOf(both, { prompt: "A kite", shape: "9:16" }).input, { prompt: "A kite", aspect_ratio: "9:16" });
  // A "size" that is how sharp the picture is (1K, 2K) is a setting, not a shape.
  const sharp = only(model("acme/still", "picture", "Still", { prompt: words, aspect_ratio: f("string", { choices: ["1:1", "9:16"] }), size: f("string", { choices: ["1K", "2K"], start: "1K" }) }));
  assert.deepEqual(modeOf(sharp, false).shapes, ["1:1", "9:16"]);
  assert.deepEqual(modeOf(sharp, false).settings.map((one) => one.id), ["size"]);
});

test("a model's own settings are offered, each at the start Kie documents", () => {
  const entry = only(
    model("acme/still", "picture", "Still", {
      prompt: words,
      resolution: f("string", { choices: ["1K", "2K", "4K"], start: "1K" }),
      quality: f("string", { choices: ["basic", "high"], required: true, example: "high" }),
      output_format: f("string", { choices: ["png", "jpeg"] }),
      sound: f("boolean", { required: true, example: true }),
      upscale_factor: f("number", { choices: [1, 2, 4], start: 2 }),
      seed: f("integer"),
      negative_prompt: f("string"),
      nsfw_checker: f("boolean"),
      secret_knob: f("string", { choices: ["a", "b"] }),
    }),
  );
  const settings = modeOf(entry, false).settings;
  assert.deepEqual(
    settings.map((one) => [one.id, one.name, one.start, one.choices.map((choice) => choice.id)]),
    [
      ["resolution", "Resolution", "1K", ["1K", "2K", "4K"]],
      ["quality", "Quality", "high", ["basic", "high"]],
      // Kie names no start for it and does not require it: "Auto" leaves it to the model, and nothing is sent.
      ["output_format", "File type", "", ["", "png", "jpeg"]],
      ["sound", "Sound", "true", ["true", "false"]],
      ["upscale_factor", "Enlarge", "2", ["1", "2", "4"]],
    ],
  );
  assert.deepEqual(settings.find((one) => one.id === "output_format").choices.map((choice) => choice.name), ["Auto", "PNG", "JPEG"]);
  assert.equal(settings.find((one) => one.id === "sound").switch, true, "a yes or no is a switch");
  // As it starts: what Kie requires and what Kie documents a start for. Nothing else.
  assert.deepEqual(taskOf(entry, { prompt: "A kite" }).input, { prompt: "A kite", resolution: "1K", quality: "high", sound: true, upscale_factor: 2 });
  // What you picked goes in the kind Kie wants: a number as a number, a yes or no as one.
  assert.deepEqual(taskOf(entry, { prompt: "A kite", settings: { resolution: "4K", output_format: "png", sound: "false", upscale_factor: "4" } }).input, { prompt: "A kite", resolution: "4K", quality: "high", output_format: "png", sound: false, upscale_factor: 4 });
  // Something that is not one of its choices is not sent: the start is.
  assert.equal(taskOf(entry, { prompt: "A kite", settings: { resolution: "9K" } }).input.resolution, "1K");
});

test("a model's own word for \"you decide\" is used, and choices are named in plain words", () => {
  // The model has an "auto" of its own: that is where the setting starts, and no second "Auto" is added.
  const entry = only(
    model("acme/still", "picture", "Still", {
      prompt: words,
      background: f("string", { choices: ["transparent", "opaque", "auto"] }),
      style: f("string", { choices: ["AUTO", "GENERAL", "REALISTIC"] }),
      quality: f("string", { choices: ["low", "xhigh", "max"] }),
      dynamic_range: f("string", { choices: ["sdr", "hdr"], start: "sdr" }),
      mode: f("string", { choices: ["std", "pro", "4K"], required: true }),
    }),
  );
  const by = Object.fromEntries(modeOf(entry, false).settings.map((one) => [one.id, one]));
  assert.deepEqual([by.background.start, by.background.choices.map((choice) => choice.name)], ["auto", ["Transparent", "Opaque", "Auto"]]);
  assert.deepEqual([by.style.start, by.style.choices.map((choice) => choice.name)], ["AUTO", ["Auto", "General", "Realistic"]]);
  assert.deepEqual([by.quality.start, by.quality.choices.map((choice) => choice.name)], ["", ["Auto", "Low", "Extra high", "Max"]]);
  assert.deepEqual(by.dynamic_range.choices.map((choice) => choice.name), ["SDR", "HDR"]);
  assert.deepEqual(by.mode.choices.map((choice) => choice.name), ["Standard", "Pro", "4K"]);
  // The model's own "auto" is a value Kie knows, so it goes with the order.
  assert.deepEqual(taskOf(entry, { prompt: "A kite" }).input, { prompt: "A kite", background: "auto", style: "AUTO", dynamic_range: "sdr", mode: "std" });
});

test("a video does not start below 720p", () => {
  const low = only(model("acme/move", "video", "Move", { prompt: words, resolution: f("string", { choices: ["480p", "720p", "1080p"], start: "480p" }) }));
  assert.equal(modeOf(low, false).settings[0].start, "720p");
  assert.equal(taskOf(low, { prompt: "A wave" }).input.resolution, "720p");
  assert.equal(taskOf(low, { prompt: "A wave", settings: { resolution: "480p" } }).input.resolution, "480p", "480p is still yours to pick");
  // Written another way, and under another name.
  const other = only(model("acme/move", "video", "Move", { prompt: words, quality: f("string", { choices: ["360p", "540p", "720p", "1080p"], required: true, example: "540p" }) }));
  assert.equal(taskOf(other, { prompt: "A wave" }).input.quality, "720p");
  // A model that only goes lower keeps its own start.
  const small = only(model("acme/move", "video", "Move", { prompt: words, resolution: f("string", { choices: ["360p", "480p"], start: "360p" }) }));
  assert.equal(taskOf(small, { prompt: "A wave" }).input.resolution, "360p");
});

test("words are needed without a picture, and a model without words is ordered with the picture alone", () => {
  // Kie calls the words optional where a picture can stand in for them. From words alone they are needed.
  const either = only(model("acme/move", "video", "Move", { prompt: f("string"), first_frame_url: f("string") }));
  assert.deepEqual([modeOf(either, false).words, modeOf(either, true).words], ["required", "optional"]);
  // Where Kie's sentence says the words are required, they are, also when its list of required fields forgets them.
  const said = only(model("acme/move", "video", "Move", { prompt: f("string", { about: "Required when multi_shots is false. Up to 2,500 characters." }), image_urls: f("list of string") }));
  assert.equal(modeOf(said, true).words, "required");
  // A tool that takes no words at all.
  const tool = only(model("acme/upscale", "picture", "Acme - Upscale", { image_url: f("string", { required: true }), upscale_factor: f("string", { choices: ["2", "4"], start: "2", required: true }) }));
  assert.equal(tool.from, "picture");
  assert.equal(modeOf(tool, true).words, "");
  assert.deepEqual(taskOf(tool, { prompt: "ignored", refs: [REF] }), { model: "acme/upscale", input: { image_url: REF, upscale_factor: "2" } });
});

test("a model that needs what the box cannot give is left out, and the reason is kept", () => {
  const media = (name, type = "string") => ({ prompt: words, [name]: f(type, { required: true }) });
  const { entries, left } = menu(
    model("acme/c", "picture", "C", { ...media("mask_url"), image_url: f("string", { required: true }) }),
    model("acme/d", "video", "D", media("task_id")),
    model("acme/f", "video", "F", media("image_references", "list of object")),
    model("acme/g/human-identification", "video", "G", { image_url: f("string", { required: true }) }),
    model("acme/h", "video", "H", { prompt: words, extend_at: f("number", { required: true }) }),
    model("acme/i", "video", "I", media("reference_file_urls", "list of string")),
  );
  assert.deepEqual(entries, []);
  assert.deepEqual(left.map((one) => [one.model, one.why]), [
    ["acme/c", "needs a mask"],
    ["acme/d", "needs an earlier job"],
    ["acme/f", "needs more than the box can give"],
    ["acme/g/human-identification", "gives words or data, not something to see or hear"],
    ["acme/h", "needs more than the box can give"],
    ["acme/i", "needs more than the box can give"],
  ]);
});

test("a switch for sound is not a sound file, and a model built on frames starts from a picture", () => {
  const withSound = only(model("acme/move-image-to-video", "video", "Move Image to Video", { prompt: words, image_urls: f("list of string", { required: true }), audio: f("boolean", { required: true, example: false }) }));
  assert.deepEqual(modeOf(withSound, true).settings.map((one) => [one.id, one.name, one.start]), [["audio", "Sound", "false"]]);
  assert.deepEqual(taskOf(withSound, { prompt: "Push in", refs: [REF] }).input, { prompt: "Push in", image_urls: [REF], audio: false });
  // A choice with "video" in its name is a setting, not a video the model needs.
  const named = only(model("acme/move", "video", "Move", { prompt: words, video_quality: f("string", { choices: ["720p", "1080p"], required: true, example: "720p" }) }));
  assert.deepEqual(taskOf(named, { prompt: "Go" }).input, { prompt: "Go", video_quality: "720p" });
  // Kie does not require the first frame of a model that is made of frames. From words alone it has nothing to go on.
  const frames = only(model("acme/keyframe-to-video", "video", "Keyframe To Video", { prompt: words, first_frame_url: f("string"), keyframe_urls: f("list of string"), last_frame_url: f("string") }));
  assert.deepEqual([frames.from, modeOf(frames, false)], ["picture", null]);
  assert.deepEqual(modeOf(frames, true).places.map((one) => [one.id, one.role, one.name, one.need]), [["first_frame_url", "start", "First frame", true], ["last_frame_url", "end", "Last frame", false], ["keyframe_urls", "middle", "Frames in between", false]]);
  assert.deepEqual(taskOf(frames, { prompt: "Push in", refs: [REF] }).input, { prompt: "Push in", first_frame_url: REF });
});

test("the page is told what a model takes in each way it is made", () => {
  const entry = menu(
    model("acme/move-text-to-video", "video", "Move Text to Video", { prompt: f("string", { required: true, longest: 2500 }), aspect_ratio: f("string", { choices: ["16:9", "9:16"] }), duration: f("string", { choices: ["5", "10"] }) }),
    model("acme/move-image-to-video", "video", "Move Image to Video", { prompt: f("string"), image_url: f("string", { required: true, about: "The first frame. Max size: 10.0MB" }), duration: f("string", { choices: ["5"] }), resolution: f("string", { choices: ["720p", "1080p"], start: "720p" }) }),
  ).entries[0];
  assert.deepEqual(viewOf(entry), {
    id: "acme/move-text-to-video",
    kind: "video",
    name: "Move",
    family: "Acme",
    from: "both",
    known: true,
    takes: { picture: 1, video: 0, sound: 0 },
    needs: NONE,
    modes: {
      // How long the words may be is the model's own limit, where it states one (0: it states none).
      words: { words: "required", says: false, wordsMost: 2500, shapes: ["16:9", "9:16"], shape: "9:16", decides: false, seconds: [5, 10], second: 5, settings: [], places: [] },
      picture: {
        words: "optional",
        says: false,
        wordsMost: 0,
        shapes: [],
        shape: "",
        decides: false,
        seconds: [5],
        second: 5,
        settings: [{ id: "resolution", name: "Resolution", about: "", switch: false, start: "720p", choices: [{ id: "720p", name: "720p" }, { id: "1080p", name: "1080p" }] }],
        places: [{ id: "image_url", kind: "picture", role: "start", name: "Picture", most: 1, need: true, about: "The first frame. Max size: 10.0MB", maxMB: 10 }],
      },
    },
  });
});

// ---------------------------------------------------------------- the places for what you add
test("a model has a place for each picture, video and sound file it takes", () => {
  const entry = only(
    model("acme/omni", "video", "Omni", {
      prompt: f("string"),
      reference_audio_urls: f("list of string", { most: 3 }),
      reference_video_urls: f("list of string", { most: 3 }),
      reference_image_urls: f("list of string", { most: 9 }),
      last_frame_url: f("string"),
      first_frame_url: f("string", { about: "First frame image url. Cannot be used simultaneously with reference_image_urls." }),
      aspect_ratio: f("string", { choices: ["16:9", "9:16", "adaptive"] }),
      // None of these is a place: a mask, an earlier job, a number of pictures, a list of ids, a link to a page.
      mask_url: f("string"),
      task_id: f("string"),
      num_images: f("integer"),
      audio_ids: f("list of string"),
      reference_link_urls: f("list of string"),
      generate_audio: f("boolean", { start: true }),
    }),
  );
  assert.equal(entry.from, "both");
  const places = modeOf(entry, true).places;
  // In the order the box shows them: where it starts, where it ends, references; pictures, then video, then sound.
  assert.deepEqual(
    places.map((one) => [one.id, one.kind, one.role, one.name, one.most, one.need]),
    [
      ["first_frame_url", "picture", "start", "First frame", 1, false],
      ["last_frame_url", "picture", "end", "Last frame", 1, false],
      ["reference_image_urls", "picture", "reference", "Reference pictures", 9, false],
      ["reference_video_urls", "video", "reference", "Reference videos", 3, false],
      ["reference_audio_urls", "sound", "reference", "Reference sound", 3, false],
    ],
  );
  assert.equal(places[0].about, "First frame image url. Cannot be used simultaneously with reference_image_urls.", "Kie's own sentence about a place goes with it");
  assert.deepEqual(modeOf(entry, false).places, places, "the same places from words: none of them is needed");
  assert.deepEqual([lineOf(entry).takes, lineOf(entry).needs], [{ picture: 11, video: 3, sound: 3 }, NONE]);

  // Each thing goes into the model's own field for it: one address, or a list.
  assert.deepEqual(taskOf(entry, { prompt: "She waves", shape: "9:16", given: [thing("picture", REF), thing("picture", "https://files.example/b.png")] }).input, {
    prompt: "She waves",
    reference_image_urls: [REF, "https://files.example/b.png"],
    aspect_ratio: "9:16",
    generate_audio: true,
  });
  assert.deepEqual(taskOf(entry, { prompt: "She waves", shape: "9:16", given: [thing("picture", REF, "first_frame_url"), thing("picture", "https://files.example/end.png", "last_frame_url")] }).input, {
    prompt: "She waves",
    first_frame_url: REF,
    last_frame_url: "https://files.example/end.png",
    aspect_ratio: "adaptive", // the first frame decides the shape
    generate_audio: true,
  });
  assert.deepEqual(taskOf(entry, { prompt: "Like this", shape: "16:9", given: [thing("video", CLIP), thing("sound", VOICE), thing("picture", REF)] }).input, {
    prompt: "Like this",
    reference_image_urls: [REF],
    reference_video_urls: [CLIP],
    reference_audio_urls: [VOICE],
    aspect_ratio: "16:9",
    generate_audio: true,
  });
});

test("a model that needs a video, a sound file or two pictures is on the menu, and is ordered with them", () => {
  // A talking person: a picture and a voice.
  const avatar = only(model("acme/avatar", "video", "Acme Avatar", { image_url: f("string", { required: true }), audio_url: f("string", { required: true }), prompt: words }));
  assert.deepEqual([avatar.from, lineOf(avatar).needs, lineOf(avatar).takes], ["picture", { picture: 1, video: 0, sound: 1 }, { picture: 1, video: 0, sound: 1 }]);
  assert.equal(modeOf(avatar, false), null, "not made from words alone");
  assert.deepEqual(modeOf(avatar, true).places.map((one) => [one.id, one.name, one.need]), [["image_url", "Picture", true], ["audio_url", "Sound", true]]);
  assert.deepEqual(taskOf(avatar, { prompt: "She speaks", given: [thing("sound", VOICE), thing("picture", REF)] }), { model: "acme/avatar", input: { prompt: "She speaks", image_url: REF, audio_url: VOICE } });
  assert.throws(() => taskOf(avatar, { prompt: "She speaks", given: [thing("picture", REF)] }), /Acme Avatar also needs a sound file\. Add one with the paperclip\./);

  // A person who moves like the one in a video: lists of one each.
  const motion = only(model("acme/motion-control", "video", "Motion Control", { prompt: f("string"), input_urls: f("list of string", { required: true, most: 1 }), video_urls: f("list of string", { required: true, most: 1 }), mode: f("string", { choices: ["720p", "1080p"], required: true }) }));
  assert.deepEqual(modeOf(motion, true).places.map((one) => [one.id, one.kind, one.name]), [["input_urls", "picture", "Picture"], ["video_urls", "video", "Video"]]);
  assert.deepEqual(taskOf(motion, { given: [thing("picture", REF), thing("video", CLIP)] }).input, { input_urls: [REF], video_urls: [CLIP], mode: "720p" });

  // A tool that works on a video and takes no words.
  const sharper = only(model("acme/video-upscale", "video", "Acme Video Upscale", { video_url: f("string", { required: true, about: "URL of the input video. (Accepted types: video/mp4; Max size: 100.0MB)" }), upscale_factor: f("string", { choices: ["2", "4"], start: "2" }) }));
  assert.deepEqual([sharper.from, lineOf(sharper).needs, modeOf(sharper, true).words, modeOf(sharper, true).places[0].maxMB], ["picture", { picture: 0, video: 1, sound: 0 }, "", 100]);
  assert.deepEqual(taskOf(sharper, { given: [thing("video", CLIP)] }), { model: "acme/video-upscale", input: { video_url: CLIP, upscale_factor: "2" } });

  // A first and a last frame, both required.
  const between = only(model("acme/transition", "video", "Transition", { prompt: words, last_frame_image_url: f("string", { required: true }), first_frame_image_url: f("string", { required: true }) }));
  assert.deepEqual(modeOf(between, true).places.map((one) => one.name), ["First frame", "Last frame"]);
  assert.deepEqual(taskOf(between, { prompt: "Morph", refs: [REF, "https://files.example/end.png"] }).input, { prompt: "Morph", first_frame_image_url: REF, last_frame_image_url: "https://files.example/end.png" });

  // A sound file a model can take, from words: it is made from words, and takes the sound when one is added.
  const sung = only(model("acme/sing-text-to-video", "video", "Sing Text to Video", { prompt: words, audio_url: f("string") }));
  assert.deepEqual([sung.from, lineOf(sung).takes], ["both", { picture: 0, video: 0, sound: 1 }]);
  assert.deepEqual(taskOf(sung, { prompt: "A choir", given: [thing("sound", VOICE)] }).input, { prompt: "A choir", audio_url: VOICE });
  assert.deepEqual(taskOf(sung, { prompt: "A choir" }).input, { prompt: "A choir" });
});

test("a field named after a video or a voice is a place only where Kie's sentence speaks of a URL", () => {
  const entry = only(
    model("acme/r2v", "video", "R2V", {
      prompt: words,
      reference_voice: f("string", { about: "Audio URL used to specify the voice of the subject." }),
      reference_video: f("list of string", { most: 5, about: "Array of reference video URLs." }),
      video_list: f("list of string", { most: 1, about: "Video URL array, max 1." }),
      // No addresses: the name of a voice, a list of ids, and clips described one by one.
      voice: f("string", { about: "The name of the voice that speaks." }),
      audio_ids: f("list of string", { about: "An array of audio IDs." }),
      clips: f("list of object", { about: "Clips with a url and a trim range each." }),
    }),
  );
  assert.deepEqual(modeOf(entry, true).places.map((one) => [one.id, one.kind, one.role, one.name, one.most]), [
    ["video_list", "video", "start", "Video", 1],
    ["reference_video", "video", "reference", "Reference videos", 5],
    ["reference_voice", "sound", "reference", "Reference sound", 1],
  ]);
  assert.deepEqual(taskOf(entry, { prompt: "Like this", given: [thing("video", CLIP, "reference_video"), thing("sound", VOICE)] }).input, { prompt: "Like this", reference_video: [CLIP], reference_voice: VOICE });
});

test("several pictures fill a model's list, up to what the model takes", () => {
  const entry = only(model("acme/zoom-edit", "picture", "Zoom Edit", { prompt: words, image_input: f("list of string", { most: 3 }) }));
  const pictures = ["a", "b", "c", "d"].map((name) => `https://files.example/${name}.png`);
  assert.deepEqual(taskOf(entry, { prompt: "Together", refs: pictures.slice(0, 3) }).input, { prompt: "Together", image_input: pictures.slice(0, 3) });
  assert.throws(() => taskOf(entry, { prompt: "Together", refs: pictures }), /Zoom Edit takes at most 3 pictures\. Take one away\./);
  // Where Kie gives no number, its sentence is read. Without either, a list takes one.
  const most = (about) => modeOf(only(model("acme/zoom-edit", "picture", "Zoom Edit", { prompt: words, image_urls: f("list of string", { about }) })), true).places[0].most;
  assert.deepEqual(
    [most("Array of image URLs. Max 7 images."), most("Input images (supports up to 8 images)"), most("Source image URL. Only one image is supported. Pass it as a one-element array."), most("if length is 2, index 0 is the first frame and index 1 is the last frame; if length is 1, the array item serves as the first frame"), most("A list of pictures.")],
    [7, 8, 1, 2, 1],
  );
  // How big a file may be is read from Kie's sentence about the place.
  const size = (about) => modeOf(only(model("acme/zoom-edit", "picture", "Zoom Edit", { prompt: words, image_url: f("string", { required: true, about }) })), true).places[0].maxMB;
  assert.deepEqual([size("(Accepted types: image/jpeg; Max size: 10.0MB)"), size("Image size must not exceed 30 MB"), size("Each file must be no larger than 20MB"), size("audio size is limited to 100M, and the duration cannot exceed 5 minutes"), size("A picture.")], [10, 30, 20, 100, 0]);
});

test("a model that is not made from words alone needs something to start from, also where Kie requires nothing", () => {
  // Kie requires neither the words nor the picture of this one: without a picture there is nothing to go on.
  const tool = only(model("acme/restyle", "picture", "Restyle", { image_urls: f("list of string", { most: 2 }), style: f("string", { choices: ["a", "b"], start: "a" }) }));
  assert.deepEqual([tool.from, modeOf(tool, false), modeOf(tool, true).places.map((one) => one.need), lineOf(tool).needs], ["picture", null, [true], { picture: 1, video: 0, sound: 0 }]);
  assert.throws(() => taskOf(tool, {}), /Restyle starts from a picture\. Add one with the paperclip, or pick another model\./);
  // Of two places for the same kind of thing, the one Kie requires comes first.
  const two = only(model("acme/remix", "picture", "Remix", { prompt: words, image_urls: f("list of string", { most: 5 }), image_url: f("string", { required: true }) }));
  assert.deepEqual(modeOf(two, true).places.map((one) => [one.id, one.need]), [["image_url", true], ["image_urls", false]]);
  // A model with a first frame of its own keeps its other pictures as references.
  const framed = only(model("acme/move", "video", "Move", { prompt: words, image_urls: f("list of string", { most: 4 }), first_frame_url: f("string") }));
  assert.deepEqual(modeOf(framed, true).places.map((one) => [one.id, one.role, one.name]), [["first_frame_url", "start", "First frame"], ["image_urls", "reference", "Reference pictures"]]);
});

// ---------------------------------------------------------------- sound
test("a voice is a sound model: what you type is what it says, in the model's own field for it", () => {
  const voices = { choices: ["idAdam0000000001", "idAlice000000002", "idJames000000003"], names: { idAdam0000000001: "Adam - Dominant, Firm", idAlice000000002: "Alice - Clear, Engaging Educator", idJames000000003: "James - Husky, Engaging and Bold" }, start: "idJames000000003", about: "Voice ID from the list below. You can preview a voice by opening https://static.example/voice/<voice_id>.mp3 in your browser (replace <voice_id> with the actual voice ID)." };
  const entry = only(model("acme/text-to-speech-v2", "sound", "acme/text-to-speech-v2", { text: f("string", { required: true, about: "The text to convert to speech" }), voice: f("string", { required: true, ...voices }), stability: f("number", { start: 0.5 }), speed: f("number", { start: 1 }) }));
  assert.deepEqual([entry.kind, entry.from], ["sound", "words"]);
  const mode = modeOf(entry, false);
  assert.deepEqual([mode.words, mode.says, mode.shapes, mode.seconds], ["required", true, [], []], "the words are needed, and they are spoken");
  // The voice is the model's one setting: Kie's own names for its voices, and where to listen to one first.
  assert.deepEqual(mode.settings, [
    {
      id: "voice",
      name: "Voice",
      about: voices.about.slice(0, 160),
      switch: false,
      start: "idJames000000003",
      choices: [
        { id: "idAdam0000000001", name: "Adam - Dominant, Firm" },
        { id: "idAlice000000002", name: "Alice - Clear, Engaging Educator" },
        { id: "idJames000000003", name: "James - Husky, Engaging and Bold" },
      ],
      listen: "https://static.example/voice/{id}.mp3",
    },
  ]);
  assert.deepEqual(taskOf(entry, { prompt: "Good morning" }), { model: "acme/text-to-speech-v2", input: { text: "Good morning", voice: "idJames000000003" } });
  assert.deepEqual(taskOf(entry, { prompt: "Good morning", settings: { voice: "idAlice000000002" } }).input, { text: "Good morning", voice: "idAlice000000002" });
  // A sound that is described, not spoken: the usual field for the words, and no "it says".
  const effect = only(model("acme/sounds", "sound", "Acme Sounds", { prompt: words, sound_loop: f("boolean", { start: false }) }));
  assert.deepEqual([modeOf(effect, false).says, modeOf(effect, false).settings.map((one) => [one.id, one.name, one.switch])], [false, [["sound_loop", "Loop", true]]]);
  assert.deepEqual(taskOf(effect, { prompt: "Rain on a tin roof" }).input, { prompt: "Rain on a tin roof", sound_loop: false });
});

test("of a model's versions, the ones Kie says to use are offered, each under a plain name", () => {
  const versions = { choices: ["V4", "V4_5PLUS", "V5", "V6", "V6_MINI", "V6_WILD"], required: true, about: "Required. Use V6, V6_MINI or V6_WILD. - V6_WILD: Pushes creative boundaries. - V6_MINI: Lightweight and fast." };
  const entry = only(model("acme/music", "sound", "Acme Music", { prompt: words, model: f("string", versions) }));
  const version = modeOf(entry, false).settings[0];
  assert.deepEqual([version.id, version.name, version.start, version.choices], ["model", "Version", "V6", [{ id: "V6", name: "V6" }, { id: "V6_MINI", name: "V6 Mini" }, { id: "V6_WILD", name: "V6 Wild" }]]);
  assert.deepEqual(taskOf(entry, { prompt: "A song" }).input, { prompt: "A song", model: "V6" });
  assert.equal(taskOf(entry, { prompt: "A song", settings: { model: "V6_WILD" } }).input.model, "V6_WILD");
  assert.equal(taskOf(entry, { prompt: "A song", settings: { model: "V4" } }).input.model, "V6", "a version Kie no longer offers is not sent");
  // Where Kie's sentence names nothing that is on the list, every choice stays.
  const all = only(model("acme/music", "sound", "Acme Music", { prompt: words, model: f("string", { choices: ["A1", "B2"], required: true, about: "Use the newest one." }) }));
  assert.deepEqual(modeOf(all, false).settings[0].choices.map((one) => one.id), ["A1", "B2"]);
});

test("a field Kie ties to the other way of ordering is left alone", () => {
  // The simple way is the one that is ordered (Kie's example shows the other one), so what only counts there stays out.
  const entry = only(
    model("acme/music", "sound", "Acme Music", {
      prompt: f("string"),
      custom_mode: f("boolean", { required: true, example: true }),
      duration: f("number", { min: 10, max: 60, example: 20, about: "Target length in seconds (10-60). Only valid when custom_mode is true." }),
      quality: f("string", { choices: ["low", "high"], start: "high", about: "Only available when Custom Mode (custom_mode: true) is enabled." }),
      image_urls: f("list of string", { most: 5, about: "Image references. Only effective when custom_mode=false." }),
      resolution: f("string", { choices: ["1K", "2K"], start: "1K", about: "How sharp it is." }),
    }),
  );
  const mode = modeOf(entry, true);
  assert.deepEqual([mode.seconds, mode.settings.map((one) => one.id), mode.places.map((one) => one.id)], [[], ["resolution"], ["image_urls"]]);
  assert.deepEqual(taskOf(entry, { prompt: "A song", seconds: 20 }).input, { prompt: "A song", custom_mode: false, resolution: "1K" });
});

test("a long list of choices says that it is long, and a short one does not", () => {
  const keys = ["Any", "Cm", "C#m", "Dm", "D#m", "Em", "Fm", "F#m", "Gm", "G#m", "Am", "A#m", "Bm", "C"];
  const entry = only(model("acme/sounds", "sound", "Acme Sounds", { prompt: words, sound_key: f("string", { choices: keys, start: "Any" }), quality: f("string", { choices: ["low", "high"], start: "low" }) }));
  assert.deepEqual(modeOf(entry, false).settings.map((one) => [one.id, one.name, one.choices.length, one.long === true]), [["sound_key", "Key", 14, true], ["quality", "Quality", 2, false]]);
});

test("a sound model that gives words, or that works on an earlier job or on what the box cannot give, is left out", () => {
  const { entries, left } = menu(
    model("acme/generate-lyrics", "sound", "Generate Lyrics", { prompt: words }),
    model("acme/transcribe", "sound", "Transcribe", { audio_url: f("string", { required: true }) }),
    model("acme/extend", "sound", "Extend Music", { audio_id: f("string", { required: true }), prompt: f("string") }),
    model("acme/dialogue", "sound", "Dialogue", { dialogue: f("list of object", { required: true }) }),
    model("acme/isolate", "sound", "Voice Isolation", { audio_url: f("string", { required: true, about: "URL of the audio file (Max size: 10.0MB)" }) }),
    // A title and a style Kie requires are yours to write: its examples ("Jazz") are not sent in their place.
    model("acme/mashup", "sound", "Mashup", { upload_url_list: f("list of string", { required: true }), style: f("string", { required: true, example: "Jazz" }), title: f("string", { required: true, example: "Relaxing Piano" }) }),
  );
  assert.deepEqual(left.map((one) => [one.model, one.why]), [
    ["acme/generate-lyrics", "gives words or data, not something to see or hear"],
    ["acme/transcribe", "gives words or data, not something to see or hear"],
    ["acme/extend", "needs an earlier job"],
    ["acme/dialogue", "needs more than the box can give"],
    ["acme/mashup", "needs more than the box can give"],
  ]);
  // A tool that works on a sound file: it needs the file, and takes no words.
  assert.deepEqual(entries.map((entry) => [entry.id, entry.kind, entry.from, lineOf(entry).needs, modeOf(entry, true).words, modeOf(entry, true).places.map((one) => [one.name, one.need, one.maxMB])]), [["acme/isolate", "sound", "picture", { picture: 0, video: 0, sound: 1 }, "", [["Sound", true, 10]]]]);
});

// ---------------------------------------------------------------- Kie's real description
const raw = JSON.parse(fs.readFileSync(new URL("../kie-models.json", import.meta.url), "utf8"));
const real = menuFrom(raw);
const rawBy = new Map(raw.models.map((one) => [one.model, one]));

test("every model Kie describes is on the menu, or left out for a reason", () => {
  const onMenu = new Set(real.entries.flatMap((entry) => [entry.words?.model, entry.picture?.model].filter(Boolean)));
  assert.equal(onMenu.size + real.left.length, raw.models.length, "each model is counted once");
  for (const one of real.left) assert.ok(one.why && !onMenu.has(one.model), `${one.model} says why it is left out`);
  assert.ok(real.entries.length > 80, `a wide menu (${real.entries.length} lines)`);
  const ids = real.entries.map((entry) => entry.id);
  assert.equal(new Set(ids).size, ids.length, "no line twice");
  for (const kind of ["picture", "video", "sound"]) {
    const names = real.entries.filter((entry) => entry.kind === kind).map((entry) => entry.name);
    assert.deepEqual(names.filter((name, at) => names.indexOf(name) !== at), [], `no two ${kind} models under one name`);
    assert.deepEqual(names.filter((name) => !name || /text.to|image.to|\s-\s|\s{2}|-$/i.test(name)), [], "names are plain");
  }
});

const ADDRESS = { picture: REF, video: CLIP, sound: VOICE };
test("every model on the menu is ordered with all that Kie requires, and nothing Kie does not know", () => {
  let orders = 0;
  for (const entry of real.entries) {
    const modes = modesOf(entry);
    // From words alone. Then with things added: once with only what the model cannot do without (one picture
    // where it needs nothing), once with every place filled as far as it goes.
    const boxes = [];
    if (modes.words) boxes.push(["from words", []]);
    if (modes.picture) {
      const needed = modes.picture.places.filter((one) => one.need);
      boxes.push(["with what it needs", (needed.length ? needed : modes.picture.places.slice(0, 1)).map((one) => thing(one.kind, ADDRESS[one.kind], one.id))]);
      boxes.push(["with every place filled", modes.picture.places.flatMap((one) => Array.from({ length: one.most }, () => thing(one.kind, ADDRESS[one.kind], one.id)))]);
    }
    for (const [how, given] of boxes) {
      const fit = fitOf(modes, given);
      assert.deepEqual([fit.extra, fit.missing.map((one) => one.id)], [[], []], `${entry.id} (${how}): everything has its place and nothing is missing`);
      // Once as it starts, once with the last of everything picked.
      for (const pick of ["start", "last"]) {
        const last = (list) => list[list.length - 1];
        const mode = fit.mode;
        const settings = pick === "last" ? Object.fromEntries(mode.settings.map((one) => [one.id, last(one.choices).id])) : {};
        const task = taskOf(entry, { prompt: "A red kite", shape: pick === "last" ? last(mode.shapes) || "" : mode.shape, seconds: pick === "last" ? last(mode.seconds) || 0 : mode.second, given, settings });
        const described = rawBy.get(task.model);
        const where = `${task.model} (${how}, ${pick})`;
        assert.ok(described, `${where}: Kie has a model of that name`);
        for (const [name, about] of Object.entries(described.fields)) if (about.required) assert.ok(name in task.input, `${where}: "${name}" is required`);
        for (const [name, value] of Object.entries(task.input)) {
          const about = described.fields[name];
          assert.ok(about, `${where}: Kie knows "${name}"`);
          if (about.choices) assert.ok(about.choices.includes(value), `${where}: ${JSON.stringify(value)} is one of Kie's choices for "${name}"`);
          const kind = about.type.startsWith("list") ? "list" : about.type === "integer" ? "number" : about.type;
          assert.equal(Array.isArray(value) ? "list" : typeof value, kind, `${where}: "${name}" goes as a ${about.type}`);
          if (typeof about.min === "number") assert.ok(value >= about.min, `${where}: "${name}" is not under ${about.min}`);
          if (typeof about.max === "number") assert.ok(value <= about.max, `${where}: "${name}" is not over ${about.max}`);
          if (Array.isArray(value) && typeof about.most === "number") assert.ok(value.length <= about.most, `${where}: "${name}" takes at most ${about.most}`);
        }
        // Every thing in the box is in the order, in the field of its place.
        for (const one of given) assert.ok([].concat(task.input[one.place]).includes(one.address), `${where}: the ${one.kind} is in "${one.place}"`);
        if (!given.length) assert.ok(task.input.prompt || task.input.text, `${where}: the words are in the order`);
        orders += 1;
      }
    }
  }
  assert.ok(orders > 450, `${orders} orders were checked`);
});

test("what the box could not give before is on the menu now: talking people, moving like a video, work on a video", () => {
  const by = (id) => real.entries.find((entry) => entry.id === id);
  // Left out: only what needs a mask, an earlier job, or gives data.
  const seen = real.left.filter((one) => rawBy.get(one.model).kind !== "sound").reduce((sum, one) => ({ ...sum, [one.why]: (sum[one.why] || 0) + 1 }), {});
  assert.deepEqual(seen, { "needs an earlier job": 5, "needs a mask": 2, "needs more than the box can give": 1, "gives words or data, not something to see or hear": 2 });

  // A talking person: Kie's own two fields, and the words it requires.
  const avatar = by("kling/ai-avatar-standard");
  assert.deepEqual([avatar.kind, avatar.from, lineOf(avatar).needs], ["video", "picture", { picture: 1, video: 0, sound: 1 }]);
  assert.deepEqual(taskOf(avatar, { prompt: "She speaks", given: [thing("picture", REF), thing("sound", VOICE)] }), { model: "kling/ai-avatar-standard", input: { prompt: "She speaks", image_url: REF, audio_url: VOICE } });

  // A person who moves like the one in a video.
  const motion = by("kling-3.0/motion-control");
  assert.deepEqual(lineOf(motion).needs, { picture: 1, video: 1, sound: 0 });
  assert.deepEqual([taskOf(motion, { given: [thing("video", CLIP), thing("picture", REF)] }).input.input_urls, taskOf(motion, { given: [thing("video", CLIP), thing("picture", REF)] }).input.video_urls], [[REF], [CLIP]]);

  // A video made sharper: no words.
  assert.deepEqual(taskOf(by("topaz/video-upscale"), { given: [thing("video", CLIP)] }).input.video_url, CLIP);
  // Kie requires nothing of this one, yet it works on a video: said by hand.
  assert.deepEqual(lineOf(by("kling-3.0-omni/transformation")).needs, { picture: 0, video: 1, sound: 0 });

  // Seedance takes a first and a last frame, or references of every kind. Several pictures are references.
  const seedance = by("bytedance/seedance-2-5");
  assert.deepEqual(modeOf(seedance, true).places.map((one) => [one.id, one.most]), [["first_frame_url", 1], ["last_frame_url", 1], ["reference_image_urls", 30], ["reference_video_urls", 10], ["reference_audio_urls", 10]]);
  const order = taskOf(seedance, { prompt: "They meet", shape: "9:16", seconds: 5, given: [thing("picture", REF), thing("picture", "https://files.example/b.png"), thing("video", CLIP)] }).input;
  assert.deepEqual([order.reference_image_urls, order.reference_video_urls, order.first_frame_url, order.aspect_ratio], [[REF, "https://files.example/b.png"], [CLIP], undefined, "9:16"]);

  // Nano Banana takes up to ten pictures in one list.
  assert.deepEqual([lineOf(by("nano-banana-2-1")).takes.picture, taskOf(by("nano-banana-2-1"), { prompt: "Together", refs: [REF, CLIP.replace(".mp4", ".png")] }).input.image_input.length], [10, 2]);
});

test("the four models that were on the menu before are ordered as Kie documents them", () => {
  const by = (id) => real.entries.find((entry) => entry.id === id);
  assert.deepEqual(taskOf(by("nano-banana-2-1"), { prompt: "A kite", shape: "9:16" }), { model: "nano-banana-2-1", input: { prompt: "A kite", aspect_ratio: "9:16", resolution: "1K", output_format: "jpg" } });
  assert.deepEqual(taskOf(by("nano-banana-2-1"), { prompt: "Night", shape: "4:5", refs: [REF] }), { model: "nano-banana-2-1", input: { prompt: "Night", image_input: [REF], aspect_ratio: "4:5", resolution: "1K", output_format: "jpg" } });
  assert.deepEqual([by("nano-banana-2-1").name, by("google/nano-banana").name, by("bytedance/seedance-2-5-flash").name, by("grok-imagine/text-to-video").name], ["Nano Banana 2.1", "Nano Banana", "Seedance 2.5 Flash", "Grok Imagine"]);

  assert.deepEqual(taskOf(by("google/nano-banana"), { prompt: "A kite", shape: "1:1" }), { model: "google/nano-banana", input: { prompt: "A kite", output_format: "png", aspect_ratio: "1:1" } });
  assert.deepEqual(taskOf(by("google/nano-banana"), { prompt: "Night", shape: "1:1", refs: [REF] }), { model: "google/nano-banana-edit", input: { prompt: "Night", image_urls: [REF], output_format: "png", aspect_ratio: "1:1" } });

  // A first frame decides the shape itself: Kie only takes "adaptive" then.
  assert.deepEqual(taskOf(by("bytedance/seedance-2-5-flash"), { prompt: "She smiles", shape: "9:16", seconds: 10, refs: [REF] }), {
    model: "bytedance/seedance-2-5-flash",
    input: { prompt: "She smiles", first_frame_url: REF, generate_audio: true, resolution: "720p", aspect_ratio: "adaptive", duration: 10, output_format: "mp4" },
  });
  assert.equal(taskOf(by("bytedance/seedance-2-5-flash"), { prompt: "A wave", shape: "9:16", seconds: 5 }).input.aspect_ratio, "9:16");

  // The same length is a number for one of Grok's two models and a text for the other.
  assert.deepEqual(taskOf(by("grok-imagine/text-to-video"), { prompt: "A wave", shape: "16:9", seconds: 10 }), { model: "grok-imagine/text-to-video", input: { prompt: "A wave", aspect_ratio: "16:9", mode: "normal", duration: 10, resolution: "720p" } });
  assert.deepEqual(taskOf(by("grok-imagine/text-to-video"), { prompt: "It freezes", seconds: 6, refs: [REF] }), { model: "grok-imagine/image-to-video", input: { image_urls: [REF], prompt: "It freezes", mode: "normal", duration: "6", resolution: "720p" } });
});

test("Kie's sound models: voices you type the words for, and Suno's music, sound effects and speech", () => {
  const by = (id) => real.entries.find((entry) => entry.id === id);
  const sound = real.entries.filter((entry) => entry.kind === "sound");
  assert.deepEqual(sound.map((entry) => [entry.name, entry.family, entry.from]), [
    ["ElevenLabs Voice Isolation", "ElevenLabs", "picture"],
    ["ElevenLabs Multilingual v2", "ElevenLabs", "words"],
    ["ElevenLabs Turbo 2.5", "ElevenLabs", "words"],
    ["Suno Music", "Suno", "both"],
    ["Suno Cover", "Suno", "picture"],
    ["Suno Extend a Sound File", "Suno", "picture"],
    ["Suno Sound Effects", "Suno", "words"],
    ["Suno Speech", "Suno", "words"],
  ]);
  // What is left out of Kie's 33 sound models, and why.
  const why = real.left.filter((one) => rawBy.get(one.model).kind === "sound").reduce((sum, one) => ({ ...sum, [one.why]: (sum[one.why] || 0) + 1 }), {});
  assert.deepEqual(why, { "needs more than the box can give": 12, "needs an earlier job": 10, "gives words or data, not something to see or hear": 3 });

  // A voice: 83 of them, each under Kie's own name, with a place to listen first. It starts where Kie starts it.
  const voice = modeOf(by("elevenlabs/text-to-speech-multilingual-v2"), false).settings[0];
  assert.deepEqual([voice.id, voice.name, voice.long, voice.choices.length, voice.choices.find((one) => one.id === voice.start).name, voice.listen], ["voice", "Voice", true, 83, "James - Husky, Engaging and Bold", "https://static.aiquickdraw.com/elevenlabs/voice/{id}.mp3"]);
  assert.ok(voice.choices.every((one) => one.name && one.name !== one.id), "every voice has a name of its own");
  assert.deepEqual(taskOf(by("elevenlabs/text-to-speech-multilingual-v2"), { prompt: "Good morning" }), { model: "elevenlabs/text-to-speech-multilingual-v2", input: { text: "Good morning", voice: "EkK5I93UQWFDigLMpZcX" } });

  // Music from an idea: the simple way of ordering, with vocals unless you switch them off, on the newest version.
  const music = by("ai-music-api/generate");
  assert.deepEqual(taskOf(music, { prompt: "An upbeat song about a road trip" }), { model: "ai-music-api/generate", input: { prompt: "An upbeat song about a road trip", custom_mode: false, instrumental: false, model: "V6" } });
  assert.deepEqual(modeOf(music, false).settings.map((one) => [one.id, one.name, one.start, one.choices.map((choice) => choice.name)]), [["instrumental", "Instrumental", "false", ["On", "Off"]], ["model", "Version", "V6", ["V6", "V6 Mini", "V6 Wild"]]]);
  assert.deepEqual(taskOf(music, { prompt: "No words", settings: { instrumental: "true", model: "V6_MINI" } }).input, { prompt: "No words", custom_mode: false, instrumental: true, model: "V6_MINI" });
  // It can go by pictures, a video or a sound: music for a clip.
  assert.deepEqual(modeOf(music, true).places.map((one) => [one.name, one.most]), [["Pictures", 5], ["Video", 1], ["Sound", 1]]);
  assert.deepEqual(taskOf(music, { prompt: "Music for this", given: [thing("video", CLIP)] }).input, { prompt: "Music for this", video_urls: [CLIP], custom_mode: false, instrumental: false, model: "V6" });

  // A sound effect, and speech from an idea.
  assert.deepEqual(taskOf(by("ai-music-api/sounds"), { prompt: "Rain on a tin roof" }), { model: "ai-music-api/sounds", input: { prompt: "Rain on a tin roof", model: "V6", sound_loop: false, sound_key: "Any" } });
  assert.deepEqual(taskOf(by("ai-music-api/speech"), { prompt: "A short morning news intro" }), { model: "ai-music-api/speech", input: { prompt: "A short morning news intro", customMode: false } });
  // A sound file to work on: its voice alone, more of it, or a cover of it.
  assert.deepEqual(taskOf(by("elevenlabs/audio-isolation"), { given: [thing("sound", VOICE)] }), { model: "elevenlabs/audio-isolation", input: { audio_url: VOICE } });
  assert.deepEqual([lineOf(by("ai-music-api/upload-and-extend-audio")).needs, lineOf(by("ai-music-api/upload-and-cover-audio")).needs], [{ picture: 0, video: 0, sound: 1 }, { picture: 0, video: 0, sound: 1 }]);
});
