// A stand-in for Zernio, the service the Socials tab posts through. It answers on this Mac only: nothing goes
// online, nothing is connected and nothing is ever posted. It speaks as Zernio's own reference describes
// (docs.zernio.com and zernio.com/openapi.yaml, read 30 Nov 2026); what the reference leaves open is marked
// "assumed" below.
//
//   const zernio = await fakeZernio();
//   zernio.base      where it answers: goes into the check server's config as socials.base
//   zernio.calls     every call it got: { method, path, query, key, body }
//   zernio.uploads   every file that was handed over: { name, type, key, bytes } (key: there should be none)
//   zernio.posts     every post it took, by its id: { id, body, state, looks, when, fails, deleted }
//   zernio.control   key: the key it takes. accounts: the connected accounts. profiles: the profiles. steps: how
//                    many looks a post stays "processing" (0: Post now answers at once how it went). hold: nothing
//                    gets further. busy: it answers "wait" (429). down: no answer at all (the connection is
//                    dropped). failFor: { accountId: WORDS } lets that account's posts fail, with WORDS as the
//                    reason. refuse: { accountId: WORDS } does not take that account's posts at all (400).
//                    noFiles: a file that is handed over is not taken (500). pay: { platform: REASON } answers a
//                    connect of that platform with 402. lateAddress: a post that is out has no address on the first
//                    look (like TikTok, which gives it some minutes later). tracks: TikTok's trending commercial
//                    tracks, as the service lists them. noMusic: WORDS: it hands no tracks out, with WORDS as the
//                    reason (an account that is not connected through TikTok's business app). creator: what
//                    TikTok says a TikTok account may do (see CREATOR; null: it cannot be asked, 500). lose: that many posts are taken, and the
//                    answer never comes (the connection is dropped after the post was made). linkedin: your
//                    LinkedIn numbers: { days: [{ date: "YYYY-MM-DD", impressions, reach, reactions, comments,
//                    shares, saves, sends }], scope (false: LinkedIn has not allowed the read, 403), plan (false:
//                    the plan has no analytics, 402) }.
// A scheduled post goes out by itself once its time has come, like at the real service.
// A post that comes with an Idempotency-Key it has seen is not made again: the first one is handed back (200).
// A post whose words hold "fail: WORDS" fails, with WORDS as the reason.
import http from "node:http";

export const ACCOUNTS = [
  { _id: "1001", platform: "twitter", profileId: "p1", displayName: "Sam", username: "sam_builds", isActive: true, enabled: true },
  { _id: "1002", platform: "linkedin", profileId: "p1", displayName: "Sam N.", username: "", isActive: true, enabled: true },
  { _id: "1003", platform: "tiktok", profileId: "p1", displayName: "North Wind", username: "northwind", isActive: true, enabled: true },
  { _id: "1004", platform: "instagram", profileId: "p1", displayName: "North Wind", username: "northwind.studio", isActive: true, enabled: true },
  // Connected at Zernio, but not one of the four networks the tab posts to.
  { _id: "1005", platform: "threads", profileId: "p1", displayName: "North Wind", username: "northwind.studio", isActive: true, enabled: true },
];

/** TikTok's trending commercial tracks, as the service lists them (docs.zernio.com/platforms/tiktok/locations-music, read 2 Dec 2026). The second has no clip. */
export const TRACKS = [
  { id: "7212345678901234567", commercialMusicId: "7012345678901234567", name: "Paper Planes at Night", artist: "Lena Mori", durationSec: 30, genres: ["pop"], previewUrl: "https://127.0.0.1:9/music/full-1.mp3", thumbnailUrl: "https://127.0.0.1:9/music/1.jpg", rank: 1, clip: { id: "7312345678901234567", durationSec: 15, previewUrl: "https://127.0.0.1:9/music/clip-1.mp3" } },
  { id: "7212345678901234568", commercialMusicId: "7012345678901234568", name: "Slow Strings", artist: "The Quiet Hours", durationSec: 42, genres: ["ambient"], previewUrl: "https://127.0.0.1:9/music/full-2.mp3", thumbnailUrl: "https://127.0.0.1:9/music/2.jpg", rank: 2 },
  { id: "7212345678901234569", commercialMusicId: "7012345678901234569", name: "Lo-fi Keys", artist: "Deskwork", durationSec: 28, genres: ["lofi"], previewUrl: "https://127.0.0.1:9/music/full-3.mp3", thumbnailUrl: "https://127.0.0.1:9/music/3.jpg", rank: 3, clip: { id: "7312345678901234569", durationSec: 20, previewUrl: "https://127.0.0.1:9/music/clip-3.mp3" } },
];

/**
 * What TikTok says a TikTok account may do (docs.zernio.com/platforms/tiktok/posts#creator-info, read 2 Dec 2026):
 * whether it takes more posts now, who may see a post, which interactions the creator left on in the TikTok app,
 * and which promotion labels the account has.
 */
export const CREATOR = { canPostMore: true, privacyLevels: ["PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS", "SELF_ONLY"], comment: true, duet: true, stitch: true, promo: ["brand_organic", "brand_content"], maxVideoDurationSec: 600 };
const LEVEL_WORDS = { PUBLIC_TO_EVERYONE: "Public To Everyone", MUTUAL_FOLLOW_FRIENDS: "Mutual Follow Friends", FOLLOWER_OF_CREATOR: "Follower Of Creator", SELF_ONLY: "Self Only" };
const PROMO_WORDS = { brand_organic: { label: "Your Brand", requires: ["is_brand_organic_post"] }, brand_content: { label: "Branded Content", requires: ["brand_partner_promote"] } };

const TIKTOK_NEEDS = ["privacy_level", "allow_comment", "content_preview_confirmed", "express_consent_given"];
const TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif", "video/mp4", "video/quicktime", "video/webm"];

export function fakeZernio({ key = "stand-in-key", accounts = ACCOUNTS, profiles = [{ _id: "p1", name: "Personal Brand" }], steps = 1 } = {}) {
  const calls = [];
  const uploads = [];
  const posts = new Map();
  const control = { key, accounts, profiles, steps, hold: false, busy: false, down: false, noFiles: false, failFor: {}, refuse: {}, pay: {}, lateAddress: false, tracks: TRACKS, noMusic: "", creator: { ...CREATOR }, lose: 0, linkedin: { days: [], scope: true, plan: true } };
  const keyed = new Map(); // Idempotency-Key -> the post it made
  let count = 0;

  const send = (res, status, body) => {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(body === undefined ? "" : JSON.stringify(body));
  };
  const wrong = (res, words, code = "invalid_field_value") => send(res, 400, { error: words, type: "invalid_request_error", code });
  /** What the real service says to a post it does not take (assumed words, after its reference). */
  const problemOf = (body) => {
    const target = body?.platforms?.[0];
    if (!Array.isArray(body?.platforms) || body.platforms.length !== 1 || !target?.accountId) return "platforms must hold the account to post to";
    const account = control.accounts.find((one) => one._id === String(target.accountId));
    if (!account) return "Account not found";
    if (target.platform !== account.platform) return "platform must match the account's platform";
    if (typeof body.content !== "string") return "content must be a string";
    const media = body.mediaItems || [];
    if (!Array.isArray(media) || media.some((item) => !/^https?:\/\//.test(String(item.url || "")) || !["image", "video", "gif"].includes(item.type))) return "mediaItems must be { url, type }";
    if (["tiktok", "instagram"].includes(account.platform) && !media.length) return "At least one media item is required";
    if (account.platform === "twitter" && [...body.content].length > 280) return "Text exceeds the 280 character limit";
    if (account.platform === "tiktok") {
      const settings = body.tiktokSettings || {};
      const missing = TIKTOK_NEEDS.find((name) => settings[name] === undefined);
      if (missing) return `tiktokSettings.${missing} is required`;
      if (settings.content_preview_confirmed !== true || settings.express_consent_given !== true) return "content_preview_confirmed and express_consent_given must be true";
      const video = media.some((item) => item.type === "video");
      if (video && (typeof settings.allow_duet !== "boolean" || typeof settings.allow_stitch !== "boolean")) return "allow_duet and allow_stitch are required for videos";
      // TikTok's Business app, which every new connection goes through: a video posted directly is for everyone,
      // and the AI label goes on videos only.
      if (video && !settings.draft && settings.privacy_level !== "PUBLIC_TO_EVERYONE") return "TikTok Business app accounts publish videos as public only";
      if (!video && !settings.draft && settings.video_made_with_ai === true) return "video_made_with_ai is not accepted on photo posts";
      // Who may see it is one of the values TikTok reports for the creator (the reference gives these words).
      if (control.creator && !control.creator.privacyLevels.includes(settings.privacy_level)) return `Selected privacy level '${settings.privacy_level}' is not available for this creator. Available options: ${control.creator.privacyLevels.join(", ")}`;
      // The promotion label (assumed words, after its reference): one of three, and branded content is never private.
      if (settings.commercialContentType !== undefined && !["none", "brand_organic", "brand_content"].includes(settings.commercialContentType)) return "commercialContentType must be none, brand_organic or brand_content";
      if (!settings.draft && (settings.commercialContentType === "brand_content" || settings.brandPartnerPromote === true) && settings.privacy_level === "SELF_ONLY") return "Branded content cannot be posted with privacy_level SELF_ONLY";
      // The cover's frame, music and a track (assumed words, after its reference).
      if (settings.video_cover_timestamp_ms !== undefined && (!video || typeof settings.video_cover_timestamp_ms !== "number")) return "video_cover_timestamp_ms is a number, for video posts";
      if (settings.auto_add_music !== undefined && video) return "auto_add_music is for photo carousels only";
      if (settings.musicSoundInfo !== undefined && typeof settings.musicSoundInfo?.musicSoundId !== "string") return "musicSoundInfo.musicSoundId is required";
      if (settings.musicSoundInfo?.musicSoundVolume !== undefined && !video) return "musicSoundInfo.musicSoundVolume is for video posts only";
      if (settings.videoOriginalSoundVolume !== undefined && (!video || !settings.musicSoundInfo)) return "videoOriginalSoundVolume requires musicSoundInfo, on a video post";
    }
    if (body.scheduledFor && body.publishNow) return "send publishNow or scheduledFor, not both"; // (assumed: the reference says publishNow wins)
    return "";
  };
  /** A post as the service shows it: one entry, the account's. */
  const view = (post) => {
    const target = post.body.platforms[0];
    const draft = Boolean(post.body.tiktokSettings?.draft);
    const entry = { platform: target.platform, accountId: target.accountId, status: post.state };
    if (post.state === "published") {
      entry.platformPostUrl = draft || (control.lateAddress && !post.after) ? null : `https://social.example/${target.platform}/${post.id}`;
      if (draft) entry.platformSpecificData = { isDraft: true };
    }
    if (post.state === "failed") Object.assign(entry, { errorMessage: post.fails, errorCategory: "user_content", errorSource: "user" });
    const status = post.state === "pending" && post.when && Date.parse(post.when) > Date.now() ? "scheduled" : ["published", "failed"].includes(post.state) ? post.state : "publishing";
    return { _id: post.id, status, content: post.body.content, ...(post.when ? { scheduledFor: post.when } : {}), platforms: [entry] };
  };
  /** One look further: a post whose time has come gets on its way, and one on its way gets out (or fails). */
  const further = (post) => {
    if (post.state === "pending" && post.when && Date.parse(post.when) <= Date.now()) post.state = "processing";
    if (post.state === "processing" && !control.hold) {
      post.looks += 1;
      if (post.looks > control.steps) post.state = post.fails ? "failed" : "published";
    } else if (post.state === "published") post.after = (post.after || 0) + 1; // looks since it is out
  };

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://stand-in");
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      const raw = Buffer.concat(chunks);
      const root = `http://127.0.0.1:${server.address().port}`;
      if (control.down) return void req.socket.destroy();
      // A file goes to the address the service handed out for it: no key there, like the real one.
      const put = /^\/put\/(\d+)\/(.+)$/.exec(url.pathname);
      if (req.method === "PUT" && put) {
        if (control.noFiles) return send(res, 500);
        uploads.push({ name: decodeURIComponent(put[2]), type: req.headers["content-type"] || "", key: req.headers.authorization || "", bytes: raw });
        res.writeHead(200, { ETag: `"${put[1]}"` });
        return res.end();
      }
      const body = raw.length && /json/.test(req.headers["content-type"] || "") ? JSON.parse(raw.toString("utf8")) : null;
      calls.push({ method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), key: req.headers.authorization || "", body });
      if (control.busy) return send(res, 429, { error: "Rate limit exceeded. Retry in 49 seconds.", type: "rate_limit_error", code: "rate_limit_exceeded" });
      // (assumed: the reference gives the number and the shape, not these words)
      if (req.headers.authorization !== `Bearer ${control.key}`) return send(res, 401, { error: "Invalid API key", type: "authentication_error", code: "invalid_api_key" });
      const at = url.pathname.replace(/^\/api\/v1/, "");

      if (req.method === "GET" && at === "/profiles") return send(res, 200, { profiles: control.profiles });
      if (req.method === "POST" && at === "/profiles") {
        if (!body?.name) return wrong(res, "name is required");
        const profile = { _id: `p${control.profiles.length + 1}`, name: body.name };
        control.profiles.push(profile);
        return send(res, 201, { message: "Profile created successfully", profile });
      }
      const connect = /^\/connect\/([a-z]+)$/.exec(at);
      if (req.method === "GET" && connect) {
        const profileId = url.searchParams.get("profileId");
        if (!control.profiles.some((one) => one._id === profileId)) return send(res, 404, { error: "Profile not found", type: "not_found", code: "profile_not_found" });
        if (!/^https?:\/\//.test(url.searchParams.get("redirect_url") || "")) return wrong(res, "redirect_url must be an absolute URL", "INVALID_REDIRECT_URL");
        const reason = control.pay[connect[1]];
        if (reason) return send(res, 402, { error: "A payment method is required", type: "invalid_request_error", code: "PAYMENT_REQUIRED", reason, dashboard_url: "https://zernio.com/dashboard/billing" });
        return send(res, 200, { authUrl: `https://connect.example/${connect[1]}/authorize?profile=${profileId}` });
      }
      if (req.method === "GET" && at === "/accounts") return send(res, 200, { accounts: control.accounts, hasAnalyticsAccess: false });
      // TikTok's trending commercial tracks, for one TikTok account and a country.
      const music = /^\/accounts\/([^/]+)\/tiktok\/commercial-music$/.exec(at);
      if (req.method === "GET" && music) {
        const account = control.accounts.find((one) => one._id === music[1]);
        if (!account) return send(res, 404, { error: "Account not found", type: "not_found", code: "account_not_found" });
        if (account.platform !== "tiktok") return wrong(res, "This account is not a TikTok account");
        if (control.noMusic) return wrong(res, control.noMusic, "tiktok_business_required");
        return send(res, 200, { tracks: control.tracks });
      }
      // What TikTok says the account may do, for a video or for pictures.
      const creator = /^\/accounts\/([^/]+)\/tiktok\/creator-info$/.exec(at);
      if (req.method === "GET" && creator) {
        const account = control.accounts.find((one) => one._id === creator[1]);
        if (!account) return send(res, 404, { error: "Account not found", type: "not_found", code: "account_not_found" });
        if (account.platform !== "tiktok") return wrong(res, "This account is not a TikTok account");
        const photo = url.searchParams.get("mediaType") === "photo";
        const toggle = (enabled, label) => ({ enabled, required: true, default: false, label });
        const told = control.creator;
        // creator: null: TikTok cannot be asked right now.
        if (!told) return send(res, 500, { error: "TikTok creator info is not available right now", type: "api_error" });
        return send(res, 200, {
          creator: { nickname: told.nickname ?? account.displayName, isVerified: false, canPostMore: told.canPostMore },
          privacyLevels: told.privacyLevels.map((value) => ({ value, label: LEVEL_WORDS[value] || value })),
          postingLimits: { maxVideoDurationSec: told.maxVideoDurationSec, interactionSettings: { allow_comment: toggle(told.comment, "Allow Comment"), allow_duet: photo ? null : toggle(told.duet, "Allow Duet"), allow_stitch: photo ? null : toggle(told.stitch, "Allow Stitch") } },
          commercialContentTypes: [{ value: "none", label: "No Commercial Content" }, ...told.promo.map((value) => ({ value, ...PROMO_WORDS[value] }))],
        });
      }
      // LinkedIn's numbers for every post the member wrote, as totals between two days (docs.zernio.com
      // analytics/get-linkedin-aggregate-analytics, read 7 Dec 2026). The fields of a total are the reference's; how a
      // day is kept here, the words of the problems and the "note" are assumed. Only TOTAL is answered here.
      const numbers = /^\/accounts\/([^/]+)\/linkedin-aggregate-analytics$/.exec(at);
      if (req.method === "GET" && numbers) {
        const account = control.accounts.find((one) => one._id === numbers[1]);
        if (!account) return send(res, 404, { error: "Account not found", type: "not_found", code: "account_not_found" });
        if (account.platform !== "linkedin") return wrong(res, "This endpoint is only for LinkedIn personal accounts", "invalid_account");
        if (!control.linkedin.plan) return send(res, 402, { error: "Analytics access required", type: "invalid_request_error", code: "analytics_access_required" });
        if (!control.linkedin.scope) return send(res, 403, { error: "Missing required LinkedIn scope", type: "permission_error", code: "missing_scope", requiredScope: "r_member_postAnalytics", action: "reconnect" });
        const query = url.searchParams;
        const aggregation = query.get("aggregation") || "TOTAL";
        if (aggregation !== "TOTAL") return wrong(res, "This stand-in answers TOTAL only", "invalid_aggregation");
        const from = query.get("fromDate") || query.get("startDate") || "";
        const to = query.get("toDate") || query.get("endDate") || new Date().toISOString().slice(0, 10);
        for (const [param, value] of [["fromDate", from], ["toDate", to]]) if (value && !/^\d{4}-\d{2}-\d{2}$/.test(value)) return send(res, 400, { error: `${param} must be YYYY-MM-DD`, code: "invalid_date", param, type: "invalid_request_error" });
        const sum = (name) => control.linkedin.days.filter((one) => (!from || one.date >= from) && one.date < to).reduce((all, one) => all + (Number(one[name]) || 0), 0);
        const totals = { impressions: sum("impressions"), reach: sum("reach"), reactions: sum("reactions"), comments: sum("comments"), shares: sum("shares"), saves: sum("saves"), sends: sum("sends") };
        const engaged = totals.reactions + totals.comments + totals.shares + totals.saves + totals.sends;
        const engagementRate = totals.impressions ? Math.round((engaged / totals.impressions) * 10_000) / 100 : 0;
        return send(res, 200, { accountId: account._id, platform: "linkedin", accountType: "personal", username: account.username, aggregation, dateRange: { from, to }, analytics: { ...totals, engagementRate }, note: "Covers every post the member authored.", lastUpdated: new Date().toISOString() });
      }
      if (req.method === "POST" && at === "/media/presign") {
        if (!body?.filename) return wrong(res, "filename is required");
        if (!TYPES.includes(body.contentType)) return wrong(res, "Invalid contentType");
        count += 1;
        const name = encodeURIComponent(body.filename);
        return send(res, 200, { uploadUrl: `${root}/put/${count}/${name}`, publicUrl: `${root}/media/${count}/${name}`, key: `temp/${count}_${body.filename}`, expiresIn: 3600 });
      }
      if (req.method === "POST" && at === "/posts") {
        // The same key again: the first post is handed back, and nothing is made (the reference: 200).
        const idem = String(req.headers["idempotency-key"] || "");
        calls.at(-1).idem = idem;
        if (idem && keyed.has(idem)) {
          // (This answer can be lost on its way too.)
          if (control.lose > 0) {
            control.lose -= 1;
            return void req.socket.destroy();
          }
          return send(res, 200, { post: view(keyed.get(idem)) });
        }
        const problem = problemOf(body) || control.refuse[String(body.platforms[0].accountId)] || "";
        if (problem) return wrong(res, problem);
        const when = body.publishNow ? "" : body.scheduledFor || "";
        count += 1;
        const id = `post-${count}`;
        // TikTok's own daily limit, in the words the reference gives for it.
        const full = body.platforms[0].platform === "tiktok" && control.creator?.canPostMore === false ? "You have created too many posts in the last 24 hours via the API." : "";
        const fails = /fail: (.*)/.exec(body.content)?.[1] || control.failFor[String(body.platforms[0].accountId)] || full;
        const post = { id, body, looks: 0, state: "pending", when, fails };
        posts.set(id, post);
        if (idem) keyed.set(idem, post);
        // Post now publishes inside the request: with no steps it answers how it went. (assumed: here it may
        // also answer while the network is still at it, so that following a post is checked too)
        if (!when || Date.parse(when) <= Date.now()) {
          post.state = "processing";
          if (control.steps === 0 && !control.hold) post.state = fails ? "failed" : "published";
        }
        const failed = post.state === "failed";
        // The post is made, and the answer is lost on its way.
        if (control.lose > 0) {
          control.lose -= 1;
          return void req.socket.destroy();
        }
        return send(res, failed ? 207 : 201, { message: failed ? "Post created but publishing failed" : when ? "Post scheduled successfully" : "Post created", post: view(post) });
      }
      const one = /^\/posts\/([^/]+)$/.exec(at);
      const post = one ? posts.get(decodeURIComponent(one[1])) : null;
      if (one && (!post || post.deleted)) return send(res, 404, { error: "Post not found", type: "not_found", code: "post_not_found" });
      if (req.method === "GET" && one) {
        further(post);
        return send(res, 200, { post: view(post) });
      }
      if (req.method === "DELETE" && one) {
        if (post.state === "published") return wrong(res, "Published posts cannot be deleted. Use unpublish instead.");
        post.deleted = true;
        return send(res, 200, { message: "Post deleted successfully" });
      }
      return send(res, 404, { error: "Not found", type: "not_found" });
    });
  });

  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () =>
      resolve({
        calls,
        uploads,
        posts,
        control,
        base: `http://127.0.0.1:${server.address().port}/api/v1`,
        stop: () => server.close(),
      }),
    );
  });
}
