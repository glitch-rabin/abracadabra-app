// The slide maker: a TikTok carousel made of slides in the person's template, drawn by the app (web/slides.js).
// The rules are in web/slide-rules.js, and the page, the server and the agents' door all go by them:
// - what a slide is: a cover, a point or the outro, each with its own parts
// - how much a slide holds
// - the key that says whether a slide's drawing is still the slide as it is now
// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { SLIDE_KINDS, SLIDE_MOST, LOOK, slideOf, slideKey, madeOf } from "../../web/slide-rules.js";
import { planOf, planNeeds, planLine, planWaits } from "../../web/socials-rules.js";

test("there are three kinds: the cover, a point, the outro", () => {
  assert.deepEqual(
    Object.entries(SLIDE_KINDS).map(([id, kind]) => [id, kind.name]),
    [
      ["cover", "Cover"],
      ["point", "Point"],
      ["outro", "Outro"],
    ],
  );
  assert.equal(SLIDE_MOST.pictures, 4);
  assert.equal(typeof LOOK, "number");
});

test("a cover keeps its photo and its three lines, each one line", () => {
  assert.deepEqual(slideOf({ kind: "cover", top: "  best AI\n image ", title: " GENERATORS ", words: "in 2026", prompt: "dropped", after: "dropped", pictures: ["studio/cover.png", "studio/second.png"], drawn: { file: "x.jpg", key: "k" } }), {
    kind: "cover",
    top: "best AI image",
    title: "GENERATORS",
    words: "in 2026",
    pictures: [{ file: "studio/cover.png" }],
  });
});

test("a point keeps its title, words, prompt box, up to four pictures with labels, and words under them", () => {
  const point = slideOf({
    kind: "point",
    title: "the mistake\neveryone makes",
    words: "**WHY:** stills that look shot\r\non a real location.\n\n\n\nwith a real lens.",
    prompt: "Camera:   slow push-in.\nLight: the monitor.",
    after: "**BEST FOR:** film stills.",
    top: "dropped",
    pictures: [{ file: "a.png", label: " beat 1 " }, "b.png", { file: " c.png ", project: "p1" }, { file: "d.png" }, { file: "e.png" }, { label: "no file" }],
  });
  assert.deepEqual(point, {
    kind: "point",
    title: "the mistake\neveryone makes",
    words: "**WHY:** stills that look shot\non a real location.\n\nwith a real lens.",
    prompt: "Camera: slow push-in.\nLight: the monitor.",
    after: "**BEST FOR:** film stills.",
    pictures: [{ file: "a.png", label: "beat 1" }, { file: "b.png" }, { project: "p1", file: "c.png" }, { file: "d.png" }],
  });
});

test("the outro is a picture and nothing else; an empty point is a slide too; anything else is no slide", () => {
  assert.deepEqual(slideOf({ kind: "outro", title: "dropped", picture: "refs/outro.jpg" }), { kind: "outro", pictures: [{ file: "refs/outro.jpg" }] });
  assert.deepEqual(slideOf({ kind: "outro" }), { kind: "outro" });
  assert.deepEqual(slideOf({}), { kind: "point" });
  // A kind the template does not know is a point.
  assert.deepEqual(slideOf({ kind: "text", title: "Hi" }), { kind: "point", title: "Hi" });
  for (const nothing of [null, undefined, [], 7, true]) assert.equal(slideOf(nothing), null);
});

test("each part holds so much and no more", () => {
  const slide = slideOf({ kind: "point", title: "t".repeat(500), words: "w".repeat(2000), prompt: "p".repeat(2000), after: "a".repeat(2000), pictures: [{ file: "x.png", label: "l".repeat(200) }] });
  assert.equal(slide.title.length, SLIDE_MOST.title);
  assert.equal(slide.words.length, SLIDE_MOST.words);
  assert.equal(slide.prompt.length, SLIDE_MOST.prompt);
  assert.equal(slide.after.length, SLIDE_MOST.after);
  assert.equal(slide.pictures[0].label.length, SLIDE_MOST.label);
  assert.equal(slideOf({ kind: "cover", top: "t".repeat(500) }).top.length, SLIDE_MOST.top);
});

test("a slide's key is the same for the same slide, and changes with its words, its pictures and the template", () => {
  const point = slideOf({ kind: "point", title: "one desk", words: "every model", pictures: ["a.png"] });
  const look = { tag: "@buildwithsam" };
  const key = slideKey(point, look);
  assert.match(key, /^[0-9a-f]{12}$/);
  assert.equal(slideKey({ ...point, drawn: { file: "x", key: "y" } }, look), key, "its drawing is no part of it");
  assert.equal(slideKey(slideOf({ ...point }), { ...look }), key);
  assert.notEqual(slideKey({ ...point, words: "every model I pay for" }, look), key);
  assert.notEqual(slideKey({ ...point, pictures: [{ file: "b.png" }] }, look), key);
  assert.notEqual(slideKey({ ...point, pictures: [{ file: "a.png", label: "made with x" }] }, look), key);
  assert.notEqual(slideKey(point, { tag: "@someone" }), key, "a point shows the tag");
  // The cover shows no tag; the outro without a picture of its own shows the saved one.
  const cover = slideOf({ kind: "cover", title: "6 AI AGENTS" });
  assert.equal(slideKey(cover, { tag: "@a" }), slideKey(cover, { tag: "@b" }));
  const outro = slideOf({ kind: "outro" });
  assert.notEqual(slideKey(outro, { outro: { project: "p", file: "refs/one.jpg" } }), slideKey(outro, { outro: { project: "p", file: "refs/two.jpg" } }));
  const own = slideOf({ kind: "outro", picture: { project: "p", file: "refs/mine.jpg" } });
  assert.equal(slideKey(own, { outro: { project: "p", file: "refs/one.jpg" } }), slideKey(own, { outro: { project: "p", file: "refs/two.jpg" } }));
});

test("a plan's slides are lines of words or made slides, never both: one made slide makes the lines points", () => {
  assert.deepEqual(planOf({ kind: "slides", slides: ["One", "Two"] }).slides, ["One", "Two"], "an old plan keeps its lines");
  const made = planOf({ kind: "slides", slides: [{ kind: "cover", title: "SEEDANCE 2.5", picture: "c.png" }, "why yours look like AI", { kind: "outro" }, null] });
  assert.deepEqual(made.slides, [{ kind: "cover", title: "SEEDANCE 2.5", pictures: [{ file: "c.png" }] }, { kind: "point", words: "why yours look like AI" }, { kind: "outro" }]);
  assert.equal(madeOf(made), true);
  assert.equal(madeOf(planOf({ kind: "slides", slides: ["One"] })), false);
  assert.equal(madeOf(planOf({ kind: "slides", slides: [] })), false, "a slides plan with nothing in it is not made: pictures added by hand stay");
  assert.equal(madeOf(planOf({ kind: "talk", slides: [{ kind: "cover" }] })), false, "only slides are made");
  assert.equal(madeOf(null), false);
  assert.equal(planOf({ kind: "slides", slides: Array.from({ length: 50 }, () => ({ kind: "point" })) }).slides.length, 35);
  assert.equal(planLine(made), "Slides · 3");
});

test("a made plan needs each slide drawn as it is now, and says which slide is too full", () => {
  const drawn = (over = false) => ({ file: "socials/x/01.jpg", key: "k", over, fresh: true });
  const plan = planOf({ kind: "slides", slides: [{ kind: "cover" }, { kind: "point" }, { kind: "outro" }] });
  assert.deepEqual(planNeeds(plan, []), [
    { what: "Slides", ok: true },
    { what: "Pictures: 0 of 3", ok: false },
  ]);
  assert.equal(planWaits(plan, []), "The slides are being drawn in your template.");
  plan.slides[0].drawn = drawn();
  plan.slides[1].drawn = { ...drawn(true), fresh: false }; // its words changed since: not drawn as it is now
  assert.deepEqual(planNeeds(plan, [{ kind: "picture" }, { kind: "picture" }]), [
    { what: "Slides", ok: true },
    { what: "Pictures: 1 of 3", ok: false },
  ]);
  plan.slides[1].drawn = drawn(true);
  plan.slides[2].drawn = drawn();
  assert.deepEqual(planNeeds(plan, [{ kind: "picture" }, { kind: "picture" }, { kind: "picture" }]), [
    { what: "Slides", ok: true },
    { what: "Pictures", ok: true },
    { what: "Slide 2 is too full", ok: false },
  ]);
  assert.equal(planWaits(plan, [{ kind: "picture" }]), "");
});
