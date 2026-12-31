// X's own API, which the Socials deck reads X through, with your own token.
//
// How the service is spoken to was read from its reference (docs.x.com) on 25 and 26 Nov 2026. The trends were
// read from the real service on 25 Nov 2026; a search was not yet: the checks speak to a stand-in
// (server/tests/fake-x.mjs).
// - the token:      the header "Authorization: Bearer TOKEN" (an app's own token is enough for all of this)
// - a search:       GET {base}/2/tweets/search/recent?query=…&max_results=10..100&sort_order=recency|relevancy
//                   -> { data: [{ id, text, created_at, author_id, public_metrics, attachments }],
//                        includes: { users, media }, meta: { result_count, next_token } }
//                   It looks at the last 7 days. Nothing found: no "data" at all. An answer only holds what the
//                   call names (expansions, tweet.fields, user.fields, media.fields).
// - good posts only: operators after the words of a search, so X itself hands out only what passes, and only
//                   that is paid for: "min_likes:N" (at least N likes; the names of X's own search page,
//                   "min_faves:", are refused), "lang:en", "-is:reply", "-is:retweet", "-is:nullcast" (no ads).
//                   A search may be 512 letters long. Whether X lets every app use every operator is not known:
//                   one it refuses is given up, and what it stood for is done here, on what came back.
// - trends:         GET {base}/2/trends/by/woeid/WOEID?max_trends=1..50
//                   -> { data: [{ trend_name, tweet_count? }], meta: { location: { name } } }
// - what was used:  GET {base}/2/usage/tweets. It reads no post: this is how a token is tried.
// - a problem:      401 (the token), 400 (the call, with its words), 429 (wait, with "x-rate-limit-reset"; or the
//                   "usage-capped" type when the credits or the spending limit at X are used up)
// - what it costs:  per thing that comes back: a post $0.005, an author $0.01; trends $0.01 a call. The same
//                   thing read twice in one day (UTC) is billed once, X says, "as a soft guarantee".
// Two things the reference does not settle, so both ways are read: the fields parameter is "tweet.fields" on one
// of its pages and "post.fields" on another, and a repost count is "retweet_count" or "repost_count".
import { X_COUNT, X_PRICE } from "../web/feeds-rules.js";

const failure = (status, message, more = {}) => Object.assign(new Error(message), { status, ...more });

/** The connection dropped, or the service gave no answer: nothing was read. */
export class Unreachable extends Error {}

/** Dollars for what came back: { posts, users, trends, owned }. `owned`: things of your own, read with your own sign-in. */
export const costOf = ({ posts = 0, users = 0, trends = 0, owned = 0 } = {}) => Math.round((posts * X_PRICE.post + users * X_PRICE.user + trends * X_PRICE.trends + owned * X_PRICE.owned) * 1000) / 1000;

const TIME = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });
/** Per address of the service: the name of the fields parameter it takes, once it has refused the usual one. */
const names = new Map();
/** Per address of the service: the operators of a search it did not take. Until the app starts again they are not asked for. */
const refusedOperators = new Map();

/**
 * The posts of an answer of X's, as the deck shows them. `keep(post)`: which of them are shown (it is handed a
 * post as X gives it). Gives { items, users }: `users` is how many authors came along.
 */
export function postsOf(body, keep = () => true) {
  const users = new Map((body.includes?.users || []).map((user) => [user.id, user]));
  const media = new Map((body.includes?.media || []).map((item) => [item.media_key, item]));
  const items = (body.data || []).filter(keep).map((post) => {
    const author = users.get(post.author_id) || {};
    const numbers = post.public_metrics || {};
    return {
      id: String(post.id),
      network: "x",
      kind: "post",
      url: `https://x.com/${author.username || "i"}/status/${post.id}`,
      // A long post comes whole under another name, when it was asked for: its plain words are cut short.
      text: String(post.note_tweet?.text || post.text || ""),
      at: post.created_at || "",
      author: { name: author.name || "", handle: author.username || "", avatar: author.profile_image_url || "", url: author.username ? `https://x.com/${author.username}` : "" },
      stats: { replies: numbers.reply_count ?? 0, reposts: numbers.repost_count ?? numbers.retweet_count ?? 0, likes: numbers.like_count ?? 0, views: numbers.impression_count ?? 0 },
      // A video comes as its still: the deck shows what a post looks like, it does not play it.
      media: (post.attachments?.media_keys || [])
        .map((key) => media.get(key))
        .filter(Boolean)
        .map((item) => ({ type: item.type === "photo" ? "photo" : "video", url: item.url || item.preview_image_url || "" }))
        .filter((item) => item.url),
    };
  });
  return { items, users: users.size };
}

/**
 * Ask X for something, with a token. Gives what X answered, or throws what went wrong with a status that says
 * which kind of trouble it is: 401 (the token: `refused` are the words for it), 402 (the credits or the spending
 * limit at X), 429 (wait, with `until`), 400 or 403 (the call, with X's own words and `parameters`), else 502.
 * No answer at all throws Unreachable.
 */
export async function askX({ base, route, query = {}, token, refused }) {
  const url = new URL(base + route);
  for (const [name, value] of Object.entries(query)) if (value !== undefined && value !== "") url.searchParams.set(name, String(value));
  let res;
  try {
    res = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20_000) });
  } catch (err) {
    throw new Unreachable(`X did not answer. ${err?.cause?.code || err?.message || ""}`.trim());
  }
  const text = await res.text();
  let body = {};
  try {
    body = JSON.parse(text);
  } catch {
    // not JSON: the status says enough
  }
  if (res.ok) return body;
  if (res.status === 401) throw failure(401, refused);
  if (res.status === 402 || /usage-capped/.test(String(body.type || "")) || /UsageCapExceeded|CreditsDepleted/.test(String(body.title || ""))) {
    throw failure(402, "X has stopped answering: your credits there are used up, or the spending limit you set at X is reached.");
  }
  if (res.status === 429) {
    const until = Number(res.headers.get("x-rate-limit-reset")) * 1000 || Date.now() + 15 * 60_000;
    throw failure(429, `X asks to wait: too many calls in a row. Try again at ${TIME.format(new Date(until))}.`, { until });
  }
  const words = body.errors?.[0]?.message || body.detail || body.title || `It answered ${res.status}.`;
  throw failure(res.status === 400 ? 400 : res.status === 403 ? 403 : 502, `X did not take this: ${words}`, { parameters: body.errors?.[0]?.parameters });
}

/**
 * Asks with the name of the fields parameter the service at `base` takes: the usual one, or the other once it
 * refused that. `run(name)` does the asking.
 */
export async function named(base, run) {
  const usual = names.get(base) || "tweet.fields";
  try {
    return await run(usual);
  } catch (err) {
    if (err.status !== 400 || !err.parameters || !(usual in err.parameters)) throw err;
    const other = usual === "tweet.fields" ? "post.fields" : "tweet.fields";
    const body = await run(other);
    names.set(base, other);
    return body;
  }
}

export class X {
  /** For the checks: forget which name of the fields parameter a service took, and which operators it refused. */
  static forgetNames() {
    names.clear();
    refusedOperators.clear();
  }

  constructor({ base, key }) {
    this.base = String(base || "https://api.x.com").replace(/\/+$/, "");
    this.key = key;
  }

  #get(route, query = {}) {
    return askX({ base: this.base, route, query, token: this.key, refused: "X did not take your API token. Copy it again from X's developer console." });
  }

  /**
   * The newest posts for a search (or the most relevant: `sort` "relevancy"). `next`: the mark a search before
   * this one handed back.
   * Good posts only: `likes` (at least so many), `lang` ("en": that language only) and `replies` ("without").
   * They go after your words as X's own operators, with "no reposts" and "no ads", so X hands out only what
   * passes and only that is paid for. An operator your own words already use is left as you wrote it.
   * Gives { items, next, billed: { posts, users }, dropped }: `dropped` names the filters X was not asked for,
   * because it does not take them. What they stood for is still kept to here, on what came back, so the list
   * holds what was asked for either way; but then every post X handed out is paid for, shown or not.
   */
  async search({ query, sort = "recency", count = X_COUNT, next = "", likes = 0, lang = "", replies = "" } = {}) {
    const words = String(query || "").trim();
    const says = (pattern) => pattern.test(words);
    // `here(post)`: the same filter on a post as X hands it out.
    const filters = [
      { name: "is:retweet", text: "-is:retweet", on: !says(/\bis:retweet\b/), here: (post) => !/^RT @/.test(post.text || "") },
      { name: "is:reply", text: "-is:reply", on: replies === "without" && !says(/\bis:reply\b/), here: (post) => !post.in_reply_to_user_id },
      { name: "lang", text: `lang:${lang}`, on: Boolean(lang) && lang !== "any" && !says(/\blang:/), here: (post) => !post.lang || post.lang === lang },
      { name: "min_likes", text: `min_likes:${likes}`, on: likes > 0 && !says(/\bmin_likes:/), here: (post) => (post.public_metrics?.like_count ?? 0) >= likes },
      { name: "is:nullcast", text: "-is:nullcast", on: !says(/\bis:nullcast\b/), here: () => true },
    ].filter((one) => words && one.on);
    const ask = (skip) =>
      named(this.base, (fields) =>
        this.#get("/2/tweets/search/recent", {
          query: [words, ...filters.filter((one) => !skip.has(one.name)).map((one) => one.text)].join(" "),
          max_results: count,
          sort_order: sort === "relevancy" ? "relevancy" : "recency",
          next_token: next,
          expansions: "author_id,attachments.media_keys",
          [fields]: "created_at,public_metrics,author_id,lang,in_reply_to_user_id",
          "user.fields": "name,username,profile_image_url",
          "media.fields": "type,url,preview_image_url",
        }),
      );
    let skip = refusedOperators.get(this.base) || new Set();
    let body;
    try {
      body = await ask(skip);
    } catch (err) {
      // X does not take one of the filters that stand after your words: once more without it. When X does not
      // say which one it is, once more with your own words alone. What was given up is remembered only when X
      // answers then: when it refuses your own words too, the trouble is in them, and X's words say so.
      const added = filters.filter((one) => !skip.has(one.name));
      if (err.status !== 400 || !added.length || !err.parameters || !("query" in err.parameters)) throw err;
      const named = added.filter((one) => err.message.includes(`'${one.name}'`));
      skip = new Set([...skip, ...(named.length ? named : added).map((one) => one.name)]);
      body = await ask(skip);
      refusedOperators.set(this.base, skip);
    }
    const { items, users } = postsOf(body, (post) => filters.every((one) => one.here(post)));
    return { items, next: body.meta?.next_token || "", billed: { posts: (body.data || []).length, users }, dropped: filters.filter((one) => skip.has(one.name)).map((one) => one.name) };
  }

  /** What is talked about in a place (`woeid`: 1 is the whole world). Gives { items, place, billed: { trends } }. */
  async trends({ woeid = 1, count = 20 } = {}) {
    const body = await this.#get(`/2/trends/by/woeid/${Number(woeid) || 1}`, { max_trends: count });
    const items = (body.data || [])
      .filter((trend) => trend?.trend_name)
      .map((trend) => ({ id: `trend:${trend.trend_name}`, network: "x", kind: "trend", text: trend.trend_name, url: `https://x.com/search?q=${encodeURIComponent(trend.trend_name)}`, stats: trend.tweet_count ? { posts: trend.tweet_count } : {} }));
    return { items, place: body.meta?.location?.name || "", billed: { trends: 1 } };
  }

  /** Is the token taken? Asks what was used this month, which reads no post. Gives { used, cap }. */
  async check() {
    const body = await this.#get("/2/usage/tweets");
    return { used: Number(body.data?.project_usage) || 0, cap: Number(body.data?.project_cap) || 0 };
  }
}
