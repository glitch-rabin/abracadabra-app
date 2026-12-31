// A TikTok draft is a small production, not a caption: it can carry a plan. The rules for a plan are in
// web/socials-rules.js, and the page, the server and the agents' door all go by them:
// - what a plan is: its kind (you talking, a voiceover, slides), the hook, a script or one line per slide, a sound idea
// - what it still needs before it can go out (a script is not a video)
// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { PLAN_KINDS, planOf, planNeeds, planLine, planWaits } from "../../web/socials-rules.js";

const VIDEO = [{ name: "clip.mp4", kind: "video" }];
const pictures = (n) => Array.from({ length: n }, (_, i) => ({ name: `slide-${i + 1}.png`, kind: "picture" }));

test("there are three kinds: you talking, a voiceover, and slides", () => {
  assert.deepEqual(
    Object.entries(PLAN_KINDS).map(([id, kind]) => [id, kind.name]),
    [
      ["talk", "Talking head"],
      ["voice", "Voiceover"],
      ["slides", "Slides"],
    ],
  );
});

test("a plan is kept clean: its kind, the hook, the script's lines, one line per slide, a sound idea, and nothing else", () => {
  const plan = planOf({
    kind: "talk",
    hook: "  3 AIs argued\n about my launch plan.  ",
    script: [{ time: " 0-2 s ", say: "Hook to camera", show: "Text: 3 AIs" }, { say: "  " }, "not a line", null, { time: "2-20 s", say: "Two agreed.", more: "dropped" }, { show: "Only something to see" }],
    slides: ["One", "   ", 7, "Two"],
    sound: " slow sound ",
    junk: true,
  });
  assert.deepEqual(plan, {
    kind: "talk",
    hook: "3 AIs argued about my launch plan.",
    script: [
      { time: "0-2 s", say: "Hook to camera", show: "Text: 3 AIs" },
      { time: "2-20 s", say: "Two agreed.", show: "" },
      { time: "", say: "", show: "Only something to see" },
    ],
    slides: ["One", "7", "Two"],
    sound: "slow sound",
  });
  // A plan with only its kind is a plan: the rest is written later.
  assert.deepEqual(planOf({ kind: "slides" }), { kind: "slides", hook: "", script: [], slides: [], sound: "" });
});

test("what is not one of the three kinds is no plan", () => {
  for (const given of [null, undefined, "talk", [], {}, { kind: "reel", hook: "A hook" }, { kind: "", script: [{ say: "x" }] }]) assert.equal(planOf(given), null);
});

test("a plan has its limits: 200 letters of hook, 12 lines of script, 35 slides", () => {
  const plan = planOf({ kind: "slides", hook: "é".repeat(300), script: Array.from({ length: 20 }, () => ({ time: "t".repeat(40), say: "s".repeat(400), show: "w".repeat(300) })), slides: Array.from({ length: 40 }, (_, i) => `Slide ${i + 1} ${"x".repeat(300)}`), sound: "o".repeat(300) });
  assert.deepEqual([[...plan.hook].length, plan.script.length, [...plan.script[0].time].length, [...plan.script[0].say].length, [...plan.script[0].show].length, plan.slides.length, [...plan.slides[0]].length, [...plan.sound].length], [200, 12, 20, 300, 200, 35, 200, 200]);
});

test("what a plan still needs: a script and your clip, a script and its video, or the slides and their pictures", () => {
  const talk = planOf({ kind: "talk", hook: "A hook", script: [{ say: "Say it" }] });
  assert.deepEqual(planNeeds(talk, []), [{ what: "Script", ok: true }, { what: "Your clip", ok: false }]);
  assert.deepEqual(planNeeds(talk, VIDEO), [{ what: "Script", ok: true }, { what: "Your clip", ok: true }]);
  assert.deepEqual(planNeeds(planOf({ kind: "talk" }), pictures(1)), [{ what: "Script", ok: false }, { what: "Your clip", ok: false }], "a picture is not a clip");
  assert.deepEqual(planNeeds(planOf({ kind: "voice", script: [{ show: "Only something to see" }] }), []), [{ what: "Script", ok: true }, { what: "Video", ok: false }]);
  const slides = planOf({ kind: "slides", slides: ["One", "Two", "Three"] });
  assert.deepEqual(planNeeds(slides, []), [{ what: "Slides", ok: true }, { what: "Pictures", ok: false }]);
  assert.deepEqual(planNeeds(slides, pictures(2)), [{ what: "Slides", ok: true }, { what: "Pictures: 2 of 3", ok: false }]);
  assert.deepEqual(planNeeds(slides, pictures(3)), [{ what: "Slides", ok: true }, { what: "Pictures", ok: true }]);
  assert.deepEqual(planNeeds(planOf({ kind: "slides" }), pictures(1)), [{ what: "Slides", ok: false }, { what: "Pictures", ok: true }]);
  assert.deepEqual(planNeeds(null, VIDEO), []);
});

test("a plan says its kind in a few words, and what it waits for in one calm sentence", () => {
  assert.deepEqual([planLine(planOf({ kind: "talk" })), planLine(planOf({ kind: "voice" })), planLine(planOf({ kind: "slides" })), planLine(planOf({ kind: "slides", slides: ["One", "Two"] })), planLine(null)], ["Talking head", "Voiceover", "Slides", "Slides · 2", ""]);
  const script = [{ say: "Say it" }];
  assert.equal(planWaits(planOf({ kind: "talk", script }), []), "The script is ready. It needs your clip before it can go out.");
  assert.equal(planWaits(planOf({ kind: "talk" }), []), "It needs your clip before it can go out.");
  assert.equal(planWaits(planOf({ kind: "voice", script }), []), "The script is ready. It needs its video before it can go out.");
  assert.equal(planWaits(planOf({ kind: "slides", slides: ["One"] }), []), "The slides are written. They need their pictures before it can go out.");
  assert.equal(planWaits(planOf({ kind: "slides" }), []), "It needs its pictures before it can go out.");
  // With something to post it waits for nothing: TikTok takes a clip without a script.
  assert.equal(planWaits(planOf({ kind: "talk" }), VIDEO), "");
  assert.equal(planWaits(planOf({ kind: "slides", slides: ["One", "Two"] }), pictures(1)), "");
  assert.equal(planWaits(null, []), "");
});
