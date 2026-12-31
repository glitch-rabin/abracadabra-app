// What each social network takes, and what is in the way of a post.
// The server and the page both go by this file, so the tab shows exactly what the server will say.
// (How many letters and which files each network takes: read from Zernio's reference on 30 Nov 2026; TikTok's 35
// pictures, its cover and its sound on 2 Dec 2026; its title, its promotion label and what TikTok asks of an app
// that posts, from TikTok's own guidelines and Zernio's reference, on 2 Dec 2026.)

/**
 * The four networks the tab posts to. `platform`: Zernio's name for it. `most`: how many letters a post takes.
 * `media`: it takes no post without a picture or a video. `refuses`: the kinds of picture it does not take.
 * `pictures`: how many pictures one post takes.
 */
import { madeOf, slideOf } from "./slide-rules.js";

export const NETWORKS = {
  x: { name: "X", platform: "twitter", most: 280, media: false, refuses: [], pictures: 4 },
  linkedin: { name: "LinkedIn", platform: "linkedin", most: 3000, media: false, refuses: ["webp"], pictures: 10 },
  tiktok: { name: "TikTok", platform: "tiktok", most: 2200, media: true, refuses: ["gif"], pictures: 35 },
  instagram: { name: "Instagram", platform: "instagram", most: 2200, media: true, refuses: ["webp", "gif"], pictures: 10 },
};

/**
 * How much of a post LinkedIn's feed shows before "…see more": about 140 letters on a phone and 210 on a computer,
 * or three lines, whichever ends first. LinkedIn does not publish it: these are the measures people go by (7 Dec
 * 2026). Gives { shown, cut }: the words above the cut, ended at a space, and whether anything is under it.
 */
export function linkedinFold(text, screen = "phone") {
  const words = String(text ?? "").replace(/\r\n?/g, "\n").trimEnd();
  const letters = [...words];
  const most = screen === "computer" ? 210 : 140;
  let lines = 1;
  let at = 0;
  for (; at < letters.length && at < most; at += 1) {
    if (letters[at] === "\n" && (lines += 1) > 3) break;
  }
  if (at >= letters.length) return { shown: words, cut: false };
  let end = at;
  // Cut in the middle of a line: at its last space, unless that is far back (one very long word).
  if (letters[at] !== "\n") {
    const space = letters.slice(0, at + 1).lastIndexOf(" ");
    if (space > most * 0.6) end = space;
  }
  return { shown: letters.slice(0, end).join("").trimEnd(), cut: true };
}

/** Is there a link in the words: "https://…", "www.…", or a name with a known ending and a path ("example.com/page")? */
export const hasLink = (text) => /\bhttps?:\/\/\S|\bwww\.[a-z0-9-]+\.[a-z]{2,}|\b[a-z0-9-]+\.(?:com|ai|io|co|org|net|dev|app|me)\/\S/i.test(String(text ?? ""));

/** Who may see a TikTok post: TikTok's own word for it, and ours. */
export const TIKTOK_SEEN_BY = [
  ["PUBLIC_TO_EVERYONE", "Everyone"],
  ["FOLLOWER_OF_CREATOR", "Followers"],
  ["MUTUAL_FOLLOW_FRIENDS", "Friends"],
  ["SELF_ONLY", "Only me"],
];

const SEEN = TIKTOK_SEEN_BY.map(([id]) => id);

/** Where TikTok's Music Usage Confirmation stands: you agree to it with each post. */
export const TIKTOK_MUSIC = "https://www.tiktok.com/legal/page/global/music-usage-confirmation/en";
/** Where TikTok's Branded Content Policy stands: with branded content you agree to it as well. */
export const TIKTOK_BRANDED = "https://www.tiktok.com/legal/page/global/bc-policy/en";
/** How many letters the title of TikTok slides takes. */
export const TIKTOK_TITLE = 90;
/**
 * The promotion label of a TikTok (TikTok calls it content disclosure). "open": switched on, and not said yet what
 * it promotes. "brand": your own brand (TikTok shows "Promotional content"). "paid": branded content, for someone
 * else (TikTok shows "Paid partnership"). "both": the two at once.
 */
export const TIKTOK_PROMO = ["open", "brand", "paid", "both"];

/**
 * A TikTok is the video or the slides, not the caption: a draft can carry a plan for one.
 * The kinds of plan. `needs`: what it is posted with, as the checklist names it. `wait`: the same inside a sentence.
 */
export const PLAN_KINDS = {
  talk: { name: "Talking head", needs: "Your clip", wait: "your clip" },
  voice: { name: "Voiceover", needs: "Video", wait: "its video" },
  slides: { name: "Slides", needs: "Pictures", wait: "its pictures" },
};
/** How much a plan holds: letters of hook, lines of script (and letters in each part), slides (and letters in one), letters of sound idea. */
export const PLAN_MOST = { hook: 200, script: 12, time: 20, say: 300, show: 200, slides: 35, slide: 200, sound: 200 };

const oneLine = (given, most) => [...String(given ?? "").replace(/\s+/g, " ").trim()].slice(0, most).join("");

/**
 * The slides of a plan: lines of words (one per slide, as drafts from before have them) or slides made in the
 * template (web/slide-rules.js), never both. One made slide in the list makes it made: a line is then a point
 * with those words.
 */
function slidesOf(given) {
  const list = Array.isArray(given) ? given : [];
  if (list.some((one) => one && typeof one === "object" && !Array.isArray(one)))
    return list
      .map((one) => (typeof one === "number" ? slideOf(String(one)) : slideOf(one)))
      .filter(Boolean)
      .slice(0, PLAN_MOST.slides);
  return list
    .filter((one) => typeof one === "string" || typeof one === "number")
    .map((one) => oneLine(one, PLAN_MOST.slide))
    .filter(Boolean)
    .slice(0, PLAN_MOST.slides);
}

/**
 * A plan, kept clean: { kind, hook, script: [{ time, say, show }], slides: [words] or [slide], sound }. Null: it is no plan
 * (its kind is none of the three). A script is for the two kinds of video, slides for slides; both are kept, so a
 * change of kind loses nothing.
 */
export function planOf(given) {
  if (!given || typeof given !== "object" || Array.isArray(given) || typeof given.kind !== "string" || !Object.hasOwn(PLAN_KINDS, given.kind)) return null;
  const script = (Array.isArray(given.script) ? given.script : [])
    .filter((one) => one && typeof one === "object" && !Array.isArray(one))
    .map((one) => ({ time: oneLine(one.time, PLAN_MOST.time), say: oneLine(one.say, PLAN_MOST.say), show: oneLine(one.show, PLAN_MOST.show) }))
    .filter((one) => one.say || one.show)
    .slice(0, PLAN_MOST.script);
  const slides = slidesOf(given.slides);
  return { kind: given.kind, hook: oneLine(given.hook, PLAN_MOST.hook), script, slides, sound: oneLine(given.sound, PLAN_MOST.sound) };
}

/** What a planned draft still needs: [{ what, ok }]. What is written comes first, then what it is posted with. */
export function planNeeds(plan, media = []) {
  if (!plan || !PLAN_KINDS[plan.kind]) return [];
  const videos = media.filter((item) => item.kind === "video").length;
  const pictures = media.length - videos;
  // Slides made in the template: each is drawn by the app, and a drawing counts while it is the slide as it is now.
  if (madeOf(plan)) {
    const count = plan.slides.length;
    const drawn = plan.slides.filter((slide) => slide.drawn?.fresh === true).length;
    const full = plan.slides.map((slide, at) => (slide.drawn?.fresh === true && slide.drawn.over ? at + 1 : 0)).filter(Boolean);
    return [
      { what: "Slides", ok: count > 0 },
      { what: count && drawn < count ? `Pictures: ${drawn} of ${count}` : "Pictures", ok: count > 0 && drawn === count },
      ...full.map((at) => ({ what: `Slide ${at} is too full`, ok: false })),
    ];
  }
  if (plan.kind === "slides") {
    const lines = plan.slides.length;
    const enough = pictures >= Math.max(1, lines);
    return [
      { what: "Slides", ok: lines > 0 },
      { what: pictures && !enough ? `Pictures: ${pictures} of ${lines}` : "Pictures", ok: enough },
    ];
  }
  return [
    { what: "Script", ok: plan.script.length > 0 },
    { what: PLAN_KINDS[plan.kind].needs, ok: videos > 0 },
  ];
}

/** A plan's kind in a few words: "Talking head", "Slides · 5". */
export const planLine = (plan) => (!plan || !PLAN_KINDS[plan.kind] ? "" : plan.kind === "slides" && plan.slides.length ? `Slides · ${plan.slides.length}` : PLAN_KINDS[plan.kind].name);

/**
 * What a planned draft waits for before it can go out, in one calm sentence: a script is not a video yet, and that
 * is no fault. "": it waits for nothing, there is something to post.
 */
export function planWaits(plan, media = []) {
  if (madeOf(plan) && plan.slides.length) return plan.slides.every((slide) => slide.drawn?.fresh === true) ? "" : "The slides are being drawn in your template.";
  if (!plan || !PLAN_KINDS[plan.kind] || media.length) return "";
  if (plan.kind === "slides") return plan.slides.length ? "The slides are written. They need their pictures before it can go out." : "It needs its pictures before it can go out.";
  return `${plan.script.length ? "The script is ready. " : ""}It needs ${PLAN_KINDS[plan.kind].wait} before it can go out.`;
}

const ENDINGS = { picture: /\.(png|jpe?g|webp|gif)$/i, video: /\.(mp4|mov|m4v)$/i };
/** What a file is for a post, by its ending: "picture", "video", or "" when the tab cannot post it. */
export const mediaKindOf = (name) => (ENDINGS.picture.test(String(name || "")) ? "picture" : ENDINGS.video.test(String(name || "")) ? "video" : "");

/** How long a post's words are, the way the networks count: by letter, not by byte. */
export const lettersOf = (text) => [...String(text || "")].length;

const some = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;
const KINDS = { webp: "WebP", gif: "GIF" };

/**
 * What is in the way of a TikTok, or "". `creator`: what TikTok says the account may do, when it was asked
 * ({ more, seenBy }); without it the rules go by what they know.
 */
function tiktokWrong(tiktok, { videos, pictures, creator }) {
  // TikTok itself takes no more posts from the account for now: that holds for its inbox too.
  if (creator && creator.more === false) return "TikTok takes no more posts from this account right now. Try again later, or post in the TikTok app.";
  const title = lettersOf(String(tiktok.title || "").trim());
  if (pictures && title > TIKTOK_TITLE) return `The title is ${some(title - TIKTOK_TITLE, "letter")} too long: TikTok takes ${TIKTOK_TITLE}.`;
  // In your TikTok inbox the rest is picked in the TikTok app: nothing of it can be in the way here.
  if (tiktok.inbox) return "";
  // TikTok takes a video from an app for everyone only, and the AI label only on a video. Its inbox takes both.
  if (videos && (tiktok.privacy || "PUBLIC_TO_EVERYONE") !== "PUBLIC_TO_EVERYONE") return "TikTok takes a video from an app for everyone only. Pick Everyone, or send it to your TikTok inbox.";
  if (pictures && tiktok.ai === true) return "TikTok takes the Made with AI label on videos only. Send the pictures to your TikTok inbox and set it there.";
  if (["paid", "both"].includes(tiktok.promo) && tiktok.privacy === "SELF_ONLY") return "Branded content cannot be for you only. Pick who else can watch it, or take the label off.";
  if (creator?.seenBy?.length && SEEN.includes(tiktok.privacy) && !creator.seenBy.includes(tiktok.privacy)) return `TikTok does not offer “${TIKTOK_SEEN_BY.find(([id]) => id === tiktok.privacy)[1]}” for this account. Pick who can watch it again.`;
  return "";
}

/**
 * What is in the way of posting, in plain words: [{ account, network, words }]. An empty list: it can go out.
 * `post`: { text, media: [{ name, kind }], to: [account ids], options: { tiktok } }. `accounts`: your accounts, each
 * { id, network }. `creators`: what TikTok says each TikTok account may do, by the account's id, where it was
 * asked. What concerns the whole post has no account ("").
 */
export function problemsOf(post, accounts = [], creators = {}) {
  const text = String(post.text || "");
  const media = post.media || [];
  const to = post.to || [];
  const tiktok = post.options?.tiktok || {};
  const whole = (words) => ({ account: "", network: "", words });
  const videos = media.filter((item) => item.kind === "video").length;
  const pictures = media.length - videos;
  if (!text.trim() && !media.length) return [whole("Write something, or add a picture or a video.")];
  if (videos && pictures) return [whole("A post takes pictures or one video, not both.")];
  if (videos > 1) return [whole("A post takes one video.")];
  if (!to.length) return [whole("Pick at least one account to post to.")];
  const letters = lettersOf(text);
  const found = [];
  for (const id of to) {
    const account = accounts.find((one) => one.id === id);
    const net = account && NETWORKS[account.network];
    if (!net) {
      found.push({ account: id, network: "", words: "One of the accounts is not connected any more." });
      continue;
    }
    const say = (words) => found.push({ account: id, network: account.network, words });
    const odd = media.map((item) => /\.(\w+)$/.exec(item.name || "")?.[1]?.toLowerCase()).find((ending) => net.refuses.includes(ending));
    if (letters > net.most) say(`${some(letters - net.most, "letter")} too long for ${net.name}: it takes ${net.most}.`);
    else if (net.media && !media.length) say(`${net.name} takes no post without a picture or a video.`);
    else if (odd) say(`${net.name} takes no ${KINDS[odd]} pictures: use a JPEG or a PNG.`);
    else if (pictures > net.pictures) say(`${net.name} takes up to ${net.pictures} pictures in one post.`);
    else if (account.network === "tiktok") {
      const words = tiktokWrong(tiktok, { videos, pictures, creator: creators?.[id] });
      if (words) say(words);
    }
  }
  return found;
}

/**
 * What you still pick before a post goes out, in plain words: [{ account, network, words }]. It is no fault of the
 * post, so a draft does not say it as one: TikTok asks that who can watch a post is your own pick each time, never
 * a preset, and that a promotion says what it promotes. In your TikTok inbox both are picked in the TikTok app.
 */
export function stillToPick(post, accounts = []) {
  const tiktok = post.options?.tiktok || {};
  if (tiktok.inbox) return [];
  const open = [];
  for (const id of post.to || []) {
    if (accounts.find((one) => one.id === id)?.network !== "tiktok") continue;
    if (!SEEN.includes(tiktok.privacy)) open.push({ account: id, network: "tiktok", words: "Pick who can watch it on TikTok." });
    else if (tiktok.promo === "open") open.push({ account: id, network: "tiktok", words: "Say what it promotes: your brand, or branded content." });
  }
  return open;
}
