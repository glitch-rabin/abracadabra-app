// How the Socials tab speaks to Zernio, the service it posts through (server/socials-zernio.mjs).
// Checked against a stand-in on this Mac that answers as Zernio's reference describes: nothing goes online, nothing
// is connected and nothing is posted.
// Run with: npm test
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { png } from "./helpers.mjs";
import { fakeZernio, CREATOR, TRACKS } from "./fake-zernio.mjs";
import { NETWORKS, UNKNOWN, Unreachable, Zernio, orderOf } from "../socials-zernio.mjs";

const KEY = "stand-in-key-0001";
let stand;
let zernio;
let dir;

before(async () => {
  stand = await fakeZernio({ key: KEY });
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "abracadabra-check-"));
});
after(() => stand.stop());
beforeEach(() => {
  zernio = new Zernio({ base: stand.base, key: KEY });
  Object.assign(stand.control, { key: KEY, busy: false, down: false, hold: false, steps: 1, pay: {}, lateAddress: false, profiles: [{ _id: "p1", name: "Personal Brand" }], tracks: TRACKS, noMusic: "", creator: { ...CREATOR }, lose: 0 });
  stand.calls.length = 0;
  stand.uploads.length = 0;
});

const soon = (minutes = 60) => new Date(Date.now() + minutes * 60_000).toISOString();
const sent = () => stand.calls.filter((call) => call.method === "POST" && call.path === "/api/v1/posts").map((call) => call.body);

test("the four networks, with Zernio's name for each, how many letters each takes and which need a picture or a video", () => {
  assert.deepEqual(
    Object.entries(NETWORKS).map(([id, net]) => [id, net.name, net.platform, net.most, net.media]),
    [
      ["x", "X", "twitter", 280, false],
      ["linkedin", "LinkedIn", "linkedin", 3000, false],
      ["tiktok", "TikTok", "tiktok", 2200, true],
      ["instagram", "Instagram", "instagram", 2200, true],
    ],
  );
});

test("it lists the accounts on the four networks, says which need connecting again, and names what else is connected at Zernio", async () => {
  stand.control.accounts = [
    ...stand.control.accounts.map((one) => (one._id === "1003" ? { ...one, needsReconnection: true } : one)),
    { _id: "1006", platform: "linkedin", profileId: "p1", username: "off", isActive: false, enabled: true },
    { _id: "1007", platform: "instagram", profileId: "p1", username: "made along", isActive: true, enabled: false },
  ];
  try {
    const { accounts, more } = await zernio.accounts();
    assert.deepEqual(accounts, [
      { id: "1001", network: "x", name: "Sam", handle: "sam_builds" },
      { id: "1002", network: "linkedin", name: "Sam N.", handle: "" },
      { id: "1003", network: "tiktok", name: "North Wind", handle: "northwind", again: true },
      { id: "1004", network: "instagram", name: "North Wind", handle: "northwind.studio" },
    ]);
    assert.deepEqual(more, ["threads"]);
  } finally {
    stand.control.accounts = stand.control.accounts.filter((one) => !["1006", "1007"].includes(one._id)).map(({ needsReconnection, ...one }) => one);
  }
});

test("the key goes in the Authorization header, and not along with a file", async () => {
  await zernio.accounts();
  assert.equal(stand.calls[0].key, `Bearer ${KEY}`);
  const file = path.join(dir, "kite.jpg");
  fs.writeFileSync(file, png(4, 3));
  await zernio.upload(file);
  assert.deepEqual(stand.uploads.map((upload) => [upload.name, upload.key]), [["kite.jpg", ""]]);
});

test("a key that Zernio does not take is said in plain words, with the number 401", async () => {
  const wrong = new Zernio({ base: stand.base, key: "not-the-right-key" });
  await assert.rejects(wrong.accounts(), { status: 401, message: "Your posting key was not accepted. Check it on the posting service's site, under API keys." });
});

test("connect: the network's own page, for your first profile, with the way back; a new profile is made when there is none", async () => {
  const back = "http://127.0.0.1:4700/api/socials-connected?state=abc";
  assert.equal(await zernio.connect("tiktok", back), "https://connect.example/tiktok/authorize?profile=p1");
  const asked = stand.calls.find((call) => call.path === "/api/v1/connect/tiktok");
  assert.deepEqual(asked.query, { profileId: "p1", redirect_url: back });
  stand.control.profiles = [];
  assert.equal(await zernio.connect("x", back), "https://connect.example/twitter/authorize?profile=p1");
  assert.deepEqual(stand.calls.filter((call) => call.method === "POST").map((call) => [call.path, call.body]), [["/api/v1/profiles", { name: "abracadabra" }]]);
});

test("what Zernio asks money for is said in plain words, with the one thing to do", async () => {
  stand.control.pay = { twitter: "twitter_passthrough", tiktok: "free_tier_exceeded" };
  await assert.rejects(zernio.connect("x", "http://127.0.0.1:1/back"), { status: 402, message: "X charges for each post, so the posting service asks for a card before it connects X. Add one there, then press Connect again." });
  await assert.rejects(zernio.connect("tiktok", "http://127.0.0.1:1/back"), { status: 402, message: "The posting service's free plan has room for 2 accounts. Add a card there for more, then press Connect again." });
});

test("a post to X is ordered the way Zernio's reference says: one account, its words, posted now", async () => {
  stand.control.steps = 0;
  const out = await zernio.post({ account: "1001", network: "x", text: "Hello from the tab" });
  assert.deepEqual(sent(), [{ content: "Hello from the tab", mediaItems: [], platforms: [{ platform: "twitter", accountId: "1001" }], publishNow: true }]);
  // Post now answers how it went.
  assert.deepEqual(out, { id: "post-" + out.id.split("-")[1], state: "published", url: `https://social.example/twitter/${out.id}`, error: "", when: "" });
});

test("a time to post at goes as scheduledFor, in UTC, and the post waits for it", async () => {
  const when = soon();
  const out = await zernio.post({ account: "1002", network: "linkedin", text: "Later", when });
  assert.deepEqual([sent()[0].scheduledFor, sent()[0].timezone, sent()[0].publishNow], [when, "UTC", undefined]);
  assert.deepEqual([out.state, out.when], ["scheduled", when]);
});

test("TikTok gets every setting it asks for: who may see it, what people may do, the AI label, and your OK", () => {
  const video = orderOf({ account: "1003", network: "tiktok", text: "A clip", media: [{ url: "https://m/clip.mp4", type: "video" }], options: { tiktok: { privacy: "PUBLIC_TO_EVERYONE", comment: true, duet: false, stitch: true, ai: true } }, consent: true });
  assert.deepEqual(video.tiktokSettings, { privacy_level: "PUBLIC_TO_EVERYONE", allow_comment: true, allow_duet: false, allow_stitch: true, video_made_with_ai: true, content_preview_confirmed: true, express_consent_given: true });
  // Pictures: the words are the title and the caption; duets, stitches and the AI label are not theirs. The inbox: a draft.
  const pictures = orderOf({ account: "1003", network: "tiktok", text: "Three shots", media: [{ url: "https://m/a.jpg", type: "image" }], options: { tiktok: { privacy: "SELF_ONLY", inbox: true } }, consent: true });
  assert.deepEqual(pictures.tiktokSettings, { privacy_level: "SELF_ONLY", allow_comment: false, media_type: "photo", description: "Three shots", content_preview_confirmed: true, express_consent_given: true, draft: true });
  // Without your OK, TikTok is told so: it takes no post then.
  const unasked = orderOf({ account: "1003", network: "tiktok", text: "A clip", media: [{ url: "https://m/clip.mp4", type: "video" }], options: { tiktok: { privacy: "PUBLIC_TO_EVERYONE" } } });
  assert.deepEqual([unasked.tiktokSettings.privacy_level, unasked.tiktokSettings.content_preview_confirmed, unasked.tiktokSettings.express_consent_given], ["PUBLIC_TO_EVERYONE", false, false]);
  assert.equal(orderOf({ account: "1001", network: "x", text: "No TikTok here" }).tiktokSettings, undefined);
});

test("TikTok hears the cover's frame and the sound: a track, with what happens to the clip's own sound, or music of its own choice for pictures. Its inbox hears none of it", () => {
  const clip = [{ url: "https://m/clip.mp4", type: "video" }];
  const shots = [{ url: "https://m/a.jpg", type: "image" }, { url: "https://m/b.jpg", type: "image" }];
  const told = (media, tiktok) => orderOf({ account: "1003", network: "tiktok", text: "Words", media, options: { tiktok: { privacy: "PUBLIC_TO_EVERYONE", ...tiktok } }, consent: true }).tiktokSettings;
  const track = { id: "7312345678901234567", name: "Paper Planes at Night", artist: "Lena Mori" };
  // A video: the cover's frame in milliseconds, and a track under the clip's own sound.
  assert.deepEqual(told(clip, { cover: 2400, sound: "track", track }), { privacy_level: "PUBLIC_TO_EVERYONE", allow_comment: false, allow_duet: false, allow_stitch: false, video_made_with_ai: false, video_cover_timestamp_ms: 2400, musicSoundInfo: { musicSoundId: "7312345678901234567", musicSoundVolume: 30 }, videoOriginalSoundVolume: 100, content_preview_confirmed: true, express_consent_given: true });
  // The clip's own sound muted: the track is all there is to hear.
  const muted = told(clip, { sound: "track", track, own: "mute" });
  assert.deepEqual([muted.musicSoundInfo, muted.videoOriginalSoundVolume, muted.video_cover_timestamp_ms], [{ musicSoundId: "7312345678901234567", musicSoundVolume: 100 }, 0, undefined]);
  // Pictures: music of TikTok's own choice, or a track (which has no volume there). A cover's frame is a video's.
  const auto = told(shots, { sound: "auto" });
  assert.deepEqual([auto.auto_add_music, auto.musicSoundInfo, auto.media_type], [true, undefined, "photo"]);
  const withTrack = told(shots, { sound: "track", track, cover: 2400 });
  assert.deepEqual([withTrack.musicSoundInfo, withTrack.auto_add_music, withTrack.videoOriginalSoundVolume, withTrack.video_cover_timestamp_ms], [{ musicSoundId: "7312345678901234567" }, undefined, undefined, undefined]);
  // Music of TikTok's choice is for pictures only, and a track without its id is no track.
  assert.equal(told(clip, { sound: "auto" }).auto_add_music, undefined);
  assert.equal(told(clip, { sound: "track" }).musicSoundInfo, undefined);
  assert.equal(told(clip, { sound: "track", track: { name: "No id" } }).musicSoundInfo, undefined);
  // The inbox: TikTok ignores all of it there (you finish the post in the TikTok app), so none of it is sent.
  const inbox = told(clip, { inbox: true, cover: 2400, sound: "track", track });
  assert.deepEqual([inbox.draft, inbox.musicSoundInfo, inbox.videoOriginalSoundVolume, inbox.video_cover_timestamp_ms], [true, undefined, undefined, undefined]);
  assert.equal(told(shots, { inbox: true, sound: "auto" }).auto_add_music, undefined);
});

test("who may see a TikTok is never guessed: a post from here without your pick is refused, and the inbox carries none of your settings", () => {
  const shots = [{ url: "https://m/a.jpg", type: "image" }];
  const order = (tiktok, media = shots) => orderOf({ account: "1003", network: "tiktok", text: "Slides", media, options: { tiktok }, consent: true });
  assert.throws(() => order({}), { status: 400, message: "Pick who can watch it on TikTok first." });
  assert.throws(() => order({ privacy: "EVERYBODY" }), { status: 400, message: "Pick who can watch it on TikTok first." });
  assert.throws(() => orderOf({ account: "1003", network: "tiktok", text: "Slides", media: shots, consent: true }), { status: 400 });
  // The inbox: who can watch it, comments and the labels are set in the TikTok app. TikTok's form is filled with
  // the most private choice, which every account has.
  assert.deepEqual(order({ inbox: true, privacy: "PUBLIC_TO_EVERYONE", comment: true, ai: true, promo: "brand", title: "Kept" }).tiktokSettings, { privacy_level: "SELF_ONLY", allow_comment: false, media_type: "photo", description: "Slides", content_preview_confirmed: true, express_consent_given: true, draft: true });
  assert.deepEqual(order({ inbox: true, comment: true, duet: true, stitch: true, ai: true }, [{ url: "https://m/clip.mp4", type: "video" }]).tiktokSettings, { privacy_level: "SELF_ONLY", allow_comment: false, allow_duet: false, allow_stitch: false, video_made_with_ai: false, content_preview_confirmed: true, express_consent_given: true, draft: true });
});

test("slides get a title of their own: it goes as the post's words, with the description beside it. Without a title the description is both, and a video has no title", () => {
  const shots = [{ url: "https://m/a.jpg", type: "image" }, { url: "https://m/b.jpg", type: "image" }];
  const words = "Five tools I use every day #learnai";
  const order = (tiktok, media = shots) => orderOf({ account: "1003", network: "tiktok", text: words, media, options: { tiktok: { privacy: "PUBLIC_TO_EVERYONE", ...tiktok } }, consent: true });
  const titled = order({ title: "Five tools I use every day" });
  assert.deepEqual([titled.content, titled.tiktokSettings.description], ["Five tools I use every day", words]);
  const plain = order({});
  assert.deepEqual([plain.content, plain.tiktokSettings.description], [words, words]);
  // In the inbox the title travels too: TikTok takes a title and a description with pictures it is sent.
  assert.equal(order({ title: "Five tools I use every day", inbox: true }).content, "Five tools I use every day");
  // A video's words are its caption: a title is the slides'.
  const clip = order({ title: "Not for a video" }, [{ url: "https://m/clip.mp4", type: "video" }]);
  assert.deepEqual([clip.content, clip.tiktokSettings.description], [words, undefined]);
});

test("the promotion label goes as TikTok's content disclosure: your brand, branded content, or both. With it TikTok is not asked for music of its own", () => {
  const shots = [{ url: "https://m/a.jpg", type: "image" }];
  const told = (tiktok) => orderOf({ account: "1003", network: "tiktok", text: "Words", media: shots, options: { tiktok: { privacy: "PUBLIC_TO_EVERYONE", ...tiktok } }, consent: true }).tiktokSettings;
  // No label, or the switch on with nothing said yet: nothing is disclosed.
  assert.deepEqual([told({}).commercialContentType, told({ promo: "open" }).commercialContentType, told({ promo: "anything" }).commercialContentType], [undefined, undefined, undefined]);
  assert.deepEqual([told({ promo: "brand" }).commercialContentType, told({ promo: "brand" }).isBrandOrganicPost], ["brand_organic", undefined]);
  assert.equal(told({ promo: "paid" }).commercialContentType, "brand_content");
  const both = told({ promo: "both" });
  assert.deepEqual([both.commercialContentType, both.isBrandOrganicPost], ["brand_content", true]);
  // TikTok adds no music of its own to a post with the label (Zernio's reference): it is not asked for.
  assert.deepEqual([told({ sound: "auto" }).auto_add_music, told({ promo: "brand", sound: "auto" }).auto_add_music], [true, undefined]);
  // A track from TikTok's commercial library goes with the label.
  const track = { id: "7312345678901234567", name: "Paper Planes at Night", artist: "Lena Mori" };
  assert.deepEqual(told({ promo: "paid", sound: "track", track }).musicSoundInfo, { musicSoundId: "7312345678901234567" });
});

test("what TikTok says an account may do: its nickname, whether it takes more posts now, who may see a post, which interactions are left on, how long a video may be and which promotion labels it has", async () => {
  Object.assign(stand.control.creator, { nickname: "Sam", privacyLevels: ["FOLLOWER_OF_CREATOR", "MUTUAL_FOLLOW_FRIENDS", "SELF_ONLY"], stitch: false, promo: ["brand_organic"], maxVideoDurationSec: 180 });
  assert.deepEqual(await zernio.creator("1003", "video"), { name: "Sam", more: true, seenBy: ["FOLLOWER_OF_CREATOR", "MUTUAL_FOLLOW_FRIENDS", "SELF_ONLY"], comment: true, duet: true, stitch: false, longest: 180, promo: ["brand"] });
  assert.deepEqual([stand.calls.at(-1).method, stand.calls.at(-1).path, stand.calls.at(-1).query], ["GET", "/api/v1/accounts/1003/tiktok/creator-info", { mediaType: "video" }]);
  // Pictures: duets and stitches are a video's. An account that is full, with comments switched off in the TikTok app.
  Object.assign(stand.control.creator, { canPostMore: false, comment: false, promo: ["brand_organic", "brand_content"] });
  const photo = await zernio.creator("1003", "photo");
  assert.deepEqual([photo.more, photo.comment, photo.duet, photo.stitch, photo.promo], [false, false, false, false, ["brand", "paid"]]);
  assert.equal(stand.calls.at(-1).query.mediaType, "photo");
  // Pictures are asked for when nothing is said. Another network's account is none of TikTok's.
  await zernio.creator("1003");
  assert.equal(stand.calls.at(-1).query.mediaType, "photo");
  await assert.rejects(zernio.creator("1001"), { status: 422, message: "The posting service did not take it: This account is not a TikTok account" });
});

test("a post carries a key of its own: asked again with the same key, Zernio hands back the first post and makes no second one", async () => {
  stand.control.steps = 0;
  const made = (words) => [...stand.posts.values()].filter((post) => post.body.content === words).length;
  const first = await zernio.post({ account: "1001", network: "x", text: "Once only" }, { key: "key-0001" });
  const again = await zernio.post({ account: "1001", network: "x", text: "Once only" }, { key: "key-0001" });
  assert.deepEqual([again.id, again.state, made("Once only")], [first.id, "published", 1]);
  assert.deepEqual(stand.calls.filter((call) => call.method === "POST" && call.path === "/api/v1/posts").map((call) => call.idem), ["key-0001", "key-0001"]);
  // An answer that is lost on its way: the post is there all the same, and the same key finds it.
  stand.control.lose = 1;
  await assert.rejects(zernio.post({ account: "1001", network: "x", text: "Lost answer" }, { key: "key-0002" }), { unknown: true, message: UNKNOWN });
  const found = await zernio.post({ account: "1001", network: "x", text: "Lost answer" }, { key: "key-0002" });
  assert.deepEqual([found.state, made("Lost answer")], ["published", 1]);
  // Without a key every call is a post of its own, as before.
  await zernio.post({ account: "1001", network: "x", text: "Twice" });
  await zernio.post({ account: "1001", network: "x", text: "Twice" });
  assert.equal(made("Twice"), 2);
});

test("TikTok's trending tracks are read for one account and a country: each with the id that posts well, its name, its artist, its length and a preview", async () => {
  const tracks = await zernio.music("1003", "es");
  // A track's clip is what is posted (the whole track's id has shown "not available in your country"); without a clip, the track itself.
  assert.deepEqual(tracks, [
    { id: "7312345678901234567", name: "Paper Planes at Night", artist: "Lena Mori", seconds: 15, rank: 1, preview: "https://127.0.0.1:9/music/clip-1.mp3" },
    { id: "7212345678901234568", name: "Slow Strings", artist: "The Quiet Hours", seconds: 42, rank: 2, preview: "https://127.0.0.1:9/music/full-2.mp3" },
    { id: "7312345678901234569", name: "Lo-fi Keys", artist: "Deskwork", seconds: 20, rank: 3, preview: "https://127.0.0.1:9/music/clip-3.mp3" },
  ]);
  const asked = stand.calls.at(-1);
  assert.deepEqual([asked.method, asked.path, asked.query], ["GET", "/api/v1/accounts/1003/tiktok/commercial-music", { countryCode: "ES" }]);
  // No country said: the United States. What TikTok does not hand out comes back in Zernio's own words.
  await zernio.music("1003");
  assert.deepEqual(stand.calls.at(-1).query, { countryCode: "US" });
  stand.control.noMusic = "Commercial Music Library is only available for accounts connected through TikTok for Business";
  await assert.rejects(zernio.music("1003", "US"), { status: 422, message: "The posting service did not take it: Commercial Music Library is only available for accounts connected through TikTok for Business" });
  await assert.rejects(zernio.music("1001", "US"), { status: 422, message: "The posting service did not take it: This account is not a TikTok account" });
});

test("a file is handed over first, as what it is, and what goes into the post is its address and its kind", async () => {
  const file = path.join(dir, "harbour.mov");
  fs.writeFileSync(file, Buffer.from("not really a film"));
  const handed = await zernio.upload(file);
  const asked = stand.calls.find((call) => call.path === "/api/v1/media/presign").body;
  assert.deepEqual(asked, { filename: "harbour.mov", contentType: "video/quicktime", size: 17 });
  assert.deepEqual(stand.uploads.map((upload) => [upload.name, upload.type, upload.bytes.toString()]), [["harbour.mov", "video/quicktime", "not really a film"]]);
  assert.equal(handed.type, "video");
  assert.match(handed.url, /\/media\/\d+\/harbour\.mov$/);
  await assert.rejects(zernio.upload(path.join(dir, "notes.txt")), { status: 400, message: "notes.txt is not a picture or a video the tab can post." });
});

test("how a post stands: on its way, then out with its address, or failed with the reason; TikTok's inbox says so", async () => {
  // The stand-in stays on its way for one look (steps: 1), then it is out.
  const out = await zernio.post({ account: "1001", network: "x", text: "Watched" });
  assert.equal(out.state, "sending");
  assert.equal((await zernio.look(out.id)).state, "sending");
  assert.deepEqual(await zernio.look(out.id), { state: "published", url: `https://social.example/twitter/${out.id}`, error: "", when: "" });
  stand.control.steps = 0;
  const bad = await zernio.post({ account: "1001", network: "x", text: "Will not work. fail: The account needs to be connected again" });
  assert.deepEqual(await zernio.look(bad.id), { state: "failed", url: "", error: "The account needs to be connected again", when: "" });
  const inbox = await zernio.post({ account: "1003", network: "tiktok", text: "For my inbox", media: [{ url: "http://127.0.0.1:1/clip.mp4", type: "video" }], options: { tiktok: { privacy: "SELF_ONLY", inbox: true } }, consent: true });
  assert.deepEqual([inbox.state, (await zernio.look(inbox.id)).state], ["inbox", "inbox"]);
});

test("TikTok taking longer than Zernio waits is not a failure: the post is followed on", async () => {
  stand.control.steps = 0;
  const slow = await zernio.post({ account: "1001", network: "x", text: "Big video. fail: Publishing failed during platform API call (timeout waiting for platform response)" });
  assert.deepEqual([slow.state, slow.error], ["sending", ""]);
});

test("a scheduled post is taken back by its own id; one that is out is not, and says so", async () => {
  const later = await zernio.post({ account: "1001", network: "x", text: "Take me back", when: soon() });
  await zernio.cancel(later.id);
  assert.equal(stand.posts.get(later.id).deleted, true);
  stand.control.steps = 0;
  const out = await zernio.post({ account: "1001", network: "x", text: "Already out" });
  await assert.rejects(zernio.cancel(out.id), { status: 409, message: "It is no longer scheduled at the posting service: it may be on its way out already. Look there." });
});

test("what Zernio does not take comes back in its own words", async () => {
  await assert.rejects(zernio.post({ account: "1004", network: "instagram", text: "No picture" }), { status: 422, message: "The posting service did not take it: At least one media item is required" });
});

// The app does not name the service it posts through. Its own words may: they lose the name too.
test("the service's own words reach a screen without its name", async () => {
  stand.control.refuse = { 1001: "Zernio could not post this. Reconnect the account in Zernio." };
  await assert.rejects(zernio.post({ account: "1001", network: "x", text: "Named" }), { status: 422, message: "The posting service did not take it: The posting service could not post this. Reconnect the account in the posting service." });
  stand.control.refuse = {};
  stand.control.steps = 0;
  const failed = await zernio.post({ account: "1001", network: "x", text: "Named too. fail: zernio lost the account" });
  assert.deepEqual([failed.state, failed.error], ["failed", "The posting service lost the account"]);
});

test("busy is said as busy, no answer at all as not reached, and a post that got no answer as not known", async () => {
  stand.control.busy = true;
  await assert.rejects(zernio.accounts(), { status: 429, message: "The posting service asks to wait: Rate limit exceeded. Retry in 49 seconds." });
  stand.control.busy = false;
  stand.control.down = true;
  await assert.rejects(zernio.accounts(), (err) => err instanceof Unreachable && err.message === "The posting service could not be reached. Nothing was sent.");
  // A post whose connection dropped after it was sent: Zernio may have it, so it is not known, never "nothing was sent".
  await assert.rejects(zernio.post({ account: "1001", network: "x", text: "Dropped" }), { status: 504, unknown: true, message: UNKNOWN });
  stand.control.down = false;
  assert.equal(UNKNOWN, "The posting service has not said how it went. Look there before you post it again.");
  // Nobody there at all: then nothing can have been sent.
  const gone = http.createServer();
  await new Promise((done) => gone.listen(0, "127.0.0.1", done));
  const port = gone.address().port;
  await new Promise((done) => gone.close(done));
  const nobody = new Zernio({ base: `http://127.0.0.1:${port}/api/v1`, key: KEY });
  await assert.rejects(nobody.post({ account: "1001", network: "x", text: "Nobody there" }), (err) => err instanceof Unreachable && err.message === "The posting service could not be reached. Nothing was sent.");
});
