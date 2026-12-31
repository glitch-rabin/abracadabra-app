// Where the things you add to the Studio's box go in a model (web/studio-fit.js).
// The page and the server both use that one file, so these checks hold for what the box shows and for what is
// ordered. The models here are made up, each shaped like a real one.
import test from "node:test";
import assert from "node:assert/strict";
import { fitOf, problemOf, lineProblem, takesAll, someOf, kindOfFile, placeName } from "../../web/studio-fit.js";

const place = (id, kind, role, most = 1, need = false) => ({ id, kind, role, name: placeName({ kind, role, most, first: /first_frame/.test(id) }), most, need, about: "" });
const mode = (places = [], more = {}) => ({ words: "required", shapes: ["16:9", "9:16"], shape: "9:16", decides: false, seconds: [5, 10], second: 5, settings: [], places, ...more });
const picture = (at = "") => ({ kind: "picture", place: at });
const video = (at = "") => ({ kind: "video", place: at });
const sound = (at = "") => ({ kind: "sound", place: at });

// Shaped like Seedance: a first and a last frame, or references of every kind.
const omni = () => mode([place("first_frame_url", "picture", "start"), place("last_frame_url", "picture", "end"), place("reference_image_urls", "picture", "reference", 9), place("reference_video_urls", "video", "reference", 3), place("reference_audio_urls", "sound", "reference", 3)], { decides: true });
// Shaped like a talking avatar: a person and a voice, both needed.
const avatar = () => mode([place("image_url", "picture", "start", 1, true), place("audio_url", "sound", "start", 1, true)]);

test("with nothing added, a model made from words is ready, and one that starts from material shows what it needs", () => {
  const words = fitOf({ words: mode(), picture: null }, []);
  assert.equal(words.way, "words");
  assert.deepEqual([words.placed, words.missing, words.extra], [[], [], []]);
  assert.equal(problemOf(words, "Imagen", []), "");

  const needs = fitOf({ words: null, picture: avatar() }, []);
  assert.equal(needs.way, "picture");
  assert.deepEqual(needs.missing.map((one) => one.id), ["image_url", "audio_url"], "the places it needs, still empty");
  assert.equal(problemOf(needs, "Kling Avatar", []), "Kling Avatar starts from a picture and a sound file. Add them with the paperclip, or pick another model.");

  const one = fitOf({ words: null, picture: mode([place("image_url", "picture", "start", 1, true)]) }, []);
  assert.equal(problemOf(one, "Upscale", []), "Upscale starts from a picture. Add one with the paperclip, or pick another model.");
  assert.equal(problemOf(fitOf({ words: null, picture: mode([place("video_url", "video", "start", 1, true)]) }, []), "Video Upscale", []), "Video Upscale starts from a video. Add one with the paperclip, or pick another model.");
});

test("one picture goes where a video starts from, and several go together where the model keeps its references", () => {
  const modes = { words: omni(), picture: omni() };
  assert.deepEqual(fitOf(modes, [picture()]).placed, ["first_frame_url"]);
  assert.deepEqual(fitOf(modes, [picture(), picture(), picture()]).placed, ["reference_image_urls", "reference_image_urls", "reference_image_urls"], "not split over the first frame and the references");
  // A model with one place for all its pictures takes them there.
  const many = { words: mode([place("image_input", "picture", "start", 10)]), picture: mode([place("image_input", "picture", "start", 10)]) };
  assert.deepEqual(fitOf(many, [picture(), picture()]).placed, ["image_input", "image_input"]);
});

test("a place the model needs is filled first", () => {
  // A first and a last frame, both needed.
  const frames = { words: null, picture: mode([place("first_frame_image_url", "picture", "start", 1, true), place("last_frame_image_url", "picture", "end", 1, true)]) };
  assert.deepEqual(fitOf(frames, [picture(), picture()]).placed, ["first_frame_image_url", "last_frame_image_url"]);
  const half = fitOf(frames, [picture()]);
  assert.deepEqual([half.placed, half.missing.map((one) => one.id)], [["first_frame_image_url"], ["last_frame_image_url"]]);
  assert.equal(problemOf(half, "Transition", [picture()]), "Transition also needs a picture. Add one with the paperclip.");

  // A person and a voice: each thing to the place of its kind, in whatever order they were added.
  const talk = { words: null, picture: avatar() };
  assert.deepEqual(fitOf(talk, [sound(), picture()]).placed, ["audio_url", "image_url"]);
  assert.deepEqual(fitOf(talk, [sound(), picture()]).missing, []);
  assert.equal(problemOf(fitOf(talk, [picture()]), "Kling Avatar", [picture()]), "Kling Avatar also needs a sound file. Add one with the paperclip.");

  // The place the model needs comes before the place a picture would usually go to: here the model has a first
  // frame it can do without, and one picture it cannot do without.
  const needsOne = { words: null, picture: mode([place("first_frame_url", "picture", "start"), place("image_urls", "picture", "reference", 1, true)]) };
  assert.deepEqual([fitOf(needsOne, [picture()]).placed, fitOf(needsOne, [picture()]).missing], [["image_urls"], []]);
  assert.deepEqual(fitOf(needsOne, [picture(), picture()]).placed, ["image_urls", "first_frame_url"]);

  // A picture the model needs, and a last frame it can take: the second picture is the last frame.
  const tail = { words: null, picture: mode([place("image_url", "picture", "start", 1, true), place("tail_image_url", "picture", "end")]) };
  assert.deepEqual(fitOf(tail, [picture(), picture()]).placed, ["image_url", "tail_image_url"]);
});

test("with a reference video in the box, a picture is a reference too", () => {
  const modes = { words: omni(), picture: omni() };
  assert.deepEqual(fitOf(modes, [picture(), video()]).placed, ["reference_image_urls", "reference_video_urls"], "a first frame and references do not go together");
  assert.deepEqual(fitOf(modes, [sound(), picture()]).placed, ["reference_audio_urls", "reference_image_urls"]);
});

test("what you put somewhere yourself stays there", () => {
  const modes = { words: omni(), picture: omni() };
  assert.deepEqual(fitOf(modes, [picture("first_frame_url"), picture("last_frame_url")]).placed, ["first_frame_url", "last_frame_url"]);
  assert.deepEqual(fitOf(modes, [picture(), picture("last_frame_url")]).placed, ["first_frame_url", "last_frame_url"], "the other one still finds its own place");
  // A place the model does not have, or one for another kind of thing, is let go: the thing finds a place by itself.
  assert.deepEqual(fitOf(modes, [picture("no_such_place")]).placed, ["first_frame_url"]);
  assert.deepEqual(fitOf(modes, [picture("reference_video_urls")]).placed, ["first_frame_url"]);
  // A place that is full takes no more.
  assert.deepEqual(fitOf(modes, [picture("first_frame_url"), picture("first_frame_url")]).placed, ["first_frame_url", "reference_image_urls"]);
});

test("more than the model takes is left over, and so is a kind of thing it does not take", () => {
  const two = { words: null, picture: mode([place("image_urls", "picture", "start", 2, true)]) };
  const over = fitOf(two, [picture(), picture(), picture()]);
  assert.deepEqual([over.placed, over.extra], [["image_urls", "image_urls", ""], [2]]);
  assert.equal(problemOf(over, "Edit", [picture(), picture(), picture()]), "Edit takes at most 2 pictures. Take one away.");

  const noVideo = fitOf(two, [picture(), video()]);
  assert.deepEqual(noVideo.extra, [1]);
  assert.equal(problemOf(noVideo, "Edit", [picture(), video()]), "Edit takes no video. Pick another model, or take the video away.");
  assert.equal(problemOf(fitOf(two, [picture(), sound()]), "Edit", [picture(), sound()]), "Edit takes no sound file. Pick another model, or take the sound file away.");

  // A model made from words only, with a picture in the box.
  const wordsOnly = fitOf({ words: mode(), picture: null }, [picture()]);
  assert.deepEqual(wordsOnly.extra, [0]);
  assert.equal(problemOf(wordsOnly, "Imagen", [picture()]), "Imagen does not start from a picture. Pick another model, or take the picture away.");
});

test("a picture in the place a video starts from decides the shape, where the model says so", () => {
  const modes = { words: omni(), picture: omni() };
  assert.deepEqual(fitOf(modes, []).mode.shapes, ["16:9", "9:16"]);
  const started = fitOf(modes, [picture()]).mode;
  assert.deepEqual([started.shapes, started.shape], [[], ""], "the picture decides: there is no shape to pick");
  assert.deepEqual(fitOf(modes, [picture(), picture()]).mode.shapes, ["16:9", "9:16"], "references decide nothing");
  // Where the model does not say so, the shape stays yours.
  const stays = { words: null, picture: mode([place("image_url", "picture", "start", 1, true)]) };
  assert.deepEqual(fitOf(stays, [picture()]).mode.shapes, ["16:9", "9:16"]);
});

test("of the two ways a model is made, the one that takes what was added is used", () => {
  // From words it takes a sound file; from a picture it is another model that needs the picture.
  const modes = { words: mode([place("audio_url", "sound", "start")], { seconds: [4] }), picture: mode([place("image_url", "picture", "start", 1, true)], { seconds: [8] }) };
  assert.equal(fitOf(modes, []).way, "words");
  assert.equal(fitOf(modes, [picture()]).way, "picture");
  const withSound = fitOf(modes, [sound()]);
  assert.deepEqual([withSound.way, withSound.placed, withSound.extra, withSound.mode.seconds], ["words", ["audio_url"], [], [4]], "a sound file alone goes to the way that takes it");
  // Where both ways take it, a picture decides: with one the model starts from the picture, without one from its words.
  const sings = { words: mode([place("audio_url", "sound", "start")], { seconds: [4] }), picture: mode([place("first_frame_url", "picture", "start"), place("driving_audio_url", "sound", "start")], { seconds: [8] }) };
  assert.deepEqual([fitOf(sings, [sound()]).way, fitOf(sings, [sound()]).placed], ["words", ["audio_url"]]);
  assert.deepEqual([fitOf(sings, [sound(), picture()]).way, fitOf(sings, [sound(), picture()]).placed], ["picture", ["driving_audio_url", "first_frame_url"]]);
  // The way that is tried first is not the one when the other takes everything. With a picture and a sound: the
  // way from a picture has no place for the sound, the way from words takes both.
  const wide = { words: mode([place("image_urls", "picture", "start", 3), place("audio_url", "sound", "start")]), picture: mode([place("image_url", "picture", "start", 1, true)]) };
  assert.deepEqual([fitOf(wide, [picture(), sound()]).way, fitOf(wide, [picture(), sound()]).extra], ["words", []]);
  // And with a video alone: the way from words has no place for it, the other one has.
  const clips = { words: mode([place("audio_url", "sound", "start")]), picture: mode([place("first_frame_url", "picture", "start"), place("first_clip_url", "video", "start")]) };
  assert.deepEqual([fitOf(clips, [video()]).way, fitOf(clips, [video()]).placed], ["picture", ["first_clip_url"]]);
  // When neither way takes a thing, it is left over in the way that comes closest: the one that misses nothing else.
  const neither = fitOf(modes, [video()]);
  assert.deepEqual([neither.way, neither.extra, neither.missing], ["words", [0], []]);
  // A picture and a video: the way that takes the picture is closer than the one that takes neither.
  assert.deepEqual([fitOf(modes, [picture(), video()]).way, fitOf(modes, [picture(), video()]).extra], ["picture", [1]]);
});

test("when what a model takes is not known, nothing is decided", () => {
  const blank = fitOf(null, [picture()]);
  assert.deepEqual([blank.mode, blank.placed, blank.missing], [null, [""], []]);
  assert.equal(problemOf(blank, "Some model", [picture()]), "");
});

test("a file is a picture, a video or a sound file by its ending", () => {
  assert.deepEqual(["a.PNG", "b.jpeg", "c.webp", "d.mp4", "e.MOV", "f.mkv", "g.mp3", "h.wav", "i.m4a", "notes.txt", "page.html", "clip.gif"].map(kindOfFile), ["picture", "picture", "picture", "video", "video", "video", "sound", "sound", "sound", "", "", ""]);
});

test("a place is named by what it is for", () => {
  const name = (kind, role, most = 1, first = false) => placeName({ kind, role, most, first });
  assert.deepEqual(
    [name("picture", "start"), name("picture", "start", 8), name("picture", "start", 1, true), name("picture", "end"), name("picture", "middle", 4), name("picture", "reference"), name("picture", "reference", 9)],
    ["Picture", "Pictures", "First frame", "Last frame", "Frames in between", "Reference picture", "Reference pictures"],
  );
  assert.deepEqual([name("video", "start"), name("video", "reference", 3), name("sound", "start"), name("sound", "reference", 3)], ["Video", "Reference videos", "Sound", "Reference sound"]);
});

test("a line of the list says in a few words why it does not fit what is in the box", () => {
  const line = (takes, needs = {}) => ({ takes: { picture: 0, video: 0, sound: 0, ...takes }, needs: { picture: 0, video: 0, sound: 0, ...needs } });
  const wordsOnly = line({});
  const edit = line({ picture: 3 }, { picture: 1 });
  const avatar = line({ picture: 1, sound: 1 }, { picture: 1, sound: 1 });
  const omni = line({ picture: 11, video: 3, sound: 3 });
  // Nothing in the box: a model that needs something says what.
  assert.deepEqual([wordsOnly, edit, avatar, omni].map((one) => lineProblem(one, [])), ["", "Needs a picture", "Needs a picture and a sound file", ""]);
  // A picture in the box.
  assert.deepEqual([wordsOnly, edit, avatar, omni].map((one) => lineProblem(one, [picture()])), ["Not from a picture", "", "Also needs a sound file", ""]);
  // More than it takes, and a kind it does not take.
  assert.equal(lineProblem(edit, [picture(), picture(), picture(), picture()]), "Takes at most 3 pictures");
  assert.equal(lineProblem(avatar, [picture(), picture()]), "Takes one picture");
  assert.deepEqual([lineProblem(edit, [video()]), lineProblem(edit, [sound()]), lineProblem(omni, [video(), sound(), picture()])], ["Takes no video", "Takes no sound file", ""]);
  // A source that says what a model takes only when it is picked: nothing is said before.
  assert.equal(lineProblem({ id: "x" }, [video()]), "");
  // Whether a line has room for everything in the box, whatever else it still needs.
  assert.deepEqual([wordsOnly, edit, avatar, omni, { id: "x" }].map((one) => takesAll(one, [picture()])), [false, true, true, true, true]);
  assert.deepEqual([avatar, omni].map((one) => takesAll(one, [picture(), video()])), [false, true]);
  assert.equal(takesAll(wordsOnly, []), true);
  assert.deepEqual([someOf(["picture"]), someOf(["sound", "picture", "picture"]), someOf(["video", "sound", "picture"])], ["a picture", "two pictures and a sound file", "a picture, a video and a sound file"]);
});
