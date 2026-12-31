// The Socials tab on the server (server/socials.mjs): what you want to post, to which of your accounts, and how
// each post stands. It goes out through Zernio, with your own Zernio key.
// - Nothing is posted until you say so: a draft stays a draft, and only the app's own page can post.
// - A post goes to each account on its own: one network failing does not stop the others.
// - A time to post at is kept at Zernio, so the post goes out with the Mac asleep. It can be taken back.
// - An account is connected on the network's own page, through Zernio; the browser comes back to this server.
// - TikTok takes no post until you looked at it and agreed to its terms.
// Checked on a private server against a stand-in for Zernio on this Mac: nothing goes online, nothing is posted.
// Run with: npm test
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startServer, fakeKeychain, listen, png } from "./helpers.mjs";
import { fakeZernio, CREATOR, TRACKS } from "./fake-zernio.mjs";
import { Socials } from "../socials.mjs";

const KEY = "stand-in-key-0001";
const X = "1001";
const LINKEDIN = "1002";
const TIKTOK = "1003";
const INSTAGRAM = "1004";
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
let zernio;
let s;

before(async () => {
  zernio = await fakeZernio({ key: KEY });
  // (What TikTok says about an account is asked for each time here, and a lost answer is asked for again at once.)
  s = await startServer({ config: { socials: { base: zernio.base, pollMs: 30, leadMs: 300, giveUpMs: 1500, creatorMs: 0, againMs: 20 } }, env: { ZERNIO_API_KEY: KEY } });
});
after(async () => {
  await s?.stop();
  zernio?.stop();
});
beforeEach(() => {
  Object.assign(zernio.control, { key: KEY, hold: false, busy: false, down: false, noFiles: false, steps: 1, failFor: {}, refuse: {}, pay: {}, lateAddress: false, tracks: TRACKS, noMusic: "", creator: { ...CREATOR }, lose: 0 });
  zernio.calls.length = 0;
  zernio.uploads.length = 0;
});

const about = async () => (await s.get("/api/socials")).body;
const postOf = async (id) => (await about()).posts.find((post) => post.id === id);
const draft = async (fields) => (await s.post("/api/socials-posts", fields)).body;
/** Wait until a post reads as wanted, then give it back. */
async function until(id, good, ms = 5000) {
  for (const from = Date.now(); Date.now() - from < ms; ) {
    const post = await postOf(id);
    if (post && good(post)) return post;
    await sleep(25);
  }
  throw new Error(`the post did not get there in time: ${JSON.stringify(await postOf(id))}`);
}
const states = (post) => post.targets.map((target) => `${target.network}: ${target.state}`);
const ordered = () => zernio.calls.filter((call) => call.method === "POST" && call.path === "/api/v1/posts").map((call) => call.body);
/** A file inside a project of its own, as a picture or a clip made there would be. */
async function fileIn(name, bytes = png(8, 6)) {
  const project = (await s.post("/api/projects", { name: `Socials ${Math.random().toString(36).slice(2, 7)}` })).body;
  const up = await fetch(`${s.base}/api/projects/${project.id}/refs`, { method: "POST", headers: { "Content-Type": "application/octet-stream", "X-File-Name": encodeURIComponent(name), Cookie: s.pass }, body: bytes }).then((res) => res.json());
  return { project: project.id, file: up.file };
}

test("with no key the tab says the one step it needs, and Zernio is asked nothing", async () => {
  const own = await startServer({ config: { socials: { base: zernio.base } } });
  try {
    const said = (await own.get("/api/socials")).body;
    assert.deepEqual({ state: said.state, accounts: said.accounts, posts: said.posts }, { state: "key", accounts: [], posts: [] });
    // A draft can be written all the same. Posting it says what is missing.
    const made = (await own.post("/api/socials-posts", { text: "Written before the key" })).body;
    const sent = await own.post(`/api/socials-posts/${made.id}/send`);
    assert.deepEqual([sent.status, sent.body.error], [400, "Add your posting key first. The Socials tab shows the one step for it."]);
    assert.deepEqual(zernio.calls, []);
  } finally {
    await own.stop();
  }
});

test("with a key it is ready: your accounts on the four networks, and what else is connected at Zernio", async () => {
  const said = await about();
  assert.equal(said.state, "ready");
  assert.deepEqual(said.accounts.map((account) => [account.id, account.network, account.name, account.handle]), [
    [X, "x", "Sam", "sam_builds"],
    [LINKEDIN, "linkedin", "Sam N.", ""],
    [TIKTOK, "tiktok", "North Wind", "northwind"],
    [INSTAGRAM, "instagram", "North Wind", "northwind.studio"],
  ]);
  assert.deepEqual(said.more, ["threads"]);
  assert.deepEqual(said.networks.map((net) => [net.id, net.name, net.most, net.media]), [["x", "X", 280, false], ["linkedin", "LinkedIn", 3000, false], ["tiktok", "TikTok", 2200, true], ["instagram", "Instagram", 2200, true]]);
});

test("a draft is kept as you wrote it, can be changed, and is still there after a restart", async () => {
  const made = await draft({ text: "A first go", to: [X, LINKEDIN] });
  assert.deepEqual({ text: made.text, to: made.to, where: made.where, by: made.by, targets: made.targets, problems: made.problems }, { text: "A first go", to: [X, LINKEDIN], where: "draft", by: "you", targets: [], problems: [] });
  const changed = (await s.post(`/api/socials-posts/${made.id}`, { text: "A second go", to: [X] })).body;
  assert.deepEqual([changed.id, changed.text, changed.to], [made.id, "A second go", [X]]);
  await s.restart();
  const kept = await postOf(made.id);
  assert.deepEqual([kept.text, kept.to, kept.where], ["A second go", [X], "draft"]);
  assert.deepEqual(ordered(), [], "writing and changing a draft posts nothing");
});

test("a draft says which network it is written for, also before an account is there; an agent's draft keeps its own", async () => {
  // Your own draft: the network whose tab it was written in. It stays over a change, and a made-up one is not taken.
  const mine = await draft({ text: "For X, before X is connected", for: "x" });
  assert.deepEqual([mine.for, mine.to], ["x", []]);
  assert.equal((await s.post(`/api/socials-posts/${mine.id}`, { text: "Still for X" })).body.for, "x");
  assert.equal((await s.post(`/api/socials-posts/${mine.id}`, { text: "Now for LinkedIn", for: "linkedin" })).body.for, "linkedin");
  assert.equal((await draft({ text: "For nowhere", for: "myspace" })).for, undefined);
  assert.equal((await draft({ text: "No network said" })).for, undefined);
  // What failed is drafted again for a network it still has to reach.
  zernio.control.failFor = { [LINKEDIN]: "The account needs to be connected again" };
  const both = await draft({ text: "To two, written for X", to: [X, LINKEDIN], for: "x" });
  await s.post(`/api/socials-posts/${both.id}/send`);
  await until(both.id, (post) => post.targets.every((target) => ["published", "failed"].includes(target.state)));
  const again = (await s.post(`/api/socials-posts/${both.id}/again`)).body;
  assert.deepEqual([again.to, again.for], [[LINKEDIN], "linkedin"]);
});

test("a draft can carry a plan: the kind of TikTok it is, the hook, a script or slides, a sound idea. It is kept clean, stays over a change, and can be taken off", async () => {
  const made = await draft({ text: "Caption", for: "tiktok", plan: { kind: "talk", hook: "  3 AIs argued about my launch plan.  ", script: [{ time: "0-2 s", say: "Hook to camera", show: "Text: 3 AIs" }, { say: "" }, "not a line", { time: "2-20 s", say: "Two agreed.", more: "dropped" }], slides: ["kept for later"], sound: "slow sound", junk: 1 } });
  const plan = { kind: "talk", hook: "3 AIs argued about my launch plan.", script: [{ time: "0-2 s", say: "Hook to camera", show: "Text: 3 AIs" }, { time: "2-20 s", say: "Two agreed.", show: "" }], slides: ["kept for later"], sound: "slow sound" };
  assert.deepEqual(made.plan, plan);
  // Changing the words leaves the plan as it is, also over a restart; a new plan takes its place; null takes it off.
  assert.deepEqual((await s.post(`/api/socials-posts/${made.id}`, { text: "Caption, again" })).body.plan, plan);
  await s.restart();
  assert.deepEqual((await postOf(made.id)).plan, plan);
  const slides = (await s.post(`/api/socials-posts/${made.id}`, { plan: { kind: "slides", slides: ["One", " ", "Two"] } })).body;
  assert.deepEqual([slides.plan, slides.text], [{ kind: "slides", hook: "", script: [], slides: ["One", "Two"], sound: "" }, "Caption, again"]);
  assert.equal((await s.post(`/api/socials-posts/${made.id}`, { plan: null })).body.plan, undefined);
  // What is none of the three kinds is no plan, and a draft without one says nothing about it.
  assert.equal((await draft({ text: "x", plan: { kind: "reel", hook: "h" } })).plan, undefined);
  assert.equal(Object.hasOwn(await draft({ text: "Just words" }), "plan"), false);
  assert.deepEqual(ordered(), [], "a plan posts nothing");
});

test("a draft says what is in the way, network by network", async () => {
  const shot = await fileIn("kite.webp");
  const long = await draft({ text: "x".repeat(300), to: [X, LINKEDIN, INSTAGRAM] });
  assert.deepEqual(long.problems, [
    { account: X, network: "x", words: "20 letters too long for X: it takes 280." },
    { account: INSTAGRAM, network: "instagram", words: "Instagram takes no post without a picture or a video." },
  ]);
  const picture = await draft({ text: "A kite", to: [TIKTOK, INSTAGRAM], media: [shot] });
  assert.deepEqual(picture.problems, [{ account: INSTAGRAM, network: "instagram", words: "Instagram takes no WebP pictures: use a JPEG or a PNG." }]);
  // TikTok: a video from an app goes to everyone, and the AI label goes on videos. Its inbox takes both.
  const clip = await fileIn("clip.mp4", Buffer.from("not really a film"));
  const hidden = await draft({ text: "Only for me", to: [TIKTOK], media: [clip], options: { tiktok: { privacy: "SELF_ONLY" } } });
  assert.deepEqual(hidden.problems, [{ account: TIKTOK, network: "tiktok", words: "TikTok takes a video from an app for everyone only. Pick Everyone, or send it to your TikTok inbox." }]);
  const labelled = await draft({ text: "Made with AI", to: [TIKTOK], media: [await fileIn("frame.jpg")], options: { tiktok: { ai: true } } });
  assert.deepEqual(labelled.problems, [{ account: TIKTOK, network: "tiktok", words: "TikTok takes the Made with AI label on videos only. Send the pictures to your TikTok inbox and set it there." }]);
  assert.deepEqual((await draft({ text: "Only for me", to: [TIKTOK], media: [clip], options: { tiktok: { privacy: "SELF_ONLY", inbox: true } } })).problems, []);
  assert.deepEqual((await draft({ text: "", to: [X] })).problems, [{ account: "", network: "", words: "Write something, or add a picture or a video." }]);
  assert.deepEqual((await draft({ text: "To nobody" })).problems, [{ account: "", network: "", words: "Pick at least one account to post to." }]);
});

test("nothing goes out while something is in the way", async () => {
  const made = await draft({ text: "x".repeat(281), to: [X, LINKEDIN] });
  const sent = await s.post(`/api/socials-posts/${made.id}/send`);
  assert.deepEqual([sent.status, sent.body.error], [400, "Not posted. 1 letter too long for X: it takes 280."]);
  assert.deepEqual(ordered(), []);
  assert.equal((await postOf(made.id)).where, "draft");
});

test("Post sends one post to each account, and says how each one stands until it is out", async () => {
  const live = listen(s);
  try {
    const made = await draft({ text: "Out it goes", to: [X, LINKEDIN] });
    const sent = (await s.post(`/api/socials-posts/${made.id}/send`)).body;
    assert.equal(sent.where, "posted");
    const out = await until(made.id, (post) => post.targets.every((target) => target.state === "published"));
    assert.deepEqual(out.targets.map((target) => [target.account, target.network, target.name, target.state, /^https:\/\/social\.example\/(twitter|linkedin)\/post-\d+$/.test(target.url)]), [
      [X, "x", "Sam", "published", true],
      [LINKEDIN, "linkedin", "Sam N.", "published", true],
    ]);
    assert.deepEqual(ordered().map((body) => [body.platforms, body.content, body.publishNow, body.scheduledFor]), [
      [[{ platform: "twitter", accountId: X }], "Out it goes", true, undefined],
      [[{ platform: "linkedin", accountId: LINKEDIN }], "Out it goes", true, undefined],
    ]);
    // The page is told as it happens.
    const told = live.heard().filter((event) => event.type === "socials" && event.data.id === made.id).map((event) => states(event.data).join(", "));
    assert.ok(told.includes("x: sending, linkedin: sending"), `the page heard that it is on its way: ${JSON.stringify(told)}`);
    assert.equal(told.at(-1), "x: published, linkedin: published");
    // It cannot be sent a second time.
    const again = await s.post(`/api/socials-posts/${made.id}/send`);
    assert.deepEqual([again.status, again.body.error], [409, "That one is not a draft any more."]);
    assert.equal(ordered().length, 2);
  } finally {
    live.stop();
  }
});

test("a picture is handed to Zernio once, and its address goes into each post; TikTok hears what you picked for it", async () => {
  const shot = await fileIn("harbour.jpg");
  const made = await draft({ text: "A harbour", to: [X, TIKTOK, INSTAGRAM], media: [shot], options: { tiktok: { privacy: "MUTUAL_FOLLOW_FRIENDS", comment: true } } });
  assert.deepEqual(made.media.map((item) => [item.project, item.name, item.kind]), [[shot.project, "harbour.jpg", "picture"]]);
  await s.post(`/api/socials-posts/${made.id}/send`, { agreed: true });
  await until(made.id, (post) => post.targets.every((target) => target.state === "published"));
  assert.deepEqual(zernio.uploads.map((upload) => [upload.name, upload.type]), [["harbour.jpg", "image/jpeg"]]);
  const bodies = ordered();
  assert.equal(bodies.length, 3);
  const address = bodies[0].mediaItems[0].url;
  assert.match(address, /\/media\/\d+\/harbour\.jpg$/);
  assert.ok(bodies.every((body) => body.mediaItems.length === 1 && body.mediaItems[0].url === address && body.mediaItems[0].type === "image"));
  const tiktok = bodies.find((body) => body.platforms[0].platform === "tiktok").tiktokSettings;
  assert.deepEqual(tiktok, { privacy_level: "MUTUAL_FOLLOW_FRIENDS", allow_comment: true, media_type: "photo", description: "A harbour", content_preview_confirmed: true, express_consent_given: true });
  assert.ok(bodies.filter((body) => body.platforms[0].platform !== "tiktok").every((body) => body.tiktokSettings === undefined));
});

test("TikTok's own choices are kept with the draft, clean: the cover's frame, the sound, the track and what happens to the clip's own sound. What is not set is not there", async () => {
  const BASE = { privacy: "", ai: false, comment: false, duet: false, stitch: false, inbox: false };
  const set = await draft({ text: "A clip", to: [TIKTOK], options: { tiktok: { cover: 2400.7, sound: "track", track: { id: "7312345678901234567", name: "Paper Planes at Night", artist: "Lena Mori", junk: 1 }, own: "mute" } } });
  assert.deepEqual(set.options.tiktok, { ...BASE, cover: 2401, sound: "track", track: { id: "7312345678901234567", name: "Paper Planes at Night", artist: "Lena Mori" }, own: "mute" });
  // They stay over a change of the words.
  assert.deepEqual((await s.post(`/api/socials-posts/${set.id}`, { text: "A clip, again" })).body.options.tiktok.track, { id: "7312345678901234567", name: "Paper Planes at Night", artist: "Lena Mori" });
  // Music of TikTok's own choice; the clip's own sound is kept unless you say otherwise; a frame at the very start counts.
  assert.deepEqual((await draft({ text: "Slides", to: [TIKTOK], options: { tiktok: { sound: "auto", own: "mute", cover: 0 } } })).options.tiktok, { ...BASE, cover: 0, sound: "auto" });
  // What is no choice is not kept: a frame before the start or past ten minutes, a sound that is none, a track without its id.
  for (const tiktok of [{ cover: -5 }, { cover: 600_001 }, { cover: "soon" }, { sound: "loud" }, { sound: "track" }, { sound: "track", track: { name: "No id" } }, { track: { id: "7312345678901234567" } }, { own: "mute" }]) assert.deepEqual((await draft({ text: "x", to: [TIKTOK], options: { tiktok } })).options.tiktok, BASE, JSON.stringify(tiktok));
});

test("Post hands TikTok the sound you picked: a track under the clip's own sound, with the cover's frame; for pictures, music of TikTok's own choice", async () => {
  const clip = await fileIn("clip.mp4", Buffer.from("not really a film"));
  const video = await draft({ text: "With a track", to: [TIKTOK], media: [clip], options: { tiktok: { privacy: "PUBLIC_TO_EVERYONE", cover: 1500, sound: "track", track: { id: "7312345678901234567", name: "Paper Planes at Night", artist: "Lena Mori" } } } });
  assert.equal((await s.post(`/api/socials-posts/${video.id}/send`, { agreed: true })).status, 200);
  await until(video.id, (post) => post.targets[0].state === "published");
  const told = ordered().at(-1).tiktokSettings;
  assert.deepEqual([told.video_cover_timestamp_ms, told.musicSoundInfo, told.videoOriginalSoundVolume], [1500, { musicSoundId: "7312345678901234567", musicSoundVolume: 30 }, 100]);
  const shot = await fileIn("slide.jpg");
  const slides = await draft({ text: "With music", to: [TIKTOK], media: [shot], options: { tiktok: { privacy: "PUBLIC_TO_EVERYONE", sound: "auto" } } });
  assert.equal((await s.post(`/api/socials-posts/${slides.id}/send`, { agreed: true })).status, 200);
  await until(slides.id, (post) => post.targets[0].state === "published");
  assert.deepEqual([ordered().at(-1).tiktokSettings.auto_add_music, ordered().at(-1).tiktokSettings.musicSoundInfo], [true, undefined]);
});

test("TikTok takes up to 35 pictures in one post; the other networks keep their own limit, and say so", async () => {
  // Thirty-six pictures in one project.
  const project = (await s.post("/api/projects", { name: "Many slides" })).body;
  const shots = [];
  for (let i = 1; i <= 36; i++) {
    const up = await fetch(`${s.base}/api/projects/${project.id}/refs`, { method: "POST", headers: { "Content-Type": "application/octet-stream", "X-File-Name": `slide-${i}.png`, Cookie: s.pass }, body: png(8, 6, [i * 7, 90, 160]) }).then((res) => res.json());
    shots.push({ project: project.id, file: up.file });
  }
  const many = await draft({ text: "Thirty-five slides", to: [TIKTOK], media: shots.slice(0, 35) });
  assert.deepEqual([many.media.length, many.problems], [35, []]);
  const tooMany = await s.post("/api/socials-posts", { text: "Thirty-six", to: [TIKTOK], media: shots });
  assert.deepEqual([tooMany.status, tooMany.body.error], [400, "A post takes up to 35 pictures."]);
  // The same eleven pictures to the others: each says its own limit.
  const eleven = await draft({ text: "Eleven", to: [X, LINKEDIN, TIKTOK, INSTAGRAM], media: shots.slice(0, 11) });
  assert.deepEqual(eleven.problems.map((problem) => [problem.network, problem.words]), [["x", "X takes up to 4 pictures in one post."], ["linkedin", "LinkedIn takes up to 10 pictures in one post."], ["instagram", "Instagram takes up to 10 pictures in one post."]]);
});

test("who can watch a TikTok is your pick: a draft has none until you picked, a post from here waits for it, and your TikTok inbox does not ask", async () => {
  const shot = await fileIn("slide-1.jpg");
  const made = await draft({ text: "Slides", to: [TIKTOK], media: [shot] });
  assert.equal(made.options.tiktok.privacy, "");
  // It is no fault of the draft: nothing is said to be in the way.
  assert.deepEqual(made.problems, []);
  const held = await s.post(`/api/socials-posts/${made.id}/send`, { agreed: true });
  assert.deepEqual([held.status, held.body.error], [400, "Not posted. Pick who can watch it on TikTok."]);
  const later = await s.post(`/api/socials-posts/${made.id}/send`, { agreed: true, when: new Date(Date.now() + 3_600_000).toISOString() });
  assert.deepEqual([later.status, later.body.error], [400, "Not scheduled. Pick who can watch it on TikTok."]);
  assert.deepEqual(ordered(), []);
  // What is none of TikTok's choices is no pick.
  assert.equal((await draft({ text: "x", to: [TIKTOK], options: { tiktok: { privacy: "EVERYBODY" } } })).options.tiktok.privacy, "");
  // Your TikTok inbox: who can watch it is picked in the TikTok app, so nothing is asked here.
  const inbox = await draft({ text: "Slides", to: [TIKTOK], media: [shot], options: { tiktok: { inbox: true } } });
  assert.equal((await s.post(`/api/socials-posts/${inbox.id}/send`, { agreed: true })).status, 200);
  await until(inbox.id, (post) => post.targets[0].state === "inbox");
  assert.deepEqual([ordered().at(-1).tiktokSettings.privacy_level, ordered().at(-1).tiktokSettings.draft], ["SELF_ONLY", true]);
  // Picked: it goes out, as picked.
  await s.post(`/api/socials-posts/${made.id}`, { options: { tiktok: { privacy: "MUTUAL_FOLLOW_FRIENDS" } } });
  assert.equal((await s.post(`/api/socials-posts/${made.id}/send`, { agreed: true })).status, 200);
  await until(made.id, (post) => post.targets[0].state === "published");
  assert.equal(ordered().at(-1).tiktokSettings.privacy_level, "MUTUAL_FOLLOW_FRIENDS");
});

test("what TikTok says an account may do is read for the editor, pictures and a video each on their own, and kept for a minute", async () => {
  const own = await startServer({ config: { socials: { base: zernio.base } }, env: { ZERNIO_API_KEY: KEY } });
  try {
    const asked = () => zernio.calls.filter((call) => call.path.endsWith("/tiktok/creator-info")).map((call) => call.query.mediaType);
    zernio.control.creator.nickname = "Sam";
    const photo = await own.get(`/api/socials-creator?account=${TIKTOK}&kind=photo`);
    assert.deepEqual([photo.status, photo.body], [200, { account: TIKTOK, kind: "photo", name: "Sam", more: true, seenBy: ["PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS", "SELF_ONLY"], comment: true, duet: false, stitch: false, longest: 600, promo: ["brand", "paid"] }]);
    // Asked again a moment later: TikTok is not asked again. A video is another question.
    await own.get(`/api/socials-creator?account=${TIKTOK}`);
    assert.deepEqual(asked(), ["photo"]);
    const video = (await own.get(`/api/socials-creator?account=${TIKTOK}&kind=video`)).body;
    assert.deepEqual([video.kind, video.duet, video.stitch], ["video", true, true]);
    assert.deepEqual(asked(), ["photo", "video"]);
    // Without an account, or with one that is not a TikTok account of yours: said, and nothing is asked.
    for (const account of ["", X, "no-such-account"]) {
      const none = await own.get(`/api/socials-creator?account=${account}`);
      assert.deepEqual([none.status, none.body.error], [400, "Pick one of your TikTok accounts."]);
    }
    assert.deepEqual(asked(), ["photo", "video"]);
  } finally {
    await own.stop();
  }
});

test("a post goes out only as TikTok lets the account: an account that is full, or a choice TikTok does not offer it, stops the post before anything is handed over", async () => {
  const shot = await fileIn("slide-2.jpg");
  const made = await draft({ text: "One more", to: [TIKTOK], media: [shot], options: { tiktok: { privacy: "PUBLIC_TO_EVERYONE" } } });
  zernio.control.creator.canPostMore = false;
  const full = await s.post(`/api/socials-posts/${made.id}/send`, { agreed: true });
  assert.deepEqual([full.status, full.body.error], [400, "Not posted. TikTok takes no more posts from this account right now. Try again later, or post in the TikTok app."]);
  // A private account: TikTok has no "Everyone" for it.
  Object.assign(zernio.control.creator, { canPostMore: true, privacyLevels: ["FOLLOWER_OF_CREATOR", "MUTUAL_FOLLOW_FRIENDS", "SELF_ONLY"] });
  const closed = await s.post(`/api/socials-posts/${made.id}/send`, { agreed: true });
  assert.deepEqual([closed.status, closed.body.error], [400, "Not posted. TikTok does not offer “Everyone” for this account. Pick who can watch it again."]);
  assert.deepEqual([ordered(), zernio.uploads.length], [[], 0]);
  assert.equal((await postOf(made.id)).where, "draft");
  // Followers is one of its choices.
  await s.post(`/api/socials-posts/${made.id}`, { options: { tiktok: { privacy: "FOLLOWER_OF_CREATOR" } } });
  assert.equal((await s.post(`/api/socials-posts/${made.id}/send`, { agreed: true })).status, 200);
  await until(made.id, (post) => post.targets[0].state === "published");
  // When TikTok cannot be asked, the post is not held for that: Zernio says what it does not take.
  zernio.control.creator = null;
  const unasked = await draft({ text: "Not asked", to: [TIKTOK], media: [shot], options: { tiktok: { privacy: "PUBLIC_TO_EVERYONE" } } });
  assert.equal((await s.post(`/api/socials-posts/${unasked.id}/send`, { agreed: true })).status, 200);
  await until(unasked.id, (post) => ["published", "failed"].includes(post.targets[0].state));
});

test("slides have a title of their own, and a post can say that it promotes something: both are kept with the draft, clean, and TikTok hears them", async () => {
  const BASE = { privacy: "", ai: false, comment: false, duet: false, stitch: false, inbox: false };
  const shot = await fileIn("slide-3.jpg");
  const set = await draft({ text: "Five tools I use every day #learnai", to: [TIKTOK], media: [shot], options: { tiktok: { privacy: "PUBLIC_TO_EVERYONE", title: "  Five   tools I use  ", promo: "brand" } } });
  assert.deepEqual(set.options.tiktok, { ...BASE, privacy: "PUBLIC_TO_EVERYONE", title: "Five tools I use", promo: "brand" });
  // What is no title and no label is not kept.
  for (const tiktok of [{ promo: "loud" }, { promo: "" }, { title: "   " }, { title: 7 }, { routed: "yes" }, { routed: false }]) assert.deepEqual((await draft({ text: "x", to: [TIKTOK], options: { tiktok } })).options.tiktok, BASE, JSON.stringify(tiktok));
  // The way out you picked for a draft is that draft's own: it is kept as picked (the editor starts other drafts on the way you took last).
  assert.deepEqual((await draft({ text: "x", to: [TIKTOK], options: { tiktok: { inbox: true, routed: true } } })).options.tiktok, { ...BASE, inbox: true, routed: true });
  // A title that is too long is said, and so is branded content that only you could see.
  const long = await draft({ text: "x", to: [TIKTOK], media: [shot], options: { tiktok: { privacy: "PUBLIC_TO_EVERYONE", title: "t".repeat(95) } } });
  assert.deepEqual(long.problems, [{ account: TIKTOK, network: "tiktok", words: "The title is 5 letters too long: TikTok takes 90." }]);
  const hidden = await draft({ text: "x", to: [TIKTOK], media: [shot], options: { tiktok: { privacy: "SELF_ONLY", promo: "paid" } } });
  assert.deepEqual(hidden.problems, [{ account: TIKTOK, network: "tiktok", words: "Branded content cannot be for you only. Pick who else can watch it, or take the label off." }]);
  // The label switched on, and not said yet what it promotes: the post waits for that, and it is no fault.
  const open = await draft({ text: "x", to: [TIKTOK], media: [shot], options: { tiktok: { privacy: "PUBLIC_TO_EVERYONE", promo: "open" } } });
  assert.deepEqual([open.options.tiktok.promo, open.problems], ["open", []]);
  const waits = await s.post(`/api/socials-posts/${open.id}/send`, { agreed: true });
  assert.deepEqual([waits.status, waits.body.error], [400, "Not posted. Say what it promotes: your brand, or branded content."]);
  // Posted: the title is the post's words, the caption its description, and the label goes as TikTok's own.
  assert.equal((await s.post(`/api/socials-posts/${set.id}/send`, { agreed: true })).status, 200);
  await until(set.id, (post) => post.targets[0].state === "published");
  const told = ordered().at(-1);
  assert.deepEqual([told.content, told.tiktokSettings.description, told.tiktokSettings.commercialContentType], ["Five tools I use", "Five tools I use every day #learnai", "brand_organic"]);
});

test("an unacknowledged destination waits for a human check and never resubmits automatically", async () => {
  zernio.control.steps = 0;
  zernio.control.lose = 1;
  const made = await draft({text:"Lost answer",to:[X,LINKEDIN]});
  const route="/api/socials-posts/"+made.id;
  await s.post(route+"/send");
  const out = await until(made.id, post=>post.targets.some(t=>t.state==="unknown") && post.targets.some(t=>t.state==="published"));
  assert.deepEqual(states(out),["x: unknown","linkedin: published"]);
  assert.equal(out.targets[0].error,"The posting service has not said how it went. Look there before you post it again.");
  const calls=zernio.calls.filter(call=>call.method==="POST" && call.path==="/api/v1/posts");
  assert.deepEqual(calls.map(call=>call.body.platforms[0].platform),["twitter","linkedin"]);
  assert.ok(calls[0].idem && calls[1].idem && calls[0].idem!==calls[1].idem);
  for(const path of ["again","send","remove"])assert.equal((await s.post(route+"/"+path)).status,409);
  assert.equal((await s.post(route+"/resolve",{account:X,outcome:"absent"})).status,409);
  const checked=await s.post(route+"/resolve",{account:X,outcome:"published",checked:true});
  assert.equal(checked.status,200);
  assert.deepEqual(states(checked.body),["x: published","linkedin: published"]);
  assert.equal((await s.post(route+"/again")).status,409);
  assert.equal([...zernio.posts.values()].filter(post=>post.body.content==="Lost answer").length,2);
});

test("a file is found by its place inside its project's folder, the way an agent names it", async () => {
  const project = (await s.post("/api/projects", { name: `Socials ${Math.random().toString(36).slice(2, 7)}` })).body;
  const up = await fetch(`${s.base}/api/projects/${project.id}/refs`, { method: "POST", headers: { "Content-Type": "application/octet-stream", "X-File-Name": encodeURIComponent("slide-01.jpg"), Cookie: s.pass }, body: png(8, 6) }).then((res) => res.json());
  assert.ok(up.file.startsWith(`${project.folder}/`), `${up.file} is inside ${project.folder}`);
  const inside = up.file.slice(project.folder.length + 1);
  assert.ok(!inside.startsWith("/") && !inside.startsWith("~"), inside);
  // The same file as by its full place: named from inside the folder, it is the one that is kept.
  const whole = (await s.post("/api/socials-posts", { text: "By its full place", to: [X], media: [{ project: project.id, file: up.file }] })).body.media[0].file;
  const made = await s.post("/api/socials-posts", { text: "By its place in the folder", to: [X], media: [{ project: project.id, file: inside }, { project: project.id, file: `./${inside}` }] });
  assert.equal(made.status, 200);
  assert.deepEqual(made.body.media.map((item) => [item.file, item.name, item.kind]), [[whole, "slide-01.jpg", "picture"], [whole, "slide-01.jpg", "picture"]]);
  // A way out of the folder is still no way.
  const out = await s.post("/api/socials-posts", { text: "Out of the folder", to: [X], media: [{ project: project.id, file: "../../socials.json" }] });
  assert.deepEqual([out.status, out.body.error], [400, "That file is gone, or it is outside its project's folder."]);
});

test("drafts kept before who-can-watch was your own pick lose the preset once: what went out stays as it was", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "abracadabra-check-"));
  const tiktok = { privacy: "PUBLIC_TO_EVERYONE", ai: false, comment: false, duet: false, stitch: false, inbox: false };
  const post = (id, more) => ({ id, text: id, to: [TIKTOK], media: [], options: { tiktok: { ...tiktok } }, by: "claude", when: "", sentAt: "", createdAt: "2026-12-02T10:00:00.000Z", updatedAt: "2026-12-02T10:00:00.000Z", targets: [], ...more });
  fs.writeFileSync(path.join(home, "socials.json"), JSON.stringify({ posts: [post("a draft"), post("out", { targets: [{ account: TIKTOK, network: "tiktok", name: "North Wind", handle: "northwind", id: "p1", state: "published", url: "", error: "", at: 1 }] })], accounts: [], more: [] }));
  const first = new Socials({ home, config: { base: zernio.base }, emit: () => {} });
  try {
    assert.deepEqual([first.posts.get("a draft").options.tiktok.privacy, first.posts.get("out").options.tiktok.privacy], ["", "PUBLIC_TO_EVERYONE"]);
    // A pick made from now on stays, also over the next start.
    await first.save({ options: { tiktok: { privacy: "PUBLIC_TO_EVERYONE" } } }, "a draft");
  } finally {
    first.stop();
  }
  const kept = JSON.parse(fs.readFileSync(path.join(home, "socials.json"), "utf8"));
  assert.equal(kept.rules, 2);
  const second = new Socials({ home, config: { base: zernio.base }, emit: () => {} });
  try {
    assert.equal(second.posts.get("a draft").options.tiktok.privacy, "PUBLIC_TO_EVERYONE");
  } finally {
    second.stop();
  }
});

test("TikTok's trending tracks are read from Zernio for one of your TikTok accounts and a country, and kept for a while", async () => {
  const listed = () => zernio.calls.filter((call) => call.path.endsWith("/tiktok/commercial-music")).map((call) => call.query.countryCode);
  const first = await s.get(`/api/socials-music?account=${TIKTOK}&country=us`);
  assert.equal(first.status, 200);
  assert.deepEqual(first.body.tracks.map((track) => [track.rank, track.name, track.artist, track.seconds, track.id]), [[1, "Paper Planes at Night", "Lena Mori", 15, "7312345678901234567"], [2, "Slow Strings", "The Quiet Hours", 42, "7212345678901234568"], [3, "Lo-fi Keys", "Deskwork", 20, "7312345678901234569"]]);
  assert.deepEqual([first.body.country, first.body.account], ["US", TIKTOK]);
  // Asked again a moment later: Zernio is not asked again. Another country is another list.
  await s.get(`/api/socials-music?account=${TIKTOK}&country=US`);
  assert.deepEqual(listed(), ["US"]);
  await s.get(`/api/socials-music?account=${TIKTOK}&country=de`);
  assert.deepEqual(listed(), ["US", "DE"]);
  // Without an account, or with one that is not a TikTok account of yours: said, and Zernio is not asked.
  for (const account of ["", X, "no-such-account"]) {
    const none = await s.get(`/api/socials-music?account=${account}&country=US`);
    assert.deepEqual([none.status, none.body.error], [400, "Pick one of your TikTok accounts."]);
  }
  assert.deepEqual(listed(), ["US", "DE"]);
  // What TikTok does not hand out is said in Zernio's own words, and asked again the next time.
  zernio.control.noMusic = "Commercial Music Library is only available for accounts connected through TikTok for Business";
  const refused = await s.get(`/api/socials-music?account=${TIKTOK}&country=JP`);
  assert.deepEqual([refused.status, refused.body.error], [422, "The posting service did not take it: Commercial Music Library is only available for accounts connected through TikTok for Business"]);
});

test("TikTok takes no post until you looked at it and agreed to its terms: without your OK nothing is sent", async () => {
  const clip = await fileIn("dance.mp4", Buffer.from("not really a film"));
  const made = await draft({ text: "A dance", to: [X, TIKTOK], media: [clip], options: { tiktok: { privacy: "PUBLIC_TO_EVERYONE", comment: true, duet: true, ai: true } } });
  const unasked = await s.post(`/api/socials-posts/${made.id}/send`);
  assert.deepEqual([unasked.status, unasked.body.error], [400, "Not posted. TikTok asks you to look at the post and agree to its Music Usage Confirmation first: tick the box."]);
  assert.deepEqual([ordered(), zernio.uploads], [[], []]);
  await s.post(`/api/socials-posts/${made.id}/send`, { agreed: true });
  await until(made.id, (post) => post.targets.every((target) => target.state === "published"));
  const tiktok = ordered().find((body) => body.platforms[0].platform === "tiktok");
  assert.deepEqual([tiktok.mediaItems[0].type, tiktok.tiktokSettings], ["video", { privacy_level: "PUBLIC_TO_EVERYONE", allow_comment: true, allow_duet: true, allow_stitch: false, video_made_with_ai: true, content_preview_confirmed: true, express_consent_given: true }]);
});

test("to your TikTok inbox: TikTok takes it as a draft, and the card says it waits there", async () => {
  const clip = await fileIn("secret.mp4", Buffer.from("not really a film"));
  const made = await draft({ text: "Finish it in the app", to: [TIKTOK], media: [clip], options: { tiktok: { privacy: "SELF_ONLY", inbox: true } } });
  await s.post(`/api/socials-posts/${made.id}/send`, { agreed: true });
  const out = await until(made.id, (post) => post.targets[0].state === "inbox");
  assert.deepEqual([out.where, out.targets[0].url], ["posted", ""]);
  assert.equal(ordered()[0].tiktokSettings.draft, true);
  // It got there: there is nothing to write down again.
  const again = await s.post(`/api/socials-posts/${made.id}/again`);
  assert.deepEqual([again.status, again.body.error], [409, "All of that one went out."]);
});

test("a post that is out without its address yet is looked at a while more, until the address comes", async () => {
  Object.assign(zernio.control, { steps: 0, lateAddress: true });
  const made = await draft({ text: "The address comes later", to: [X] });
  await s.post(`/api/socials-posts/${made.id}/send`);
  const out = await until(made.id, (post) => post.targets[0].state === "published" && post.targets[0].url);
  assert.match(out.targets[0].url, /^https:\/\/social\.example\/twitter\/post-\d+$/);
});

test("one network failing does not stop the others, and its reason is shown", async () => {
  // The first account is not taken at all, the second fails on its way, the third goes out.
  zernio.control.refuse = { [X]: "Duplicate content" };
  zernio.control.failFor = { [LINKEDIN]: "The account needs to be connected again" };
  const shot = await fileIn("boat.jpg");
  const made = await draft({ text: "Three ways", to: [X, LINKEDIN, INSTAGRAM], media: [shot] });
  await s.post(`/api/socials-posts/${made.id}/send`);
  const out = await until(made.id, (post) => post.targets.every((target) => ["published", "failed"].includes(target.state)));
  assert.deepEqual(out.targets.map((target) => [target.network, target.state, target.error]), [
    ["x", "failed", "The posting service did not take it: Duplicate content"],
    ["linkedin", "failed", "The account needs to be connected again"],
    ["instagram", "published", ""],
  ]);
});

test("what failed can be written down as a draft again, for the accounts that did not get it", async () => {
  zernio.control.failFor = { [LINKEDIN]: "The account needs to be connected again" };
  const shot = await fileIn("pier.jpg");
  const made = await draft({ text: "Once more for LinkedIn", to: [X, LINKEDIN], media: [shot], options: { tiktok: { privacy: "SELF_ONLY", ai: true } }, plan: { kind: "slides", slides: ["One", "Two"] } });
  await s.post(`/api/socials-posts/${made.id}/send`);
  await until(made.id, (post) => post.targets.every((target) => ["published", "failed"].includes(target.state)));
  const again = await s.post(`/api/socials-posts/${made.id}/again`);
  assert.equal(again.status, 200);
  assert.notEqual(again.body.id, made.id);
  assert.deepEqual(again.body.plan, { kind: "slides", hook: "", script: [], slides: ["One", "Two"], sound: "" }, "its plan comes along");
  assert.deepEqual({ text: again.body.text, to: again.body.to, where: again.body.where, media: again.body.media.map((item) => item.name), options: again.body.options }, { text: "Once more for LinkedIn", to: [LINKEDIN], where: "draft", media: ["pier.jpg"], options: { tiktok: { privacy: "SELF_ONLY", ai: true, comment: false, duet: false, stitch: false, inbox: false } } });
  // What went out stays in the list as it was, and nothing is posted by this: not now, and not a moment later.
  assert.deepEqual(states(await postOf(made.id)), ["x: published", "linkedin: failed"]);
  await sleep(400);
  assert.equal(ordered().length, 2);
  assert.equal((await postOf(again.body.id)).where, "draft");
  // Nothing failed: there is nothing to do again.
  const fine = await draft({ text: "All of it went out", to: [X] });
  await s.post(`/api/socials-posts/${fine.id}/send`);
  await until(fine.id, (post) => post.targets[0].state === "published");
  const none = await s.post(`/api/socials-posts/${fine.id}/again`);
  assert.deepEqual([none.status, none.body.error], [409, "All of that one went out."]);
});

test("when Zernio does not take a file, the whole post fails with the reason: nothing goes out half", async () => {
  zernio.control.noFiles = true;
  const shot = await fileIn("storm.jpg");
  const made = await draft({ text: "A storm", to: [X, INSTAGRAM], media: [shot] });
  await s.post(`/api/socials-posts/${made.id}/send`);
  const out = await until(made.id, (post) => post.targets.every((target) => target.state === "failed"));
  const why = "The posting service did not take the file (it answered 500). Nothing was posted.";
  assert.deepEqual(out.targets.map((target) => target.error), [why, why]);
  assert.deepEqual(ordered(), []);
});

test("a file that is gone when you post stops the whole post: nothing goes out half", async () => {
  const shot = await fileIn("wave.jpg");
  const made = await draft({ text: "A wave", to: [X, INSTAGRAM], media: [shot] });
  fs.rmSync(path.join(s.home, "projects", shot.project), { recursive: true, force: true }); // the file is gone meanwhile
  const sent = await s.post(`/api/socials-posts/${made.id}/send`);
  assert.equal(sent.status, 400);
  assert.match(sent.body.error, /^Not posted\. wave\.jpg is gone/);
  assert.deepEqual(ordered(), []);
});

test("a post with a time is kept at Zernio, and goes out when its time has come", async () => {
  const when = new Date(Date.now() + 700).toISOString();
  const made = await draft({ text: "In a moment", to: [X, LINKEDIN] });
  const sent = (await s.post(`/api/socials-posts/${made.id}/send`, { when })).body;
  assert.deepEqual([sent.where, sent.when], ["scheduled", when]);
  const kept = await until(made.id, (post) => post.targets.every((target) => target.state === "scheduled"));
  assert.equal(kept.where, "scheduled");
  assert.deepEqual(ordered().map((body) => [body.scheduledFor, body.timezone, body.publishNow]), [[when, "UTC", undefined], [when, "UTC", undefined]]);
  const out = await until(made.id, (post) => post.targets.every((target) => target.state === "published"));
  assert.equal(out.where, "posted");
});

test("a time that is not ahead is not taken, and nothing is sent", async () => {
  const made = await draft({ text: "Too late", to: [X] });
  const sent = await s.post(`/api/socials-posts/${made.id}/send`, { when: new Date(Date.now() - 60_000).toISOString() });
  assert.deepEqual([sent.status, sent.body.error], [400, "Not scheduled. Pick a time that is still ahead."]);
  const odd = await s.post(`/api/socials-posts/${made.id}/send`, { when: "next week" });
  assert.deepEqual([odd.status, odd.body.error], [400, "Not scheduled. That is not a time."]);
  assert.deepEqual(ordered(), []);
});

test("a scheduled post can be taken back: Zernio deletes it, and it is a draft again", async () => {
  const when = new Date(Date.now() + 3_600_000).toISOString();
  const made = await draft({ text: "Maybe later", to: [X, LINKEDIN] });
  await s.post(`/api/socials-posts/${made.id}/send`, { when });
  await until(made.id, (post) => post.targets.every((target) => target.state === "scheduled"));
  const back = (await s.post(`/api/socials-posts/${made.id}/cancel`)).body;
  assert.deepEqual([back.where, back.when, back.targets], ["draft", "", []]);
  assert.deepEqual([...zernio.posts.values()].filter((post) => post.body.content === "Maybe later").map((post) => post.deleted), [true, true]);
  // A draft has nothing to take back.
  const again = await s.post(`/api/socials-posts/${made.id}/cancel`);
  assert.deepEqual([again.status, again.body.error], [409, "That one is not scheduled."]);
});

test("when Zernio never says how it went, the post says so, with where to look", async () => {
  zernio.control.hold = true;
  const made = await draft({ text: "Lost on the way", to: [X] });
  await s.post(`/api/socials-posts/${made.id}/send`);
  const out = await until(made.id, (post) => post.targets[0].state === "unknown");
  assert.equal(out.targets[0].error, "The posting service has not said how it went. Look there before you post it again.");
});

test("after a restart, a post that was on its way is still followed", async () => {
  zernio.control.hold = true;
  const made = await draft({ text: "Over a restart", to: [X] });
  await s.post(`/api/socials-posts/${made.id}/send`);
  await until(made.id, (post) => post.targets[0].state === "sending");
  await s.restart();
  zernio.control.hold = false;
  const out = await until(made.id, (post) => post.targets[0].state === "published");
  assert.equal(out.where, "posted");
});

test("only the app's own page can post: a program without its pass is told so, and nothing is sent", async () => {
  const made = await draft({ text: "Not by a script", to: [X] });
  const res = await fetch(`${s.base}/api/socials-posts/${made.id}/send`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  assert.equal(res.status, 403);
  assert.deepEqual(ordered(), []);
  assert.equal((await postOf(made.id)).where, "draft");
});

test("a draft is removed for good; a scheduled post has to be taken back first; a posted one only leaves the list", async () => {
  const gone = await draft({ text: "Never mind", to: [X] });
  assert.deepEqual((await s.post(`/api/socials-posts/${gone.id}/remove`)).body, { ok: true });
  assert.equal(await postOf(gone.id), undefined);
  const later = await draft({ text: "Scheduled, then removed?", to: [X] });
  await s.post(`/api/socials-posts/${later.id}/send`, { when: new Date(Date.now() + 3_600_000).toISOString() });
  await until(later.id, (post) => post.targets[0].state === "scheduled");
  const refused = await s.post(`/api/socials-posts/${later.id}/remove`);
  assert.deepEqual([refused.status, refused.body.error], [409, "It is scheduled. Take it back first."]);
  await s.post(`/api/socials-posts/${later.id}/cancel`);
  const out = await draft({ text: "Posted, then off the list", to: [X] });
  await s.post(`/api/socials-posts/${out.id}/send`);
  await until(out.id, (post) => post.targets[0].state === "published");
  assert.deepEqual((await s.post(`/api/socials-posts/${out.id}/remove`)).body, { ok: true });
  assert.equal(await postOf(out.id), undefined);
});

test("a file from outside its project is not taken, nor one the tab cannot post", async () => {
  const shot = await fileIn("kite.jpg");
  const outside = await s.post("/api/socials-posts", { text: "A file from elsewhere", to: [X], media: [{ project: shot.project, file: "/etc/hosts" }] });
  assert.deepEqual([outside.status, outside.body.error], [400, "That file is gone, or it is outside its project's folder."]);
  const sound = await fileIn("voice.wav", Buffer.from("RIFF0000WAVE"));
  const odd = await s.post("/api/socials-posts", { text: "A sound", to: [X], media: [sound] });
  assert.deepEqual([odd.status, odd.body.error], [400, "voice.wav is not a picture or a video the tab can post."]);
});

test("the key: checked with Zernio first, kept in the Mac's Keychain and in no file, and gone when you take it away", async () => {
  const keychain = fakeKeychain();
  const own = await startServer({ config: { socials: { base: zernio.base } }, env: { ABRACADABRA_KEYCHAIN: "1", ABRACADABRA_KEY_TOOL: keychain.tool } });
  try {
    const wrong = await own.post("/api/socials-key", { key: "not-the-right-key-0009" });
    assert.deepEqual([wrong.status, wrong.body.error], [401, "This key was not accepted. Check it on the posting service's site, under API keys."]);
    assert.equal(keychain.get("abracadabra.zernio"), "");
    const right = await own.post("/api/socials-key", { key: `  ${KEY}  ` });
    assert.equal(right.status, 200);
    assert.deepEqual([right.body.state, right.body.accounts.length], ["ready", 4]);
    assert.equal(keychain.get("abracadabra.zernio"), KEY);
    // Not in any file the app keeps, and in no answer.
    const files = fs.readdirSync(own.home, { recursive: true }).map((name) => path.join(own.home, String(name))).filter((file) => fs.statSync(file).isFile());
    assert.deepEqual(files.filter((file) => fs.readFileSync(file).includes(KEY)), []);
    assert.ok(!JSON.stringify(right.body).includes(KEY) && !JSON.stringify((await own.get("/api/socials")).body).includes(KEY));
    assert.ok(!own.said().includes(KEY), "the key is not in the server's log");
    const gone = await own.post("/api/socials-forget");
    assert.deepEqual([gone.body.state, keychain.get("abracadabra.zernio")], ["key", ""]);
  } finally {
    await own.stop();
  }
});

test("a key that Zernio stops taking is said as such, and the tab asks for a new one", async () => {
  // A server of its own with nothing on its way: only what this check does is asked of Zernio.
  const own = await startServer({ config: { socials: { base: zernio.base, pollMs: 30 } }, env: { ZERNIO_API_KEY: KEY } });
  try {
    assert.equal((await own.get("/api/socials")).body.state, "ready");
    const made = (await own.post("/api/socials-posts", { text: "With an old key", to: [X] })).body;
    zernio.control.key = "rotated-key-0002";
    assert.equal((await own.get("/api/socials?fresh=1")).body.state, "refused");
    const sent = await own.post(`/api/socials-posts/${made.id}/send`);
    assert.deepEqual([sent.status, sent.body.error], [401, "Your posting key was not accepted. Check it on the posting service's site, under API keys."]);
    assert.deepEqual(ordered(), [], "nothing is tried with a key that is known to be refused");
    zernio.control.key = KEY;
    assert.equal((await own.get("/api/socials?fresh=1")).body.state, "ready");
  } finally {
    zernio.control.key = KEY;
    await own.stop();
  }
});

test("a key from the environment is for the checks: it is never sent to the real Zernio", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "abracadabra-check-"));
  const before = process.env.ZERNIO_API_KEY;
  process.env.ZERNIO_API_KEY = KEY;
  try {
    const real = new Socials({ home, config: {}, emit: () => {} });
    assert.equal(await real.key(), "");
    const here = new Socials({ home, config: { base: "http://127.0.0.1:9/api/v1" }, emit: () => {} });
    assert.equal(await here.key(), KEY);
    real.stop();
    here.stop();
  } finally {
    if (before === undefined) delete process.env.ZERNIO_API_KEY;
    else process.env.ZERNIO_API_KEY = before;
  }
});

test("Connect: the page gets the network's own page, and the browser comes back here with a mark that counts once", async () => {
  const live = listen(s);
  try {
    const started = await s.post("/api/socials-connect", { network: "tiktok" });
    assert.deepEqual([started.status, started.body], [200, { url: "https://connect.example/tiktok/authorize?profile=p1" }]);
    const back = zernio.calls.find((call) => call.path === "/api/v1/connect/tiktok").query.redirect_url;
    assert.match(back, new RegExp(`^${s.base.replace(/[.]/g, "\\.")}/api/socials-connected\\?state=[0-9a-f-]{36}$`));
    // Your browser comes back from Zernio: no pass, another site led it here.
    const browser = (address) => fetch(address, { headers: { "Sec-Fetch-Site": "cross-site" } }).then(async (res) => ({ status: res.status, page: await res.text() }));
    const came = await browser(`${back}&connected=tiktok&profileId=p1&accountId=${TIKTOK}&username=northwind`);
    assert.equal(came.status, 200);
    assert.match(came.page, /<h1>Connected TikTok as @northwind<\/h1>/);
    for (let tries = 0; tries < 40 && !live.heard().some((event) => event.type === "socials" && event.data.accounts === true); tries++) await sleep(25);
    assert.ok(live.heard().some((event) => event.type === "socials" && event.data.accounts === true), "the open page was told to read the accounts again");
    // The same mark again, or one this app never made: nothing happens.
    for (const address of [back, `${s.base}/api/socials-connected?state=made-up`]) {
      const refused = await browser(address);
      assert.equal(refused.status, 400);
      assert.match(refused.page, /<h1>Not connected<\/h1><p>This is not a connection this app started, or it was finished already\./);
    }
    // Zernio says why it did not connect: the browser shows it in plain words.
    await s.post("/api/socials-connect", { network: "tiktok" });
    const second = zernio.calls.filter((call) => call.path === "/api/v1/connect/tiktok").at(-1).query.redirect_url;
    const denied = await browser(`${second}&error=missing_tiktok_permissions`);
    assert.match(denied.page, /TikTok left out a permission the app needs\. Press Connect again, and allow everything on TikTok&#39;s page\.|TikTok left out a permission the app needs\. Press Connect again, and allow everything on TikTok's page\./);
  } finally {
    live.stop();
  }
});

test("Connect says what Zernio asks money for, and only the app's own page can start it", async () => {
  zernio.control.pay = { twitter: "twitter_passthrough" };
  const x = await s.post("/api/socials-connect", { network: "x" });
  assert.deepEqual([x.status, x.body.error], [402, "X charges for each post, so the posting service asks for a card before it connects X. Add one there, then press Connect again."]);
  const script = await fetch(`${s.base}/api/socials-connect`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ network: "tiktok" }) });
  assert.equal(script.status, 403);
  assert.equal(zernio.calls.filter((call) => call.path.startsWith("/api/v1/connect/")).length, 1);
});
