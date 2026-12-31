// The slides of a TikTok carousel made in the person's template (web/slides.js draws them). The page, the server and
// the agents' door all go by these rules: what a slide is, how much it holds, and the key that says whether a
// slide's drawing is still the slide as it is now.
// The template: a cover (a photo with a small line, the big line and a small line), white point slides (a title, a
// few words, pictures or a prompt box, a handwritten tag) and the same outro picture at the end.

/** The kinds of slide. `hint`: what one is, in a few words. */
export const SLIDE_KINDS = {
  cover: { name: "Cover", hint: "Your photo, with a small line, the big line and a small line on it" },
  point: { name: "Point", hint: "A title and a few words, with pictures or a prompt box" },
  outro: { name: "Outro", hint: "Your outro picture: the same at the end of every carousel" },
};
/** How much a slide holds: letters of each part, and pictures on a point. */
export const SLIDE_MOST = { top: 60, title: 80, words: 320, prompt: 700, after: 200, label: 40, pictures: 4 };
/** The template's version: when the way slides look changes, every slide is drawn again. */
export const LOOK = 1;
/** How many pictures each kind shows. A cover's is its photo, the outro's its whole slide. */
const PICTURES = { cover: 1, point: SLIDE_MOST.pictures, outro: 1 };

const letters = (text, most) => [...text].slice(0, most).join("");
const oneLine = (given, most) => letters(String(given ?? "").replace(/\s+/g, " ").trim(), most);
/** Words that may have lines of their own: each line is kept, an empty line between them at most. */
const someLines = (given, most) =>
  letters(
    String(given ?? "")
      .replace(/\r\n?/g, "\n")
      .split("\n")
      .map((line) => line.replace(/[^\S\n]+/g, " ").trim())
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim(),
    most,
  );

/** The pictures of a slide: a place in a project (`file`, and the `project` when it is known), with a label on a point. */
function picturesOf(given, kind) {
  return (Array.isArray(given) ? given : given ? [given] : [])
    .map((one) => (typeof one === "string" ? { file: one } : one && typeof one === "object" && !Array.isArray(one) ? one : null))
    .filter((one) => one && typeof one.file === "string" && one.file.trim())
    .slice(0, PICTURES[kind])
    .map((one) => {
      const label = kind === "point" ? oneLine(one.label, SLIDE_MOST.label) : "";
      return { ...(typeof one.project === "string" && one.project ? { project: one.project } : {}), file: one.file.trim(), ...(label ? { label } : {}) };
    });
}

/**
 * A slide, kept clean: its kind and only that kind's parts, the empty ones left out. A cover: `top` (the small line
 * on top), `title` (the big line), `words` (the small line under) and its photo. A point: `title`, `words`, `prompt`
 * (the prompt box), `after` (words under the pictures) and up to four pictures. The outro: its picture, or none (the
 * saved outro then). A kind the template does not know is a point; words alone are a point with those words.
 * Null: it is no slide. What the server adds (its drawing) is never taken from what is given.
 */
export function slideOf(given) {
  if (typeof given === "string") {
    const words = someLines(given, SLIDE_MOST.words);
    return words ? { kind: "point", words } : null;
  }
  if (!given || typeof given !== "object" || Array.isArray(given)) return null;
  const kind = typeof given.kind === "string" && Object.hasOwn(SLIDE_KINDS, given.kind) ? given.kind : "point";
  const slide = { kind };
  const put = (part, value) => {
    if (value) slide[part] = value;
  };
  if (kind === "cover") {
    put("top", oneLine(given.top, SLIDE_MOST.top));
    put("title", oneLine(given.title, SLIDE_MOST.title));
    put("words", oneLine(given.words, SLIDE_MOST.top));
  }
  if (kind === "point") {
    put("title", someLines(given.title, SLIDE_MOST.title));
    put("words", someLines(given.words, SLIDE_MOST.words));
    put("prompt", someLines(given.prompt, SLIDE_MOST.prompt));
    put("after", someLines(given.after, SLIDE_MOST.after));
  }
  const pictures = picturesOf(given.pictures ?? given.picture, kind);
  if (pictures.length) slide.pictures = pictures;
  return slide;
}

/**
 * Is this plan made of slides in the template? A slides plan is once it holds a made slide. One that holds lines of
 * words (as drafts from before do), or nothing yet, is not: pictures added to it by hand stay its pictures.
 */
export const madeOf = (plan) => Boolean(plan && plan.kind === "slides" && Array.isArray(plan.slides) && plan.slides.length > 0 && plan.slides.every((one) => one && typeof one === "object"));

/** FNV-1a over the text, from one of two starting points: eight hex letters. */
function fnv(text, seed) {
  let hash = seed;
  for (let at = 0; at < text.length; at++) {
    hash ^= text.charCodeAt(at);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

/**
 * A slide's key: twelve hex letters, the same for the same slide in the same template, another one when its words,
 * its pictures or what it shows of the template changed. `look`: { tag, outro } (the handwritten tag a point shows,
 * the saved outro picture an outro without one of its own shows). A drawing is the slide as it is now when its key
 * is the slide's key.
 */
export function slideKey(slide, look = {}) {
  const pictures = (slide?.pictures || []).map((one) => [one.project || "", one.file || "", one.label || ""]);
  const tag = slide?.kind === "point" ? String(look.tag || "") : "";
  const outro = slide?.kind === "outro" && !pictures.length && look.outro ? [look.outro.project || "", look.outro.file || ""] : null;
  const text = JSON.stringify([LOOK, tag, slide?.kind || "", slide?.top || "", slide?.title || "", slide?.words || "", slide?.prompt || "", slide?.after || "", pictures, outro]);
  return (fnv(text, 2166136261) + fnv(text, 84696351)).slice(0, 12);
}
