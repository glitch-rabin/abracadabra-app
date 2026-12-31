// Portable defaults. Set personal voice and receipts in Socials.
export const VOICE_STARTER = "Write in plain, lowercase language. Use facts from the source.";
export const RECEIPTS_STARTER = [];

const EMOJI = /[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu;

/**
 * What can be mended without asking again: curly quotes become straight ones, a dash between words a comma, an
 * exclamation mark a full stop, hashtags and emoji go, and a sentence starts with a small letter (your voice),
 * unless its first word is "I" or a short form or name with capitals inside it (GTM, API, iPhone).
 */
export function tidy(text) {
  let out = String(text || "")
    .replace(/[“”„«»]/g, '"')
    .replace(/[‘’‚]/g, "'")
    .replace(/…/g, "...")
    .replace(/\s*[—–]\s*/g, ", ")
    .replace(/(^|\s)#[\p{L}\p{N}_]+/gu, "$1")
    .replace(EMOJI, "")
    .replace(/!+/g, ".")
    .replace(/[ \t]+/g, " ")
    .replace(/ ([.,?])/g, "$1")
    .replace(/,\s*\./g, ".")
    .replace(/\.{4,}/g, "...")
    .replace(/([^.])\.\.(?!\.)/g, "$1.")
    .trim();
  // A small letter at the start of every sentence, when its first word is a plain word.
  out = out.replace(/(^|[.?]\s+|\n\s*)([A-Z])([a-z']*)(?=[\s,.?:]|$)/g, (all, before, first, rest) => (first === "I" && (rest === "" || rest.startsWith("'")) ? all : `${before}${first.toLowerCase()}${rest}`));
  return out;
}

const WORN = ["delve", "landscape", "leverage", "unlock", "game changer", "game-changer", "moat", "robust", "seamless", "crucial", "journey", "elevate", "navigate", "testament", "the reality is", "here's the thing", "at the end of the day"];
const PRAISE = /^\s*(great|love|loved|awesome|fantastic|amazing|brilliant|excellent|insightful|spot on|well said|so true|this resonates|couldn'?t agree more|100%|nice (post|one|take|write)|thanks for sharing|what a)\b/i;

/** The giveaways of generated text still in a comment, by name, each once; none: []. Read after tidy(). */
export function tellsIn(text) {
  const said = String(text || "");
  const found = [];
  const add = (name) => found.includes(name) || found.push(name);
  // The turn "it's not X, it's Y", in one sentence or across two.
  if (/\b(not|isn'?t|aren'?t|wasn'?t|weren'?t)\b[^.?]{0,80}[,.]\s*(it'?s|it is|that'?s|they'?re)\b/i.test(said)) add("not X, it's Y");
  if (/\bnot (just|only|merely|simply)\b/i.test(said)) add("not just");
  if (/\bless about\b[^.?]*\bmore about\b/i.test(said)) add("less about, more about");
  if (PRAISE.test(said)) add("praise opener");
  for (const word of WORN) if (new RegExp(`\\b${word.replace(/[-\s]/g, "[-\\s]")}\\b`, "i").test(said)) add(`worn word: ${word.replace("-", " ")}`);
  if (/^\s*(i'?m |i am )?curious\b/i.test(said)) add("opener: curious");
  if (/[—–]/.test(said)) add("dash");
  if (/;/.test(said)) add("semicolon");
  const sentences = said.split(/(?<=[.?])\s+/).map((one) => one.trim()).filter(Boolean);
  if (sentences.length > 1 && sentences.some((one) => one.split(/\s+/).length <= 2)) add("chopped sentence");
  if (said.split(/\s+/).filter(Boolean).length > 60) add("too long");
  return found;
}
