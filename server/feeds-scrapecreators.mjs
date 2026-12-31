// ScrapeCreators, the service the Socials deck reads TikTok, Instagram, YouTube and LinkedIn through, with your
// own key. It reads what is public on those networks. None of your own accounts is used for it.
//
// How the service is spoken to was read from its reference (docs.scrapecreators.com) on 25 Nov 2026. None of it
// was seen from the real service yet: the checks speak to a stand-in (server/tests/fake-scrapecreators.mjs).
// - the key:               the header "x-api-key"
// - every answer:          { success, credits_remaining, credits_charged, … }. One read is one request (credit).
// - how many are left:     GET {base}/v1/account/credit-balance            -> { creditCount }   (costs nothing)
// - trending on TikTok:    GET {base}/v1/tiktok/get-trending-feed?region=US -> { aweme_list: [video] }
// - a search on TikTok:    GET {base}/v1/tiktok/search/keyword?query=…&sort_by=relevance|most-liked|date-posted
//                              &date_posted=yesterday|this-week|this-month|…&cursor=N
//                                                                           -> { search_item_list: [{ aweme_info: video }], cursor }
//     a video:             { aweme_id, desc, create_time, create_time_utc, author: { unique_id, nickname,
//                            avatar_thumb: { url_list } }, statistics: { play_count, digg_count, comment_count,
//                            share_count }, video: { cover: { url_list }, duration (ms) }, music: { title },
//                            url (trending) or share_url (a search) }
// - trending reels:        GET {base}/v1/instagram/reels/trending          -> { reels: [{ id, shortcode, caption,
//                              user: { username, full_name, profile_pic_url }, like_count, comment_count,
//                              play_count, image_url, url, taken_at }] }
// - trending Shorts:       GET {base}/v1/youtube/shorts/trending           -> { shorts: [{ id, title, url, thumbnail,
//                              viewCountInt, likeCountInt, commentCountInt, publishDate, durationMs,
//                              channel: { title, handle, url } }] }
// - a search on LinkedIn:  GET {base}/v1/linkedin/search/posts?query=…&date_posted=last-day|last-week|…&cursor=N
//                                                                           -> { posts: [{ url, description, datePublished,
//                              author: { name, url, image }, likeCount, commentCount, image }], cursor }
// - your own LinkedIn (read 7 Dec 2026): GET {base}/v1/linkedin/profile?url=https://www.linkedin.com/in/NAME/
//                              -> { name, image, recentPosts: [{ title (a cut excerpt), activityType, link, image }] },
//                          then each post: GET {base}/v1/linkedin/post?url=LINK -> { activityUrn, url, headline,
//                              description, datePublished, likeCount, commentCount, author: { name, url } }.
//                          That recentPosts holds your own latest posts, newest first, is assumed.
// - a problem:             401 (the key), 402 (no requests left), anything else with "message"
import { LINKEDIN_MINE, PEOPLE_POSTS } from "../web/feeds-rules.js";

const failure = (status, message) => Object.assign(new Error(message), { status });

/** The connection dropped, or the service gave no answer: nothing was read. */
export class Unreachable extends Error {}

const first = (list) => (Array.isArray(list) && list.length ? String(list[0] || "") : "");
const when = (value) => {
  const time = typeof value === "number" ? new Date(value * 1000) : new Date(value || NaN);
  return Number.isNaN(time.getTime()) ? "" : time.toISOString();
};
/** The numbers a service really gave: one it left out (or said "null" to) is not shown as zero. */
const numbers = (all) => Object.fromEntries(Object.entries(all).filter(([, value]) => value !== null && value !== undefined));

function tiktokVideo(video) {
  const author = video.author || {};
  const handle = String(author.unique_id || "");
  return {
    id: String(video.aweme_id),
    network: "tiktok",
    kind: "video",
    url: String(video.url || video.share_url || (handle ? `https://www.tiktok.com/@${handle}/video/${video.aweme_id}` : "")),
    text: String(video.desc || ""),
    at: when(video.create_time_utc || video.create_time),
    author: { name: String(author.nickname || ""), handle, avatar: first(author.avatar_thumb?.url_list) || first(author.avatar_medium?.url_list), url: handle ? `https://www.tiktok.com/@${handle}` : "" },
    stats: numbers({ views: video.statistics?.play_count, likes: video.statistics?.digg_count, replies: video.statistics?.comment_count, shares: video.statistics?.share_count }),
    cover: first(video.video?.cover?.url_list) || first(video.image_post_info?.images?.[0]?.display_image?.url_list),
    sound: String(video.music?.title || ""),
    seconds: Math.round((Number(video.video?.duration) || 0) / 1000),
  };
}

function reel(item) {
  const user = item.user || {};
  const handle = String(user.username || "");
  return {
    id: String(item.id || item.pk || item.shortcode),
    network: "instagram",
    kind: "video",
    url: String(item.url || (item.shortcode ? `https://www.instagram.com/reel/${item.shortcode}/` : "")),
    text: String(item.caption || ""),
    at: when(item.taken_at),
    author: { name: String(user.full_name || ""), handle, avatar: String(user.profile_pic_url || ""), url: handle ? `https://www.instagram.com/${handle}/` : "" },
    stats: numbers({ views: item.play_count ?? item.ig_play_count, likes: item.like_count, replies: item.comment_count }),
    cover: String(item.image_url || item.image_versions2?.candidates?.[0]?.url || ""),
    sound: String(item.clips_metadata?.original_sound_info?.original_audio_title || item.clips_metadata?.music_info?.music_asset_info?.title || ""),
    seconds: 0,
  };
}

function short(item) {
  const channel = item.channel || {};
  return {
    id: String(item.id),
    network: "youtube",
    kind: "video",
    url: String(item.url || `https://www.youtube.com/watch?v=${item.id}`),
    text: String(item.title || ""),
    at: when(item.publishDate),
    author: { name: String(channel.title || ""), handle: String(channel.handle || "").replace(/^@/, ""), avatar: "", url: String(channel.url || "") },
    stats: numbers({ views: item.viewCountInt, likes: item.likeCountInt, replies: item.commentCountInt }),
    cover: String(item.thumbnail || ""),
    sound: "",
    seconds: Math.round((Number(item.durationMs) || 0) / 1000),
  };
}

/** How many follow a writer, when the service says so: a whole number, 0 or more. Else nothing. */
const followersOf = (value) => (value === null || value === undefined || value === "" || !(Number(value) >= 0) ? {} : { followers: Math.round(Number(value)) });

function linkedinPost(post) {
  const author = post.author || {};
  const picture = String(post.image || first(post.images) || "");
  return {
    id: /activity-(\d+)/.exec(String(post.url || ""))?.[1] || String(post.url || ""),
    network: "linkedin",
    kind: "post",
    url: String(post.url || ""),
    text: String(post.description || ""),
    at: when(post.datePublished),
    author: { name: String(author.name || ""), handle: "", avatar: String(author.image || ""), url: String(author.url || ""), ...followersOf(author.followers) },
    stats: numbers({ likes: post.likeCount, replies: post.commentCount }),
    media: picture ? [{ type: "photo", url: picture }] : [],
  };
}

/**
 * One of your own LinkedIn posts: as the post reads on its own when it could be read, else what your profile
 * says of it (its cut excerpt, without numbers).
 */
function minePost(listed, post, profile) {
  const url = String(post?.url || listed.link || "");
  return {
    id: /activity[-:](\d+)/.exec(`${post?.activityUrn || ""} ${url}`)?.[1] || url,
    network: "linkedin",
    kind: "post",
    url,
    text: String(post?.description || post?.headline || listed.title || ""),
    at: when(post?.datePublished),
    author: { name: String(post?.author?.name || profile.name || ""), handle: "", avatar: String(profile.image || ""), url: String(post?.author?.url || "") },
    stats: numbers({ likes: post?.likeCount, replies: post?.commentCount }),
    media: listed.image ? [{ type: "photo", url: String(listed.image) }] : [],
  };
}

export class ScrapeCreators {
  constructor({ base, key }) {
    this.base = String(base || "https://api.scrapecreators.com").replace(/\/+$/, "");
    this.key = key;
  }

  async #get(route, query = {}) {
    const url = new URL(this.base + route);
    for (const [name, value] of Object.entries(query)) if (value !== undefined && value !== "") url.searchParams.set(name, String(value));
    let res;
    try {
      res = await fetch(url, { headers: { "x-api-key": this.key }, signal: AbortSignal.timeout(45_000) });
    } catch (err) {
      throw new Unreachable(`ScrapeCreators did not answer. ${err?.cause?.code || err?.message || ""}`.trim());
    }
    const text = await res.text();
    let body = {};
    try {
      body = JSON.parse(text);
    } catch {
      // not JSON: the status says enough
    }
    if (res.status === 401) throw failure(401, "ScrapeCreators did not take your key. Copy it again from your ScrapeCreators account.");
    if (res.status === 402) throw failure(402, "Your requests at ScrapeCreators are used up. Buy more there, then refresh again.");
    const words = body.message || body.error || `It answered ${res.status}.`;
    if (res.status === 400) throw failure(400, `ScrapeCreators did not take this: ${words}`);
    if (!res.ok || body.success === false) throw failure(502, `ScrapeCreators could not read this: ${words}`);
    return body;
  }

  static #credits = (body) => ({ charged: body.credits_charged ?? 1, left: body.credits_remaining ?? null });

  /** How many requests are left. Costs nothing: this is how a key is tried. */
  async balance() {
    const body = await this.#get("/v1/account/credit-balance");
    return { left: Number(body.creditCount) || 0 };
  }

  /** What is trending on TikTok, as seen from a country. */
  async tiktokTrending({ region = "US" } = {}) {
    const body = await this.#get("/v1/tiktok/get-trending-feed", { region });
    return { items: (body.aweme_list || []).map(tiktokVideo), next: "", credits: ScrapeCreators.#credits(body) };
  }

  /** TikTok videos for what you look for. `sort`: relevance, most-liked or date-posted. `posted`: how old at most. */
  async tiktokSearch({ query, sort = "relevance", posted = "this-week", next = "" } = {}) {
    const body = await this.#get("/v1/tiktok/search/keyword", { query, sort_by: sort, date_posted: posted, cursor: next });
    const items = (body.search_item_list || []).map((one) => tiktokVideo(one.aweme_info || one));
    return { items, next: items.length && body.cursor !== undefined && body.cursor !== null ? String(body.cursor) : "", credits: ScrapeCreators.#credits(body) };
  }

  /** One account's own videos, newest first: yours, to see how each one did. `next`: where the last page ended. */
  async tiktokProfileVideos({ handle, next = "" } = {}) {
    const body = await this.#get("/v3/tiktok/profile/videos", { handle, sort_by: "latest", max_cursor: next });
    const items = (body.aweme_list || []).map(tiktokVideo);
    return { items, next: Number(body.has_more) && body.max_cursor ? String(body.max_cursor) : "", credits: ScrapeCreators.#credits(body) };
  }

  /** The reels that are trending on Instagram. */
  async instagramTrending() {
    const body = await this.#get("/v1/instagram/reels/trending");
    return { items: (body.reels || []).map(reel), next: "", credits: ScrapeCreators.#credits(body) };
  }

  /** The Shorts that are trending on YouTube. */
  async youtubeTrending() {
    const body = await this.#get("/v1/youtube/shorts/trending");
    return { items: (body.shorts || []).map(short), next: "", credits: ScrapeCreators.#credits(body) };
  }

  /**
   * Your own latest LinkedIn posts, as your public profile lists them, each with its reactions and comments: the
   * profile is read (1 request), then each post (1 request each, `most` at the most). A post that cannot be read
   * still shows, with what the profile says of it. `slug`: the end of your address, linkedin.com/in/SLUG.
   */
  async linkedinMine({ slug, most = LINKEDIN_MINE } = {}) {
    const profile = await this.#get("/v1/linkedin/profile", { url: `https://www.linkedin.com/in/${slug}/` });
    const credits = ScrapeCreators.#credits(profile);
    const listed = (Array.isArray(profile.recentPosts) ? profile.recentPosts : []).filter((one) => /^https:\/\/([a-z]+\.)?linkedin\.com\//.test(String(one?.link || ""))).slice(0, most);
    const items = [];
    for (const one of listed) {
      let post = null;
      try {
        post = await this.#get("/v1/linkedin/post", { url: one.link });
        const more = ScrapeCreators.#credits(post);
        credits.charged += more.charged;
        if (more.left !== null) credits.left = more.left;
      } catch (err) {
        // No key, no requests left, no answer: nothing more can be read. Anything else is this one post's.
        if (err instanceof Unreachable || [401, 402].includes(err?.status)) throw err;
      }
      items.push(minePost(one, post, profile));
    }
    return { items, next: "", credits };
  }

  /**
   * The latest posts of your people: each profile is read (1 request), and each of its latest `each` posts is read
   * for its numbers (1 request) only when it is not among `known` (what the feed showed before, kept as it was).
   * Newest first. A profile or a post that cannot be read is passed over; no key, no requests left or no answer
   * stops the read. `slugs`: the ends of their addresses, linkedin.com/in/SLUG.
   */
  async linkedinPeople({ slugs = [], known = [], each = PEOPLE_POSTS } = {}) {
    const had = new Map(known.map((item) => [item.url, item]));
    const credits = { charged: 0, left: null };
    const count = (body) => {
      const more = ScrapeCreators.#credits(body);
      credits.charged += more.charged;
      if (more.left !== null) credits.left = more.left;
    };
    const fatal = (err) => err instanceof Unreachable || [401, 402].includes(err?.status);
    const items = [];
    for (const slug of slugs) {
      let profile;
      try {
        profile = await this.#get("/v1/linkedin/profile", { url: `https://www.linkedin.com/in/${slug}/` });
        count(profile);
      } catch (err) {
        if (fatal(err)) throw err;
        continue;
      }
      const listed = (Array.isArray(profile.recentPosts) ? profile.recentPosts : []).filter((one) => /^https:\/\/([a-z]+\.)?linkedin\.com\//.test(String(one?.link || ""))).slice(0, each);
      for (const one of listed) {
        if (had.has(one.link)) {
          items.push(had.get(one.link));
          continue;
        }
        let post = null;
        try {
          post = await this.#get("/v1/linkedin/post", { url: one.link });
          count(post);
        } catch (err) {
          if (fatal(err)) throw err;
        }
        items.push({ ...minePost(one, post, profile), person: slug });
      }
    }
    // Newest first; one whose time is not known goes last.
    items.sort((a, b) => (b.at || "").localeCompare(a.at || ""));
    return { items, next: "", credits };
  }

  /** LinkedIn posts for what you look for. `posted`: last-hour, last-day, last-week, last-month or last-year. */
  async linkedinSearch({ query, posted = "last-day", next = "" } = {}) {
    const body = await this.#get("/v1/linkedin/search/posts", { query, date_posted: posted, cursor: next });
    const items = (body.posts || []).map(linkedinPost);
    return { items, next: items.length && body.cursor ? String(body.cursor) : "", credits: ScrapeCreators.#credits(body) };
  }
}
