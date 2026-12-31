// A stand-in for the X API (api.x.com), which the Socials deck reads X through. It answers on this Mac only:
// nothing goes online and nothing is billed. It speaks as X's own reference describes (docs.x.com, read
// 25 Nov 2026); what the reference leaves open is marked "assumed" below.
//
//   const x = await fakeX();
//   x.base      where it answers: goes into the check server's config as feeds.x.base
//   x.calls     every call it got: { path, query, key }
//   x.control   key: the token it takes. posts: what a search finds, newest first. trends: what is trending.
//               busy: it answers "wait" (429, with the time to wait until). capped: the credits or the spending
//               limit are used up (429, "usage-capped"). down: no answer at all (the connection is dropped).
//               newNames: it only takes the new name of the fields parameter ("post.fields"), not the old one
//               ("tweet.fields"), and names a repost "repost_count". slowMs: it takes that long to answer.
//               refuses: operators of a search it does not take ("min_likes", "is:nullcast", ...): a search that
//               uses one is answered 400, with the operator's name in the words. refusesPlainly: the same, but
//               the words do not say which operator it was.
// A search whose words hold "nothing" finds nothing. Like the real service, an answer only holds what was asked
// for: no time, no numbers, no author and no picture unless the call names them.
// A search's operators are kept to, as the reference lists them (docs.x.com, read 26 Nov 2026): "min_likes:N"
// (at least N likes), "lang:xx" (a sample post is English unless it says another `lang`), "-is:reply" (a sample
// post is a reply when it has `reply_to`) and "-is:retweet" (a sample post is a repost when it has `repost`).
// "-is:nullcast" is taken and changes nothing: no sample is an ad.
// The faces and pictures of the samples are at an address on this Mac where nothing answers (127.0.0.1, port 9):
// a page that draws a sample asks no real server for it. The picture simply does not come.
//
// Your own things on X (read 26 Nov 2026): X hands them only to an app you signed in to.
//   x.site      where the sign-in page answers (the same address): goes into the config as feeds.x.site
//   control     clientId: the app's Client ID it knows. user: who signs in. bookmarks: what that user saved,
//               newest first. denies: the user says no on X's page. confidential: the app is one that needs
//               its secret, so tokens are only handed out with it.
//   x.signin    expire(): the access token stops working, as after two hours. revoke(): the whole sign-in
//               stops working, as when you take the app's access away at X. refresh(): the refresh token that
//               is good right now.
// - GET  /i/oauth2/authorize   sends the browser back to redirect_uri with ?state=…&code=… (or &error=access_denied)
// - POST /2/oauth2/token       a code (once, with the verifier of its challenge) or a refresh token for an access
//                              token and a NEW refresh token: the one before stops working
// - GET  /2/users/me, /2/users/ID/bookmarks   with a user's access token only (the app's own token gets 403)
// - POST /2/oauth2/revoke
// What the stand-in says when it refuses is assumed where the reference gives no words.
import http from "node:http";
import { createHash, randomBytes } from "node:crypto";

export const PEOPLE = [
  { id: "9001", name: "Founder, dev tools", username: "founder_devtools", profile_image_url: "https://127.0.0.1:9/x/profile_images/9001/face_normal.jpg" },
  { id: "9002", name: "Ops lead, agency", username: "ops_lead_agency", profile_image_url: "https://127.0.0.1:9/x/profile_images/9002/face_normal.jpg" },
  { id: "9003", name: "Staff engineer", username: "staff_engineer", profile_image_url: "https://127.0.0.1:9/x/profile_images/9003/face_normal.jpg" },
];

/** `ago`: how many minutes ago it was posted. */
export const POSTS = [
  { id: "1990000000000000005", author_id: "9001", ago: 12, text: "Hot take: forward deployed engineer is the only AI job title that still exists in three years.", metrics: { reply: 48, repost: 131, like: 1200, quote: 9, bookmark: 40, impression: 88_000 } },
  { id: "1990000000000000004", author_id: "9002", ago: 38, text: "Has anyone made an AI agent ask for approval before it spends money? Ours burned $40 on images overnight.", metrics: { reply: 33, repost: 6, like: 94, quote: 1, bookmark: 12, impression: 9100 }, media: [{ media_key: "3_771", type: "photo", url: "https://127.0.0.1:9/x/media/771.jpg" }] },
  { id: "1990000000000000003", author_id: "9003", ago: 61, text: "Unpopular: running three agents side by side beats arguing about which model is best. Compare, then pick.", metrics: { reply: 15, repost: 27, like: 301, quote: 3, bookmark: 55, impression: 21_500 } },
  { id: "1990000000000000002", author_id: "9001", ago: 130, text: "Every portfolio company asks the same thing now: who owns the agents?", metrics: { reply: 61, repost: 44, like: 520, quote: 7, bookmark: 31, impression: 40_200 }, media: [{ media_key: "7_772", type: "video", preview_image_url: "https://127.0.0.1:9/x/ext_tw_video_thumb/772/pu/img/still.jpg" }] },
  { id: "1990000000000000001", author_id: "9002", ago: 190, text: "We hired our first GTM engineer. Month one: 4 workflows live, 2 dashboards nobody asked for.", metrics: { reply: 22, repost: 9, like: 187, quote: 0, bookmark: 8, impression: 12_300 } },
];

export const TRENDS = [
  { trend_name: "#AIAgents", tweet_count: 182_000 },
  { trend_name: "Forward Deployed", tweet_count: 24_500 },
  { trend_name: "Claude" }, // under a thousand posts: X leaves the count out
  { trend_name: "GTM engineer", tweet_count: 3100 },
];

/** What you saved on X, newest first. `note`: the whole words of a long post, which X hands out under another name. */
export const BOOKMARKS = [
  { id: "1991000000000000012", author_id: "9003", ago: 20, text: "The agent harness matters more than the model. Ours, in 400 lines.", metrics: { reply: 210, repost: 640, like: 4100, quote: 55, bookmark: 3900, impression: 610_000 }, media: [{ media_key: "3_881", type: "photo", url: "https://127.0.0.1:9/x/media/881.jpg" }] },
  { id: "1991000000000000011", author_id: "9001", ago: 300, text: "What a forward deployed engineer does in week one. A long one: the first lines only…", note: "What a forward deployed engineer does in week one. A long one: the first lines only are a teaser, and this is the whole of it. Sit with the people who do the work. Write down what they copy by hand. Automate the smallest of those by Friday.", metrics: { reply: 40, repost: 120, like: 980, quote: 12, bookmark: 1500, impression: 120_000 } },
  ...Array.from({ length: 10 }, (_, index) => ({ id: String(1_991_000_000_000_000_010n - BigInt(index)), author_id: ["9002", "9003", "9001"][index % 3], ago: 600 + index * 240, text: `Saved post ${10 - index}: how one team runs its agents at work.`, metrics: { reply: 5 + index, repost: 9, like: 300 + index * 10, quote: 1, bookmark: 80, impression: 20_000 } })),
];

const SCOPE = "tweet.read users.read bookmark.read offline.access";

export function fakeX({ key = "stand-in-token", posts = POSTS, people = PEOPLE, trends = TRENDS, bookmarks = BOOKMARKS } = {}) {
  const calls = [];
  const control = { key, posts, people, trends, busy: false, capped: false, down: false, newNames: false, slowMs: 0, refuses: [], refusesPlainly: false, clientId: "stand-in-client-0001", user: { id: "777", name: "Sam", username: "samdesk_" }, bookmarks, denies: false, confidential: false };
  const billed = { posts: 0, users: 0, trends: 0, owned: 0 };
  // The sign-ins: the codes that were handed out, the access tokens that work, and the one refresh token that does.
  const signin = { codes: new Map(), access: new Set(), refresh: "", made: 0 };
  const bodyOf = (req) =>
    new Promise((resolve) => {
      let said = "";
      req.on("data", (chunk) => (said += chunk));
      req.on("end", () => resolve(Object.fromEntries(new URLSearchParams(said))));
    });

  const send = (res, status, body, headers = {}) => {
    res.writeHead(status, { "Content-Type": "application/json", ...headers });
    res.end(JSON.stringify(body));
  };
  const invalid = (res, detail, parameters) => send(res, 400, { errors: [{ parameters, message: detail }], title: "Invalid Request", detail, type: "https://api.x.com/2/problems/invalid-request" });
  const list = (text) => String(text || "").split(",").filter(Boolean);

  /** A page of posts as X hands them out: an answer only holds what the call names (fields, expansions). */
  const render = (page, query) => {
    const fields = list(query["tweet.fields"] ?? query["post.fields"]);
    const expansions = list(query.expansions);
    const data = page.map((post) => {
      const one = { id: post.id, text: post.repost ? `RT @${post.repost}: ${post.text}` : post.text, edit_history_tweet_ids: [post.id] };
      if (fields.includes("created_at")) one.created_at = new Date(Date.now() - post.ago * 60_000).toISOString();
      if (fields.includes("lang")) one.lang = post.lang || "en";
      if (fields.includes("in_reply_to_user_id") && post.reply_to) one.in_reply_to_user_id = post.reply_to;
      if (fields.includes("note_tweet") && post.note) one.note_tweet = { text: post.note };
      if (fields.includes("author_id") || expansions.includes("author_id")) one.author_id = post.author_id;
      if (fields.includes("public_metrics")) one.public_metrics = { [control.newNames ? "repost_count" : "retweet_count"]: post.metrics.repost, reply_count: post.metrics.reply, like_count: post.metrics.like, quote_count: post.metrics.quote, bookmark_count: post.metrics.bookmark, impression_count: post.metrics.impression };
      if (post.media && expansions.includes("attachments.media_keys")) one.attachments = { media_keys: post.media.map((item) => item.media_key) };
      return one;
    });
    const includes = {};
    if (expansions.includes("author_id")) {
      const wanted = list(query["user.fields"]);
      includes.users = [...new Set(page.map((post) => post.author_id))].map((id) => {
        const person = control.people.find((one) => one.id === id);
        return { id: person.id, name: person.name, username: person.username, ...(wanted.includes("profile_image_url") ? { profile_image_url: person.profile_image_url } : {}) };
      });
    }
    if (expansions.includes("attachments.media_keys")) {
      const wanted = list(query["media.fields"]);
      const media = page.flatMap((post) => post.media || []).map((item) => ({ media_key: item.media_key, type: item.type, ...(wanted.includes("url") && item.url ? { url: item.url } : {}), ...(wanted.includes("preview_image_url") && item.preview_image_url ? { preview_image_url: item.preview_image_url } : {}) }));
      if (media.length) includes.media = media;
    }
    return { data, includes };
  };
  /** (assumed) What a service that only knows one name of the fields parameter says to the other. Nothing when the name is the one it takes. */
  const wrongName = (res, query) => {
    if (control.newNames && query["tweet.fields"] !== undefined) return invalid(res, "The query parameter [tweet.fields] is not one of [query,start_time,end_time,since_id,until_id,max_results,next_token,pagination_token,sort_order,post.fields,expansions,media.fields,poll.fields,user.fields,place.fields]", { "tweet.fields": [query["tweet.fields"]] }), true;
    if (!control.newNames && query["post.fields"] !== undefined) return invalid(res, "The query parameter [post.fields] is not one of [query,start_time,end_time,since_id,until_id,max_results,next_token,pagination_token,sort_order,tweet.fields,expansions,media.fields,poll.fields,user.fields,place.fields]", { "post.fields": [query["post.fields"]] }), true;
    return false;
  };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://x");
    const given = String(req.headers.authorization || "");
    const query = Object.fromEntries(url.searchParams);
    calls.push({ path: url.pathname, query, key: given.replace(/^Bearer /, "") });
    if (control.down) return void req.socket.destroy();
    if (control.slowMs) await new Promise((done) => setTimeout(done, control.slowMs));

    // ---- the sign-in with X
    if (req.method === "GET" && url.pathname === "/i/oauth2/authorize") {
      // An app X does not know, or a call that is not whole: X shows a page of its own and sends the browser nowhere.
      if (query.client_id !== control.clientId || query.response_type !== "code" || query.code_challenge_method !== "S256" || !query.code_challenge || !query.state || !query.redirect_uri) {
        res.writeHead(400, { "Content-Type": "text/html; charset=utf-8" });
        return void res.end("<h1>Something went wrong</h1><p>You weren’t able to give access to the App.</p>");
      }
      const back = new URL(query.redirect_uri);
      back.searchParams.set("state", query.state);
      if (control.denies) back.searchParams.set("error", "access_denied");
      else {
        const code = `code-${++signin.made}-${randomBytes(6).toString("hex")}`;
        signin.codes.set(code, { challenge: query.code_challenge, redirect: query.redirect_uri, scope: query.scope || "" });
        back.searchParams.set("code", code);
      }
      res.writeHead(302, { Location: back.href });
      return void res.end();
    }
    if (req.method === "POST" && (url.pathname === "/2/oauth2/token" || url.pathname === "/2/oauth2/revoke")) {
      const form = await bodyOf(req);
      calls.at(-1).form = form;
      const no = (status, error, words) => send(res, status, { error, error_description: words });
      if (control.busy) return send(res, 429, { errors: [{ code: 88, message: "Rate limit exceeded" }] });
      if (control.confidential && !/^Basic /.test(given)) return no(401, "unauthorized_client", "Missing valid authorization header");
      if (form.client_id !== control.clientId) return no(400, "invalid_client", "Value passed for the client id was invalid.");
      if (url.pathname === "/2/oauth2/revoke") {
        signin.access.delete(form.token);
        if (form.token === signin.refresh) signin.refresh = "";
        return send(res, 200, { revoked: true });
      }
      const pair = (scope) => {
        const n = ++signin.made;
        signin.access.add(`access-token-${n}`);
        signin.refresh = `refresh-token-${n}`;
        return { token_type: "bearer", expires_in: 7200, access_token: `access-token-${n}`, scope, refresh_token: signin.refresh };
      };
      if (form.grant_type === "authorization_code") {
        const code = signin.codes.get(form.code);
        signin.codes.delete(form.code); // a code is good once
        const fits = code && code.redirect === form.redirect_uri && createHash("sha256").update(String(form.code_verifier || "")).digest("base64url") === code.challenge;
        return fits ? send(res, 200, pair(code.scope)) : no(400, "invalid_request", "Value passed for the authorization code was invalid.");
      }
      // The refresh token changes with every use: the one before stops working.
      if (form.grant_type === "refresh_token") return form.refresh_token && form.refresh_token === signin.refresh ? send(res, 200, pair(SCOPE)) : no(400, "invalid_request", "Value passed for the token was invalid.");
      return no(400, "unsupported_grant_type", "The grant type is not supported.");
    }
    if (req.method !== "GET") return send(res, 405, { title: "Method Not Allowed" });

    // ---- your own things: only with the access token of a sign-in
    const saved = /^\/2\/users\/(\d+)\/bookmarks$/.exec(url.pathname);
    if (url.pathname === "/2/users/me" || saved) {
      if (given === `Bearer ${control.key}`) return send(res, 403, { title: "Unsupported Authentication", detail: "Authenticating with OAuth 2.0 Application-Only is forbidden for this endpoint.  Supported authentication types are [OAuth 1.0a User Context, OAuth 2.0 User Context].", type: "https://api.x.com/2/problems/unsupported-authentication", status: 403 });
      if (!signin.access.has(given.replace(/^Bearer /, ""))) return send(res, 401, { title: "Unauthorized", type: "about:blank", status: 401, detail: "Unauthorized" });
      if (control.busy) return send(res, 429, { errors: [{ code: 88, message: "Rate limit exceeded" }] }, { "x-rate-limit-limit": "180", "x-rate-limit-remaining": "0", "x-rate-limit-reset": String(Math.floor(Date.now() / 1000) + 600) });
      if (control.capped) return send(res, 429, { title: "UsageCapExceeded", detail: "Usage cap exceeded: Monthly product cap", type: "https://api.x.com/2/problems/usage-capped" });
      if (url.pathname === "/2/users/me") return send(res, 200, { data: { ...control.user } });
      if (saved[1] !== control.user.id) return send(res, 403, { title: "Forbidden", detail: "You are not permitted to perform this action.", type: "about:blank", status: 403 });
      const most = Number(query.max_results ?? 100);
      if (!(most >= 1 && most <= 100)) return invalid(res, `The \`max_results\` query parameter value [${query.max_results}] is not between 1 and 100`, { max_results: [query.max_results] });
      if (wrongName(res, query)) return;
      const from = query.pagination_token ? Number(String(query.pagination_token).replace(/^n/, "")) : 0;
      const page = control.bookmarks.slice(from, from + most);
      if (!page.length) return send(res, 200, { meta: { result_count: 0 } });
      const { data, includes } = render(page, query);
      billed.owned += data.length + (includes.users?.length || 0);
      return send(res, 200, { data, ...(Object.keys(includes).length ? { includes } : {}), meta: { result_count: data.length, ...(from + most < control.bookmarks.length ? { next_token: `n${from + most}` } : {}) } });
    }
    // (assumed) The body of the answer to a token that is not taken: the reference only gives the status.
    if (given !== `Bearer ${control.key}`) return send(res, 401, { title: "Unauthorized", type: "about:blank", status: 401, detail: "Unauthorized" });
    if (control.busy) return send(res, 429, { errors: [{ code: 88, message: "Rate limit exceeded" }] }, { "x-rate-limit-limit": "450", "x-rate-limit-remaining": "0", "x-rate-limit-reset": String(Math.floor(Date.now() / 1000) + 600) });
    // (assumed) Used-up credits and a reached spending limit answer 429 with the "usage-capped" type.
    if (control.capped) return send(res, 429, { title: "UsageCapExceeded", detail: "Usage cap exceeded: Monthly product cap", type: "https://api.x.com/2/problems/usage-capped" });

    if (url.pathname === "/2/usage/tweets") return send(res, 200, { data: { cap_reset_day: 1, project_cap: "3000000", project_id: "1", project_usage: String(billed.posts) } });

    const trendsOf = /^\/2\/trends\/by\/woeid\/(\d+)$/.exec(url.pathname);
    if (trendsOf) {
      const most = Number(query.max_trends ?? 20);
      if (!(most >= 1 && most <= 50)) return invalid(res, `The \`max_trends\` query parameter value [${query.max_trends}] is not between 1 and 50`, { max_trends: [query.max_trends] });
      billed.trends++;
      return send(res, 200, { data: control.trends.slice(0, most), meta: { location: { woeid: Number(trendsOf[1]), name: trendsOf[1] === "1" ? "Worldwide" : "United States", country: "", country_code: null, place_type: "Supername", parent_id: 0 } } });
    }

    if (url.pathname === "/2/tweets/search/recent") {
      if (!query.query) return invalid(res, "The 'query' parameter is required.", { query: [] });
      const most = Number(query.max_results ?? 10);
      if (!(most >= 10 && most <= 100)) return invalid(res, `The \`max_results\` query parameter value [${query.max_results}] is not between 10 and 100`, { max_results: [query.max_results] });
      if (query.sort_order && !["recency", "relevancy"].includes(query.sort_order)) return invalid(res, `The \`sort_order\` query parameter value [${query.sort_order}] is not one of [recency,relevancy]`, { sort_order: [query.sort_order] });
      if (wrongName(res, query)) return;
      // (assumed) What X says to an operator this app may not use: the reference only says such operators exist.
      const refused = control.refuses.find((name) => query.query.includes(name));
      if (refused) return invalid(res, control.refusesPlainly ? "One or more parameters to your request was invalid." : `There were errors processing your request: Reference to invalid operator '${refused}'. Operator is not available in current product or product packaging.`, { query: [query.query] });
      const asked = { likes: Number(/(?:^|\s)min_likes:(\d+)/.exec(query.query)?.[1] || 0), lang: /(?:^|\s)lang:([a-z-]+)/i.exec(query.query)?.[1] || "", noReplies: /(?:^|\s)-is:reply\b/.test(query.query), noReposts: /(?:^|\s)-is:retweet\b/.test(query.query) };
      const found = /nothing/i.test(query.query) ? [] : control.posts.filter((post) => post.metrics.like >= asked.likes && (!asked.lang || (post.lang || "en") === asked.lang) && !(asked.noReplies && post.reply_to) && !(asked.noReposts && post.repost));
      const from = query.next_token ? Number(String(query.next_token).replace(/^n/, "")) : 0;
      const page = found.slice(from, from + most);
      if (!page.length) return send(res, 200, { meta: { result_count: 0 } }); // no "data" at all, as the real one answers
      const { data, includes } = render(page, query);
      billed.posts += data.length;
      billed.users += includes.users?.length || 0;
      const more = from + most < found.length;
      return send(res, 200, { data, ...(Object.keys(includes).length ? { includes } : {}), meta: { newest_id: page[0].id, oldest_id: page.at(-1).id, result_count: data.length, ...(more ? { next_token: `n${from + most}` } : {}) } });
    }
    return send(res, 404, { title: "Not Found Error", detail: "Not Found", type: "https://api.x.com/2/problems/resource-not-found", status: 404 });
  });

  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const base = `http://127.0.0.1:${server.address().port}`;
      const signinOf = { expire: () => signin.access.clear(), revoke: () => (signin.access.clear(), (signin.refresh = "")), refresh: () => signin.refresh };
      resolve({ base, site: base, calls, control, billed, signin: signinOf, stop: () => new Promise((done) => server.close(done)) });
    });
  });
}
