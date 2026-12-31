// Zernio, the service the Socials tab posts through. Your accounts are connected to Zernio's own apps, which each
// network has approved: Connect in the tab opens the network's own page in your browser, and you allow it there.
// This app only hands Zernio what you chose to post, with your own Zernio key.
//
// How the service is spoken to was read from its reference (docs.zernio.com, zernio.com/openapi.yaml) on 30 Nov
// 2026. None of it was seen from the real service yet: the checks speak to a stand-in (server/tests/fake-zernio.mjs).
// - the key:            the header "Authorization: Bearer KEY"
// - a profile:          GET  {base}/profiles -> { profiles: [{ _id, name }] }; POST {base}/profiles { name } ->
//                       { profile: { _id } }. Accounts are connected into a profile.
// - connect:            GET  {base}/connect/{platform}?profileId=&redirect_url= -> { authUrl }: the network's own
//                       page. After it the browser is sent to redirect_url, with accountId (or error, error_message).
// - your accounts:      GET  {base}/accounts -> { accounts: [{ _id, platform, username, displayName, isActive,
//                       enabled, needsReconnection }] }
// - hand a file over:   POST {base}/media/presign { filename, contentType, size } -> { uploadUrl, publicUrl }, then
//                       the file itself goes to uploadUrl with PUT (no key there); publicUrl goes into the post
// - post:               POST {base}/posts { content, mediaItems, platforms: [{ platform, accountId }], publishNow |
//                       scheduledFor, tiktokSettings } -> 201, or 207 when it failed: { post: { _id, status,
//                       platforms: [{ status, platformPostUrl, errorMessage }] } }. Post now publishes inside the
//                       request, so its answer says how it went; that can take minutes.
// - how a post stands:  GET  {base}/posts/ID -> { post } as above. Entry: pending, processing, uploading,
//                       published, failed or cancelled. A TikTok inbox draft is "published" with
//                       platformSpecificData.isDraft.
// - take one back:      DELETE {base}/posts/ID (any post that is not out yet)
// - TikTok's cover and sound (read 2 Dec 2026): tiktokSettings.video_cover_timestamp_ms (the frame of a video that
//                       is its cover); auto_add_music (pictures only: TikTok picks the music); musicSoundInfo
//                       { musicSoundId, musicSoundVolume } with videoOriginalSoundVolume (a track from TikTok's
//                       commercial library; the two volumes are a video's). A draft for the inbox ignores them all.
// - what TikTok says an account may do (read 2 Dec 2026): GET {base}/accounts/ID/tiktok/creator-info?mediaType=
//                       photo|video -> { creator: { nickname, canPostMore }, privacyLevels: [{ value }],
//                       postingLimits: { maxVideoDurationSec, interactionSettings: { allow_comment: { enabled },
//                       allow_duet, allow_stitch } }, commercialContentTypes: [{ value }] }. TikTok asks an app to
//                       read it before it shows a post screen, and to offer only what it says.
// - TikTok's pictures:  `content` becomes the title (90 letters, hashtags taken out), tiktokSettings.description
//                       is the caption. The promotion label: tiktokSettings.commercialContentType "brand_organic"
//                       (your brand) or "brand_content" (a paid partnership); isBrandOrganicPost beside the
//                       second says both. With it TikTok adds no music of its own.
// - a safe second try:  the header "Idempotency-Key" (a key per post, up to 255 letters). The same key again within
//                       a day hands back the first post (200) and makes no second one.
// - TikTok's tracks:    GET  {base}/accounts/ID/tiktok/commercial-music?countryCode=US -> { tracks: [{ id, name,
//                       artist, durationSec, previewUrl, rank, clip: { id, durationSec, previewUrl } }] }: the 100
//                       trending ones, for accounts connected through TikTok's business app. A track is posted by
//                       its clip's id where it has one (the whole track's id has shown "not available in your
//                       country").
// - LinkedIn's numbers (read 7 Dec 2026, docs.zernio.com analytics/get-linkedin-aggregate-analytics): GET
//                       {base}/accounts/ID/linkedin-aggregate-analytics?aggregation=TOTAL&fromDate=&toDate=
//                       (YYYY-MM-DD, toDate not counted) -> { analytics: { impressions, reach, reactions, comments,
//                       shares, saves, sends, engagementRate } }: every post the member wrote, sent through Zernio or
//                       not. It needs LinkedIn's scope r_member_postAnalytics: without it 403 { code: "missing_scope",
//                       action: "reconnect" }. 402: the plan has no analytics.
// - a problem:          { error, type, code, reason }: 401 (the key), 402 (a card or money at Zernio), 403 (a
//                       network has not allowed it), 409 (the same words to the same account within a day), 429 (wait)
import fs from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { NETWORKS, TIKTOK_SEEN_BY } from "../web/socials-rules.js";

export { NETWORKS };

const failure = (status, message, more = {}) => Object.assign(new Error(message), { status, ...more });

/**
 * The service's own words, without its name. The app calls it "the posting service" on every screen and in every
 * message, so what the service says of itself is said the same way.
 */
const plain = (words) => String(words ?? "").replace(/\bzernio\b/gi, (name, at, all) => (at === 0 || /[.!?:]\s+$/.test(all.slice(0, at)) ? "The posting service" : "the posting service"));

/** The connection dropped, or the service gave no answer: nothing was sent. */
export class Unreachable extends Error {}

/** Zernio may have taken it all the same: where to look before it is posted again. */
export const UNKNOWN = "The posting service has not said how it went. Look there before you post it again.";

const BY_PLATFORM = new Map(Object.entries(NETWORKS).map(([id, net]) => [net.platform, id]));
const SEEN_BY = TIKTOK_SEEN_BY.map(([id]) => id);

const TYPES = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif", ".mp4": "video/mp4", ".m4v": "video/mp4", ".mov": "video/quicktime", ".webm": "video/webm" };
/** What a file is, by its ending: "image/png", "video/mp4"... or "" when the tab cannot post it. */
export const typeOf = (file) => TYPES[path.extname(String(file)).toLowerCase()] || "";

/** What Zernio asks money for, by its own reason: in plain words, with the one thing to do. */
const PAY = {
  twitter_passthrough: "X charges for each post, so the posting service asks for a card before it connects X. Add one there, then press Connect again.",
  free_tier_exceeded: "The posting service's free plan has room for 2 accounts. Add a card there for more, then press Connect again.",
  insufficient_balance: "X posts are paid from your balance at the posting service, and it is empty. Top it up there, then post again.",
};

/**
 * A post as Zernio wants it ordered: one account per post. `media`: [{ url, type }], addresses Zernio has. `when`: a
 * time to post at (left out: now). `options.tiktok`: { privacy, comment, duet, stitch, ai, inbox }, and where they
 * are set: title (the title of slides), promo (the promotion label: "brand", "paid" or "both"), cover (the frame of
 * a video that is its cover, in milliseconds), sound ("auto": TikTok picks music for pictures; "track": the one in
 * `track`, { id }), own ("mute": the clip's own sound goes, the track is all there is to hear). `consent`: you
 * looked at the post and agreed to TikTok's terms (TikTok takes no post without it).
 * Who may see a TikTok is your pick, never a guess: a post from here without it is refused.
 */
export function orderOf({ account, network, text = "", media = [], when = "", options = {}, consent = false }) {
  const net = NETWORKS[network];
  if (!net) throw failure(400, "That network is not one the tab posts to.");
  const order = { content: String(text), mediaItems: media.map(({ url, type }) => ({ url, type })), platforms: [{ platform: net.platform, accountId: String(account) }] };
  if (when) Object.assign(order, { scheduledFor: new Date(when).toISOString(), timezone: "UTC" });
  else order.publishNow = true;
  if (network === "tiktok") {
    const mine = options.tiktok || {};
    const video = media.some((item) => item.type === "video");
    // In the inbox you finish the post in the TikTok app: who can watch it, comments, the labels, a cover, music and
    // a track are all set there, so none of them is sent. TikTok's form is filled with the most private choice,
    // which every account has.
    const posted = mine.inbox !== true;
    const seen = SEEN_BY.includes(mine.privacy) ? mine.privacy : "";
    if (posted && !seen) throw failure(400, "Pick who can watch it on TikTok first.");
    const track = posted && mine.sound === "track" && mine.track?.id ? String(mine.track.id) : "";
    // A track under a video: quiet under the clip's own sound, or all there is to hear when that is muted.
    const muted = mine.own === "mute";
    const promo = posted ? PROMO[mine.promo] : undefined;
    // Slides have a title of their own: it goes as the post's words, the caption as the description. Without a
    // title the caption is both (TikTok cuts a title at 90 letters and takes the hashtags out).
    const title = video ? "" : [...String(mine.title ?? "").replace(/\s+/g, " ").trim()].slice(0, 90).join("");
    if (title) order.content = title;
    order.tiktokSettings = {
      privacy_level: posted ? seen : "SELF_ONLY",
      allow_comment: posted && mine.comment === true,
      // The AI label goes on videos only: for pictures it is set in the TikTok app (web/socials-rules.js says so
      // before posting).
      ...(video ? { allow_duet: posted && mine.duet === true, allow_stitch: posted && mine.stitch === true, video_made_with_ai: posted && mine.ai === true } : { media_type: "photo", description: String(text) }),
      ...(video && posted && Number.isFinite(mine.cover) ? { video_cover_timestamp_ms: mine.cover } : {}),
      // With a promotion label TikTok adds no music of its own (only a commercial track goes with it).
      ...(!video && posted && mine.sound === "auto" && !promo ? { auto_add_music: true } : {}),
      ...(track ? { musicSoundInfo: { musicSoundId: track, ...(video ? { musicSoundVolume: muted ? 100 : 30 } : {}) }, ...(video ? { videoOriginalSoundVolume: muted ? 0 : 100 } : {}) } : {}),
      ...(promo || {}),
      content_preview_confirmed: consent === true,
      express_consent_given: consent === true,
      ...(mine.inbox === true ? { draft: true } : {}),
    };
  }
  return order;
}

/** The promotion label, as TikTok's content disclosure: your brand, a paid partnership, or both. */
const PROMO = { brand: { commercialContentType: "brand_organic" }, paid: { commercialContentType: "brand_content" }, both: { commercialContentType: "brand_content", isBrandOrganicPost: true } };
const PROMO_OF = { brand_organic: "brand", brand_content: "paid" };

const ENTRY = { pending: "sending", processing: "sending", uploading: "sending", published: "published", failed: "failed", cancelled: "failed" };

/** How a post stands, from what Zernio says of it. Each post here has one account, so its one entry says it. */
function standing(post) {
  const entry = post?.platforms?.[0] || {};
  let state = ENTRY[entry.status] || "sending";
  let error = "";
  if (state === "failed") {
    error = plain(entry.errorMessage || (entry.status === "cancelled" ? "The posting service stopped it: the account may need to be connected again." : "No reason was given."));
    // A big video can take TikTok longer than Zernio waits for it: it may still go out, so it is followed on.
    if (/timeout waiting for platform/i.test(error)) [state, error] = ["sending", ""];
  }
  if (state === "sending" && post?.status === "scheduled") state = "scheduled";
  if (state === "published" && entry.platformSpecificData?.isDraft) state = "inbox"; // waits in your TikTok inbox
  return {
    state,
    url: state === "published" ? String(entry.platformPostUrl || "") : "",
    error,
    when: state === "scheduled" && post?.scheduledFor ? new Date(post.scheduledFor).toISOString() : "",
  };
}

export class Zernio {
  constructor({ base, key }) {
    this.base = String(base || "https://zernio.com/api/v1").replace(/\/+$/, "");
    this.key = key;
  }

  /**
   * `post`: the call that posts. Post now waits for the network, so it may take minutes, and when its answer does
   * not come Zernio may have the post all the same: that is said as not known, never as "nothing was sent".
   */
  async #ask(method, pathname, body, { post = false, key = "" } = {}) {
    let res;
    try {
      res = await fetch(`${this.base}${pathname}`, {
        method,
        headers: { Authorization: `Bearer ${this.key}`, ...(body ? { "Content-Type": "application/json" } : {}), ...(key ? { "Idempotency-Key": key } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(post ? 600_000 : 30_000),
      });
    } catch (err) {
      // Only a connection that never opened says for sure that Zernio has nothing.
      const never = ["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN"].includes(err?.cause?.code);
      if (post && !never) throw failure(504, UNKNOWN, { unknown: true });
      throw new Unreachable("The posting service could not be reached. Nothing was sent.");
    }
    const said = await res.json().catch(() => null);
    if (res.ok) return said;
    const words = plain(said?.error || said?.message || "").trim();
    if (res.status === 401) throw failure(401, "Your posting key was not accepted. Check it on the posting service's site, under API keys.");
    if (res.status === 402) throw failure(402, PAY[said?.reason] || PAY[said?.code] || `The posting service asks for a payment first: ${words || "look at its site"}.`);
    if (res.status === 429) throw failure(429, `The posting service asks to wait: ${words || "too many requests"}`);
    // The network has not allowed the posting service this read: connecting the account again asks for it.
    if (res.status === 403 && said?.code === "missing_scope") throw failure(403, words || "The network has not allowed this.", { code: "missing_scope", action: String(said?.action || "reconnect") });
    if (res.status === 404) throw failure(404, words || "The posting service does not have that.");
    // Asked again with a post's own key while Zernio is still at the first one: it has the post, and how it went
    // is not known yet.
    if (post && res.status === 409 && /idempotency/i.test(`${said?.code || ""} ${said?.type || ""} ${words}`)) throw failure(504, UNKNOWN, { unknown: true });
    if (res.status >= 500) {
      if (post) throw failure(502, UNKNOWN, { unknown: true });
      throw new Unreachable("The posting service has a problem of its own right now. Nothing was sent.");
    }
    throw failure(422, `The posting service did not take it: ${words || `it answered ${res.status}`}`);
  }

  /** Your accounts on the four networks, and the names of the other networks connected at Zernio. */
  async accounts() {
    const items = (await this.#ask("GET", "/accounts"))?.accounts || [];
    const mine = [];
    const more = new Set();
    for (const item of items) {
      // Switched off, or made by Zernio along with something else (an ad account): not one to post to.
      if (item.isActive === false || item.enabled === false || item.parentAccountId) continue;
      const network = BY_PLATFORM.get(item.platform);
      if (network) mine.push({ id: String(item._id), network, name: String(item.displayName || item.username || NETWORKS[network].name), handle: String(item.username || ""), ...(item.needsReconnection ? { again: true } : {}) });
      else if (item.platform) more.add(String(item.platform));
    }
    const order = Object.keys(NETWORKS);
    mine.sort((a, b) => order.indexOf(a.network) - order.indexOf(b.network));
    return { accounts: mine, more: [...more] };
  }

  /**
   * TikTok's trending commercial tracks for a country (two letters, the United States when none is said), read for
   * one TikTok account: [{ id, name, artist, seconds, rank, preview }]. The id is the one to post with: the track's
   * clip where it has one.
   */
  async music(account, country = "US") {
    const place = /^[a-z]{2}$/i.test(String(country || "")) ? String(country).toUpperCase() : "US";
    const said = await this.#ask("GET", `/accounts/${encodeURIComponent(String(account))}/tiktok/commercial-music?countryCode=${place}`);
    return (Array.isArray(said?.tracks) ? said.tracks : [])
      .slice(0, 100)
      .map((track) => ({ id: String(track?.clip?.id || track?.id || ""), name: String(track?.name || ""), artist: String(track?.artist || ""), seconds: Number(track?.clip?.durationSec ?? track?.durationSec) || 0, rank: Number(track?.rank) || 0, preview: String(track?.clip?.previewUrl || track?.previewUrl || "") }))
      .filter((track) => track.id && track.name);
  }

  /**
   * What TikTok says one of your TikTok accounts may do, for pictures ("photo") or a video: { name (its nickname),
   * more (TikTok takes more posts from it now), seenBy (who may see a post: TikTok's own words for it), comment,
   * duet, stitch (left on in the TikTok app), longest (a video, in seconds), promo (the promotion labels it has:
   * "brand", "paid") }.
   */
  async creator(account, kind = "photo") {
    const media = kind === "video" ? "video" : "photo";
    const said = await this.#ask("GET", `/accounts/${encodeURIComponent(String(account))}/tiktok/creator-info?mediaType=${media}`);
    const settings = said?.postingLimits?.interactionSettings || {};
    const on = (name, unsaid) => (settings[name] ? settings[name].enabled !== false : unsaid);
    return {
      name: String(said?.creator?.nickname || ""),
      more: said?.creator?.canPostMore !== false,
      seenBy: (Array.isArray(said?.privacyLevels) ? said.privacyLevels : []).map((level) => String(level?.value || "")).filter((value) => SEEN_BY.includes(value)),
      comment: on("allow_comment", true),
      duet: on("allow_duet", media === "video"),
      stitch: on("allow_stitch", media === "video"),
      longest: Number(said?.postingLimits?.maxVideoDurationSec) || 0,
      promo: (Array.isArray(said?.commercialContentTypes) ? said.commercialContentTypes : []).map((type) => PROMO_OF[type?.value]).filter(Boolean),
    };
  }

  /**
   * LinkedIn's numbers for one of your LinkedIn accounts: every post you wrote, sent from here or not, counted
   * between two days ("YYYY-MM-DD", `to` not counted). Gives { views, reach, reactions, comments, shares, saves,
   * sends, rate } (rate: the engagement rate in percent, as LinkedIn's numbers give it).
   */
  async linkedinTotals(account, { from, to }) {
    const query = new URLSearchParams({ aggregation: "TOTAL", fromDate: from, toDate: to });
    const said = await this.#ask("GET", `/accounts/${encodeURIComponent(String(account))}/linkedin-aggregate-analytics?${query}`);
    const of = said?.analytics || {};
    const count = (value) => {
      if (typeof value !== "number" && !(typeof value === "string" && value.trim())) return null;
      const n = Number(value);
      return Number.isFinite(n) && n >= 0 ? n : null;
    };
    return { views: count(of.impressions), reach: count(of.reach), reactions: count(of.reactions), comments: count(of.comments), shares: count(of.shares), saves: count(of.saves), sends: count(of.sends), rate: count(of.engagementRate) };
  }

  /** The profile your accounts are connected into: the first one at Zernio, or a new one named after this app. */
  async profile(name = "abracadabra") {
    const first = (await this.#ask("GET", "/profiles"))?.profiles?.[0];
    if (first?._id) return String(first._id);
    const made = await this.#ask("POST", "/profiles", { name });
    if (!made?.profile?._id) throw failure(502, "The posting service made no profile for your accounts. Look at its site.");
    return String(made.profile._id);
  }

  /** Where your browser goes to connect an account of `network`: the network's own page. `back`: where it is sent then. */
  async connect(network, back) {
    const net = NETWORKS[network];
    if (!net) throw failure(400, "That network is not one the tab posts to.");
    const query = new URLSearchParams({ profileId: await this.profile(), redirect_url: back });
    const said = await this.#ask("GET", `/connect/${net.platform}?${query}`);
    if (!/^https:\/\//.test(String(said?.authUrl || ""))) throw failure(502, `The posting service gave no page to connect ${net.name} on.`);
    return String(said.authUrl);
  }

  /** Hand a file over. Gives what goes into a post: { url, type }. */
  async upload(file, expectedHash, check = () => {}) {
    const type = typeOf(file);
    if (!type) throw failure(400, `${path.basename(file)} is not a picture or a video the tab can post.`);
    const bytes = await fs.promises.readFile(file);
    // Check the exact upload buffer, including the gap between preflight and dispatch.
    if (expectedHash && createHash("sha256").update(bytes).digest("hex") !== expectedHash)
      throw failure(409, "A saved Studio file changed. Review it again before publishing.");
    check();
    const place = await this.#ask("POST", "/media/presign", { filename: path.basename(file), contentType: type, size: bytes.length });
    check(); // a presign authorizes a separate request that carries the file
    if (!place?.uploadUrl || !place?.publicUrl) throw failure(502, "The posting service gave no place for the file.");
    let res;
    try {
      // The file's own address, handed out for this one file: the key does not go there.
      res = await fetch(place.uploadUrl, { method: "PUT", headers: { "Content-Type": type }, body: bytes, signal: AbortSignal.timeout(600_000) });
    } catch {
      throw new Unreachable("The file could not be handed to the posting service. Nothing was posted.");
    }
    if (!res.ok) throw failure(502, `The posting service did not take the file (it answered ${res.status}). Nothing was posted.`);
    return { url: String(place.publicUrl), type: type.startsWith("video/") ? "video" : type === "image/gif" ? "gif" : "image" };
  }

  /**
   * Post, now or at `when`. Gives the post's id at Zernio, and how it stands (see look). `key`: this post's own key.
   * Asked again with the same key, Zernio hands back the first post and makes no second one: a lost answer can be
   * asked for once more.
   */
  async post(what, { key = "" } = {}) {
    const said = await this.#ask("POST", "/posts", orderOf(what), { post: true, key: String(key || "").slice(0, 255) });
    if (!said?.post?._id) throw failure(502, UNKNOWN, { unknown: true });
    return { id: String(said.post._id), ...standing(said.post) };
  }

  /**
   * How a post stands: "sending", "scheduled" (with `when`), "published" (with `url`, which TikTok gives some minutes
   * later), "inbox" (it waits in your TikTok inbox) or "failed" (with `error`).
   */
  async look(id) {
    return standing((await this.#ask("GET", `/posts/${encodeURIComponent(id)}`))?.post);
  }

  /** Take a scheduled post back: Zernio deletes it. */
  async cancel(id) {
    try {
      await this.#ask("DELETE", `/posts/${encodeURIComponent(id)}`);
    } catch (err) {
      if ([404, 409, 422].includes(err?.status)) throw failure(409, "It is no longer scheduled at the posting service: it may be on its way out already. Look there.");
      throw err;
    }
  }
}
