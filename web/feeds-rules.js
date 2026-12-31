// What a feed column of the Socials deck can be: which network it shows, what it needs from you, and what one
// refresh costs. The page and the server both go by this file (server/feeds.mjs), so they cannot disagree.

/**
 * What X charges, in dollars, as its own price list says (docs.x.com, read 25 and 26 Nov 2026). `owned`: a thing
 * of your own (a bookmark of yours) read with your own sign-in by your own app: X calls that an "owned read".
 */
export const X_PRICE = { post: 0.005, user: 0.01, trends: 0.01, owned: 0.001 };
/** Posts per refresh of a search on X: the fewest X hands out in one answer. */
export const X_COUNT = 10;
/** Bookmarks per refresh. */
export const X_BOOKMARKS = 10;

/** Where a feed is read through. `item`: the name of its key in the Mac's Keychain. */
export const SOURCES = {
  x: { name: "X", what: "X API token", item: "abracadabra.x", where: "https://console.x.com/", place: "X's developer console", about: "X's own API. X charges for each post that is read: you buy credits at X.", how: "In X's developer console, open your app and copy its Bearer Token." },
  scrapecreators: { name: "ScrapeCreators", what: "ScrapeCreators key", item: "abracadabra.scrapecreators", where: "https://scrapecreators.com/", place: "ScrapeCreators", about: "A service that reads what is public on TikTok, Instagram, YouTube and LinkedIn. One refresh is one request.", how: "Your key is in your ScrapeCreators account. The first 100 requests are free." },
};

export const NETWORK_NAMES = { x: "X", tiktok: "TikTok", instagram: "Instagram", youtube: "YouTube", linkedin: "LinkedIn" };

/**
 * The columns there are. `source`: what it is read through ("x-user": X, with your own sign-in on top of the
 * app's token). `needs`: "query" when you say what to look for. `shows`: "videos" (tiles), "posts" (cards) or
 * "trends" (a list of names).
 */
export const KINDS = {
  "x-search": { source: "x", network: "x", name: "A search on X", title: "Search", needs: "query", hint: "forward deployed engineer", shows: "posts" },
  "x-trends": { source: "x", network: "x", name: "Trends on X", title: "Trends", shows: "trends" },
  "x-bookmarks": { source: "x-user", network: "x", name: "Your bookmarks on X", title: "Bookmarks", shows: "posts" },
  "tiktok-trending": { source: "scrapecreators", network: "tiktok", name: "Trending on TikTok", title: "Trending", shows: "videos" },
  "tiktok-search": { source: "scrapecreators", network: "tiktok", name: "A search on TikTok", title: "Search", needs: "query", hint: "AI agents at work", shows: "videos" },
  // Your own account: what anyone can see of it (no sign-in at TikTok), your videos newest first with their numbers.
  "tiktok-profile": { source: "scrapecreators", network: "tiktok", name: "Your TikTok", title: "Your TikTok", needs: "handle", hint: "Your handle, like @yourname", shows: "videos" },
  "instagram-trending": { source: "scrapecreators", network: "instagram", name: "Trending reels on Instagram", title: "Trending reels", shows: "videos" },
  "youtube-trending": { source: "scrapecreators", network: "youtube", name: "Trending Shorts on YouTube", title: "Trending Shorts", shows: "videos" },
  "linkedin-search": { source: "scrapecreators", network: "linkedin", name: "A search on LinkedIn", title: "Search", needs: "query", hint: "AI agents", shows: "posts" },
  // Your own LinkedIn: what anyone can see of your profile (no sign-in at LinkedIn), your latest posts with their
  // reactions and comments. The profile is read, then each post (LINKEDIN_MINE at the most).
  "linkedin-profile": { source: "scrapecreators", network: "linkedin", name: "Your LinkedIn", title: "Your LinkedIn", needs: "handle", hint: "Your LinkedIn address, like linkedin.com/in/yourname", shows: "posts" },
  // The people whose followers you want to reach: each profile is read for its latest posts, and a post for its
  // numbers the first time it shows (PEOPLE_POSTS a person at the most).
  "linkedin-people": { source: "scrapecreators", network: "linkedin", name: "Your people on LinkedIn", title: "Your people", needs: "people", hint: "Their LinkedIn addresses, one a line", shows: "posts" },
};

/** How many of your own LinkedIn posts a refresh reads, each for its numbers. */
export const LINKEDIN_MINE = 8;
/** How many people one feed of your people follows, and how many of a person's latest posts a read looks at. */
export const PEOPLE_MOST = 30;
export const PEOPLE_POSTS = 3;
/** The feeds the stream reads by itself, once it is switched on (server/feeds.mjs). */
export const STREAMED = ["linkedin-search", "linkedin-people"];

/** What one refresh of a column costs at the most: dollars at X, or requests at ScrapeCreators. `column`: for your people, how many there are. */
export function priceOf(kind, column = null) {
  if (kind === "x-search") return { usd: X_COUNT * (X_PRICE.post + X_PRICE.user) };
  if (kind === "x-trends") return { usd: X_PRICE.trends };
  // Every bookmark and every author that comes along, at the price of your own things.
  if (kind === "x-bookmarks") return { usd: X_BOOKMARKS * 2 * X_PRICE.owned };
  // Your profile, then each of your latest posts.
  if (kind === "linkedin-profile") return { requests: 1 + LINKEDIN_MINE };
  // Each profile, and each new post of it.
  if (kind === "linkedin-people") return { requests: Math.max(1, column?.people?.length || 0) * (1 + PEOPLE_POSTS) };
  return { requests: 1 };
}

/** Dollars as words: "$0.15", "$1.00", and "under $0.01" for less than a cent. */
export const usdWords = (usd) => (usd > 0 && usd < 0.005 ? "under $0.01" : `$${(Math.round(usd * 100) / 100).toFixed(2)}`);

/** "1 request", "9 requests". */
const requestsWords = (n) => (n === 1 ? "1 request" : `${n} requests`);

/** What stands on a Refresh button: "$0.15", "1 request", or at the most "9 requests". */
export function priceShort(kind, column = null) {
  const price = priceOf(kind, column);
  return price.usd ? usdWords(price.usd) : requestsWords(price.requests);
}

/** "about $0.15", "1 request", or "up to 9 requests" (a refresh that reads as many as there are). */
export function priceWords(kind, column = null) {
  const price = priceOf(kind, column);
  return price.usd ? `about ${usdWords(price.usd)}` : price.requests > 1 ? `up to ${requestsWords(price.requests)}` : "1 request";
}

/** A column's name as its head shows it: what you look for, or what the column is. */
export const titleOf = (column) => {
  const kind = KINDS[column.kind];
  if (kind?.needs === "query" && column.query) return column.query;
  // A LinkedIn address goes by its end, "in/yourname"; a handle by "@yourname".
  if (kind?.needs === "handle" && column.query) return kind.network === "linkedin" ? `in/${column.query}` : `@${column.query}`;
  return kind?.title || "Feed";
};

/**
 * The places a column of trends can be those of. `woeid`: X's number for the place (1 is the whole world; the
 * countries' numbers are the ones X has always used for its trends, checked against a public list on 25 Nov 2026).
 * `region`: the two letters TikTok's trending feed takes for a country. X has trends for the whole world; TikTok's
 * trending feed is always that of one country.
 */
export const PLACES = [
  { name: "Worldwide", woeid: 1 },
  { name: "United States", woeid: 23424977, region: "US" },
  { name: "United Kingdom", woeid: 23424975, region: "GB" },
  { name: "Canada", woeid: 23424775, region: "CA" },
  { name: "Australia", woeid: 23424748, region: "AU" },
  { name: "Germany", woeid: 23424829, region: "DE" },
  { name: "France", woeid: 23424819, region: "FR" },
  { name: "Netherlands", woeid: 23424909, region: "NL" },
  { name: "Spain", woeid: 23424950, region: "ES" },
  { name: "United Arab Emirates", woeid: 23424738, region: "AE" },
  { name: "India", woeid: 23424848, region: "IN" },
  { name: "Japan", woeid: 23424856, region: "JP" },
  { name: "Brazil", woeid: 23424768, region: "BR" },
];

/** The place a column's trends are those of, by name. "" for a column that is not about a place. */
export function placeOf(column) {
  if (column.kind === "x-trends") return PLACES.find((place) => place.woeid === (column.woeid || 1))?.name || "Another place";
  if (column.kind === "tiktok-trending") return PLACES.find((place) => place.region === (column.region || "US"))?.name || column.region || "";
  return "";
}

/** How good a post on X must be to be shown: the fewest likes it may have. 0: any post. */
export const LIKES = [0, 50, 200, 1000];

/** How a search on TikTok can be ordered, and how old a video may be: what the service is told, and the words for it. */
export const TIKTOK_ORDERS = [
  ["most-liked", "Most liked"],
  ["relevance", "Most relevant"],
  ["date-posted", "Newest"],
];
export const TIKTOK_AGES = [
  ["yesterday", "since yesterday"],
  ["this-week", "this week"],
  ["this-month", "this month"],
  ["last-3-months", "the last 3 months"],
  ["last-6-months", "the last 6 months"],
  ["all-time", "any time"],
];
/** How old a post of a search on LinkedIn may be. */
export const LINKEDIN_AGES = [
  ["last-day", "the last day"],
  ["last-week", "the last week"],
  ["last-month", "the last month"],
  ["last-year", "the last year"],
];

/** The choices a search column has: each with the values it takes. */
export const PICKS = {
  "x-search": { sort: ["relevancy", "recency"], likes: LIKES, lang: ["en", "any"], replies: ["without", "with"] },
  "tiktok-search": { sort: TIKTOK_ORDERS.map(([id]) => id), posted: TIKTOK_AGES.map(([id]) => id) },
  "linkedin-search": { posted: LINKEDIN_AGES.map(([id]) => id) },
};
/** What a new column starts with: good posts only. */
export const STARTS = { "x-search": { sort: "relevancy", likes: 50, lang: "en", replies: "without" }, "tiktok-search": { sort: "most-liked", posted: "this-week" } };
/** How a column without a written choice is read: the way it was read before there were choices. */
const READ_AS = { "x-search": { sort: "recency", likes: 0, lang: "any", replies: "with" }, "tiktok-search": { sort: "relevance", posted: "this-week" }, "linkedin-search": { posted: "last-day" } };

/** A column's choice for one thing (`name`: "sort", "likes", ...), as it is read. */
export const pickOf = (column, name) => column[name] ?? READ_AS[column.kind]?.[name];

const wordsOf = (list, id) => list.find(([one]) => one === id)?.[1] || "";

/** A bar of likes in words: "50+ likes", or "Any post" when there is none. */
export const likesWords = (likes) => (likes > 0 ? `${countWords(likes)}+ likes` : "Any post");

/** Which posts or videos a search column asks for, in a few words: they stand under its name. "" for a column that is no search. */
export function pickWords(column) {
  if (column.kind === "x-search") return [likesWords(pickOf(column, "likes")), pickOf(column, "lang") === "en" ? "English" : "", pickOf(column, "sort") === "recency" ? "newest first" : ""].filter(Boolean).join(" · ");
  if (column.kind === "tiktok-search") return `${wordsOf(TIKTOK_ORDERS, pickOf(column, "sort"))} · ${wordsOf(TIKTOK_AGES, pickOf(column, "posted"))}`;
  if (column.kind === "linkedin-search") return wordsOf(LINKEDIN_AGES, pickOf(column, "posted")).replace(/^./, (letter) => letter.toUpperCase());
  return "";
}

/** 1200 -> "1.2K", 2100000 -> "2.1M". */
export function countWords(n) {
  const short = (value, sign) => `${value >= 10 ? Math.round(value) : Math.round(value * 10) / 10}${sign}`;
  return n >= 1_000_000 ? short(n / 1_000_000, "M") : n >= 1000 ? short(n / 1000, "K") : String(n);
}

const THINGS = { video: { tiktok: "video on TikTok", instagram: "reel on Instagram", youtube: "Short on YouTube" }, post: { x: "post on X", linkedin: "post on LinkedIn" }, trend: { x: "trend on X" } };
/** What a feed showed, in a few words: "video on TikTok", "post on X", "trend on X". `about`: { kind, network }. */
export const thingOf = ({ kind, network }) => THINGS[kind]?.[network] || "post";

/** Whose it is and what: "@indiedev's video on TikTok", "the trend #AIAgents on X". `about`: { kind, network, text, author }. */
export function aboutWords(about) {
  if (about.kind === "trend") return `the trend ${about.text} on ${NETWORK_NAMES[about.network] || "X"}`;
  const who = about.author?.handle ? `@${about.author.handle}` : about.author?.name || "";
  return who ? `${who}'s ${thingOf(about)}` : `a ${thingOf(about)}`;
}
