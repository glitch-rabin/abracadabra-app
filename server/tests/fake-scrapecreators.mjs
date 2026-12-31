// A stand-in for ScrapeCreators (api.scrapecreators.com), which the Socials deck reads TikTok, Instagram,
// YouTube and LinkedIn through. It answers on this Mac only: nothing goes online and nothing is charged. It
// speaks as the service's own reference describes (docs.scrapecreators.com, read 25 Nov 2026); what the
// reference leaves open is marked "assumed" below.
//
//   const sc = await fakeScrapeCreators();
//   sc.base      where it answers: goes into the check server's config as feeds.scrapecreators.base
//   sc.calls     every call it got: { path, query, key }
//   sc.control   key: the key it takes. credits: how many requests are left. down: no answer at all. broken:
//                WORDS lets a read fail with those words (the service answers, but could not read the network).
//                mine: your own LinkedIn posts (MY_LINKEDIN). missing: addresses of posts that cannot be read.
//                people: { NAME: [posts] }: the latest posts of other people's profiles (linkedin.com/in/NAME).
// Every read takes one request off the credits. Asking how many are left takes none.
// The faces, covers and pictures of the samples are at an address on this Mac where nothing answers (127.0.0.1,
// port 9): a page that draws a sample asks no real server for it. The picture simply does not come.
import http from "node:http";

const minutesAgo = (minutes) => new Date(Date.now() - minutes * 60_000);

/** What is trending on TikTok, as the service hands it over. The second one has no handle and no cover. */
export const TIKTOKS = [
  { aweme_id: "7500000000000000001", desc: "POV: the filmer never puts the camera down #skate", ago: 300, author: { uid: "101", unique_id: "skatefilmer", nickname: "Skate filmer", avatar_thumb: { url_list: ["https://127.0.0.1:9/tiktok/avatar-101.jpeg"] } }, statistics: { play_count: 2_100_000, digg_count: 310_000, comment_count: 4100, share_count: 12_000, collect_count: 22_000 }, video: { cover: { url_list: ["https://127.0.0.1:9/tiktok/cover-1.jpeg"] }, duration: 14_200, play_addr: { url_list: ["https://127.0.0.1:9/tiktok/video-1.mp4"] } }, music: { title: "original sound", author: "Skate filmer" } },
  { aweme_id: "7500000000000000002", desc: "I asked 3 AIs the same question. They disagreed.", ago: 90, author: { uid: "102", nickname: "Founder, dev tools" }, statistics: { play_count: 890_000, digg_count: 71_000, comment_count: 2300, share_count: 5400, collect_count: 9000 }, video: { duration: 19_000 }, music: { title: "lo-fi keys", author: "a sound" } },
  { aweme_id: "7500000000000000003", desc: "Day in the life: building at 2 am", ago: 1500, author: { uid: "103", unique_id: "indiedev", nickname: "Indie dev", avatar_thumb: { url_list: ["https://127.0.0.1:9/tiktok/avatar-103.jpeg"] } }, statistics: { play_count: 1_400_000, digg_count: 160_000, comment_count: 1900, share_count: 3000, collect_count: 14_000 }, video: { cover: { url_list: ["https://127.0.0.1:9/tiktok/cover-3.jpeg"] }, duration: 31_000 }, music: { title: "slow strings", author: "a sound" } },
];

export const REELS = [
  { id: "3700000000000000001", pk: "3700000000000000001", shortcode: "DAbc123", caption: "The gas station at 2 am. One light on, boards against the wall.", ago: 400, user: { id: "201", pk: "201", username: "nightskate", full_name: "Night skate", profile_pic_url: "https://127.0.0.1:9/instagram/face-201.jpg" }, like_count: 50_800, comment_count: 412, play_count: 620_000, image_url: "https://127.0.0.1:9/instagram/reel-1.jpg", video_url: "https://127.0.0.1:9/instagram/reel-1.mp4", clips_metadata: { original_sound_info: { original_audio_title: "Original audio" }, music_info: null } },
  { id: "3700000000000000002", pk: "3700000000000000002", shortcode: "DAbc456", caption: "", ago: 2000, user: { id: "202", pk: "202", username: "studio.wall", full_name: "" }, like_count: 9100, comment_count: 77, play_count: 98_000, image_url: "https://127.0.0.1:9/instagram/reel-2.jpg" },
];

export const SHORTS = [
  { id: "yt000000001", title: "Three agents, one question", description: null, ago: 800, thumbnail: "https://127.0.0.1:9/youtube/vi/yt000000001/hq720.jpg", viewCountInt: 1_250_000, viewCountText: "1.2M views", likeCountInt: 48_000, commentCountInt: 900, durationMs: 42_000, durationFormatted: "0:42", channel: { id: "UC001", url: "https://www.youtube.com/@builderdaily", handle: "@builderdaily", title: "Builder Daily" } },
  { id: "yt000000002", title: "Rate my AI stack", description: "Be honest.", ago: 3000, thumbnail: "https://127.0.0.1:9/youtube/vi/yt000000002/hq720.jpg", viewCountInt: 310_000, likeCountInt: null, commentCountInt: 120, durationMs: 27_500, channel: { id: "UC002", url: "https://www.youtube.com/@agencyowner", handle: "@agencyowner", title: "Agency owner" } },
];

export const LINKEDIN = [
  { url: "https://www.linkedin.com/posts/coo-logistics_ai-agents-activity-7400000000000000001-AbCd", description: "We ran a 6 week pilot with AI agents in support. What surprised me was not the speed.", ago: 120, author: { name: "COO, logistics", url: "https://www.linkedin.com/in/coo-logistics", image: "https://127.0.0.1:9/linkedin/face-301.jpg", followers: 18_400 }, likeCount: 412, commentCount: 57, image: "https://127.0.0.1:9/linkedin/post-1.jpg", comments: [] },
  { url: "https://www.linkedin.com/posts/director-growth_one-decision-activity-7400000000000000002-EfGh", description: "I stopped asking my team for dashboards. I ask for one decision per week.", ago: 300, author: { name: "Director of Growth", url: "https://www.linkedin.com/in/director-growth", image: "", followers: 9200 }, likeCount: 1100, commentCount: 140, comments: [] },
];

/**
 * Your own LinkedIn posts, as your public profile lists them (newest first) and as each post reads on its own. The
 * profile gives a cut excerpt ("title") and the post's address ("link"); a post gives its words ("description"),
 * when it was posted and its numbers (docs.scrapecreators.com v1/linkedin/profile and v1/linkedin/post, read 7 Dec
 * 2026; which of the profile's lists holds your own posts is assumed: "recentPosts").
 */
export const MY_LINKEDIN = [
  { url: "https://www.linkedin.com/posts/yourname_fde-activity-7410000000000000001-Aa1b", title: "Forward deployed engineers are the new sales engineers. Here is…", description: "Forward deployed engineers are the new sales engineers. Here is what that changes for a founder hiring their first one.", ago: 60 * 30, likeCount: 48, commentCount: 12, image: "https://127.0.0.1:9/linkedin/mine-1.jpg" },
  { url: "https://www.linkedin.com/posts/yourname_gtm-activity-7410000000000000002-Bb2c", title: "I shipped an agent that writes our outbound. 3 lessons…", description: "I shipped an agent that writes our outbound. 3 lessons from the first 500 emails.", ago: 60 * 24 * 6, likeCount: 31, commentCount: 9, image: "" },
  { url: "https://www.linkedin.com/posts/yourname_demo-activity-7410000000000000003-Cc3d", title: "Most AI agent demos are theatre. Here is how to tell…", description: "", ago: 60 * 24 * 9, likeCount: 0, commentCount: 0, image: "" },
  { url: "https://www.linkedin.com/posts/yourname_carousel-activity-7410000000000000004-Dd4e", title: "The 7 questions I ask before I build an agent for a team…", description: "The 7 questions I ask before I build an agent for a team. Number 4 saves the most money.", ago: 60 * 24 * 12, likeCount: 112, commentCount: 41, image: "https://127.0.0.1:9/linkedin/mine-4.jpg" },
];

export function fakeScrapeCreators({ key = "stand-in-key", credits = 100, mine = MY_LINKEDIN } = {}) {
  const calls = [];
  // missing: addresses of posts that cannot be read (404). mine: your own LinkedIn posts.
  const control = { key, credits, down: false, broken: "", missing: new Set(), mine, people: {} };

  const send = (res, status, body) => {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(body));
  };
  const tiktok = (item, { search = false } = {}) => {
    const { ago, ...rest } = item;
    const when = minutesAgo(ago);
    const address = `https://www.tiktok.com/@${item.author.unique_id || item.author.uid}/video/${item.aweme_id}`;
    // The trending feed names an item's address "url", a search names it "share_url".
    return { ...rest, create_time: Math.floor(when.getTime() / 1000), create_time_utc: when.toISOString(), ...(search ? { share_url: address } : { url: address }) };
  };

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://sc");
    const query = Object.fromEntries(url.searchParams);
    calls.push({ path: url.pathname, query, key: String(req.headers["x-api-key"] || "") });
    if (control.down) return void req.socket.destroy();
    if (req.method !== "GET") return send(res, 405, { success: false, message: "Method not allowed" });
    // (assumed) The words in the body of these two answers: the reference only names the status codes.
    if (req.headers["x-api-key"] !== control.key) return send(res, 401, { success: false, message: "Invalid API key" });
    if (url.pathname === "/v1/account/credit-balance") return send(res, 200, { success: true, creditCount: control.credits, message: `You have ${control.credits} credits remaining` });
    if (control.credits < 1) return send(res, 402, { success: false, message: "You have run out of credits" });
    if (control.broken) return send(res, 500, { success: false, message: control.broken });
    const paid = (body) => {
      control.credits -= 1;
      return send(res, 200, { success: true, credits_remaining: control.credits, credits_charged: 1, ...body });
    };

    if (url.pathname === "/v1/tiktok/get-trending-feed") {
      if (!query.region) return send(res, 400, { success: false, message: "region is required" });
      return paid({ aweme_list: TIKTOKS.map((item) => tiktok(item)) });
    }
    if (url.pathname === "/v1/tiktok/search/keyword") {
      if (!query.query) return send(res, 400, { success: false, message: "query is required" });
      const from = Number(query.cursor || 0);
      const found = /nothing/i.test(query.query) ? [] : TIKTOKS.slice(from, from + 2);
      return paid({ cursor: from + found.length, search_item_list: found.map((item) => ({ aweme_info: tiktok(item, { search: true }) })) });
    }
    // One account's own videos (yours), two a page; has_more and max_cursor are numbers, as the docs show them.
    if (url.pathname === "/v3/tiktok/profile/videos") {
      if (!query.handle && !query.user_id) return send(res, 400, { success: false, message: "handle or user_id is required" });
      const from = Number(query.max_cursor || 0);
      const mine = TIKTOKS.map((item) => ({ ...item, author: { ...item.author, unique_id: query.handle, nickname: "You" } }));
      const page = mine.slice(from, from + 2);
      const more = from + page.length < mine.length;
      return paid({ aweme_list: page.map((item) => tiktok(item, { search: true })), has_more: more ? 1 : 0, max_cursor: more ? from + page.length : 0, min_cursor: 0 });
    }
    if (url.pathname === "/v1/instagram/reels/trending") {
      return paid({ reels: REELS.map(({ ago, ...reel }) => ({ ...reel, url: `https://www.instagram.com/reel/${reel.shortcode}/`, taken_at: minutesAgo(ago).toISOString() })) });
    }
    if (url.pathname === "/v1/youtube/shorts/trending") {
      return paid({ shorts: SHORTS.map(({ ago, ...short }) => ({ ...short, url: `https://www.youtube.com/watch?v=${short.id}`, publishDate: minutesAgo(ago).toISOString() })) });
    }
    if (url.pathname === "/v1/linkedin/search/posts") {
      if (!query.query) return send(res, 400, { success: false, message: "query is required" });
      if (Number(query.cursor) >= 12) return send(res, 400, { success: false, message: "cursor must be 11 or less" });
      const page = Number(query.cursor || 1);
      return paid({ query: query.query, posts: page === 1 ? LINKEDIN.map(({ ago, ...post }) => ({ ...post, datePublished: minutesAgo(ago).toISOString() })) : [], cursor: String(page + 1) });
    }
    // A public profile: who it is, and its latest posts as a cut excerpt with the address of each.
    if (url.pathname === "/v1/linkedin/profile") {
      if (!/^https:\/\/(www\.)?linkedin\.com\/in\/[^/]+\/?$/.test(query.url || "")) return send(res, 400, { success: false, message: "url must be a LinkedIn profile URL" });
      const slug = /\/in\/([^/]+)/.exec(query.url)[1];
      const theirs = control.people[slug];
      const name = theirs?.[0]?.author?.name || "Your Name";
      return paid({ name, image: theirs ? "" : "https://127.0.0.1:9/linkedin/face-you.jpg", location: "Lisbon", followers: 2300, connections: 500, about: "", recentPosts: (theirs || control.mine).map((post) => ({ title: post.title, activityType: `Posted by ${name}`, link: post.url, image: post.image })), activity: [], experience: [], url: `https://www.linkedin.com/in/${slug}` });
    }
    // One post: its words, when it was posted, and its numbers. One of `missing` cannot be read (assumed: 404 with
    // these words).
    if (url.pathname === "/v1/linkedin/post") {
      const post = [...control.mine, ...LINKEDIN, ...Object.values(control.people).flat()].find((one) => one.url === query.url);
      if (!post || control.missing.has(query.url)) return send(res, 404, { success: false, message: "Post not found" });
      const activity = /activity-(\d+)/.exec(post.url)?.[1] || "";
      return paid({ activityUrn: `urn:li:activity:${activity}`, url: post.url, name: "", headline: post.description || post.title || "", description: post.description, datePublished: minutesAgo(post.ago).toISOString(), likeCount: post.likeCount, commentCount: post.commentCount, author: { name: post.author?.name || "Your Name", url: post.author?.url || "https://www.linkedin.com/in/yourname", followers: 2300 }, comments: [] });
    }
    return send(res, 404, { success: false, message: "Not found" });
  });

  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      resolve({ base: `http://127.0.0.1:${server.address().port}`, calls, control, stop: () => new Promise((done) => server.close(done)) });
    });
  });
}
