// Slides in the person's own template, drawn in the page: the slide maker.
// A slide is real HTML in one template: white 1080 x 1350, titles in Archivo Black Italic, words in
// Inter, the handwritten tag in Caveat, prompts in JetBrains Mono. It shows live in the editor. A JPEG of it is made by
// putting the same HTML inside an SVG and drawing that onto a canvas: the app's browser engine allows that (checked in
// the hidden window on 3 Dec 2026). What a slide is: web/slide-rules.js.

import { mediaURL } from "./ui/come-back.js";
export const SLIDE_W = 1080;
export const SLIDE_H = 1350;
/** Where a slide's content may stand: from 96 px under the top to 110 px over the bottom (the tag's line). */
const TOP_MOST = 96;
const TOP_LEAST = 330;
const BOTTOM = 1240;
const ROOM = BOTTOM - TOP_MOST;

/** The four fonts of the template (all under the SIL Open Font License: web/fonts/README.md). */
const FONTS = [
  { family: "Slide Archivo", url: "/fonts/archivo-italic.woff2", style: "italic", weight: "100 900", stretch: "62% 125%" },
  { family: "Slide Inter", url: "/fonts/inter.woff2", style: "normal", weight: "100 900" },
  { family: "Slide Caveat", url: "/fonts/caveat.woff2", style: "normal", weight: "400 700" },
  { family: "Slide Mono", url: "/fonts/jetbrains-mono.woff2", style: "normal", weight: "100 800" },
];

/** The template, with its sizes kept. */
const CSS = `
.slide{position:relative;width:1080px;height:1350px;overflow:hidden;background:#fff;color:#0c0c0c;font-family:'Slide Inter',system-ui,sans-serif;-webkit-font-smoothing:antialiased;text-rendering:geometricPrecision;box-sizing:border-box;text-align:left;font-size:16px;line-height:normal;letter-spacing:normal}
.slide *{box-sizing:border-box;margin:0}
.slide .t{font-family:'Slide Archivo',sans-serif;font-style:italic;font-weight:900;letter-spacing:-0.025em;word-spacing:0.08em;text-transform:uppercase;line-height:.9}
.slide .tag{position:absolute;left:46px;bottom:38px;font-family:'Slide Caveat',cursive;font-weight:500;font-size:36px;line-height:1.2;color:#111}
.slide .wrap{position:absolute;left:0;right:0;top:0;display:flex;flex-direction:column;align-items:center;padding:0 100px}
.slide h1.t{font-size:86px;text-align:center;margin-bottom:34px;max-width:900px;white-space:pre-line;overflow-wrap:anywhere}
.slide .b{font-size:38px;line-height:1.3;text-align:center;margin-bottom:40px;font-weight:400;letter-spacing:-0.012em;max-width:860px;white-space:pre-line;overflow-wrap:anywhere}
.slide .b b{font-weight:700}
.slide .code{font-family:'Slide Mono',monospace;font-size:28px;font-weight:500;line-height:1.45;background:#0f0f10;color:#eaeaea;border-radius:18px;padding:34px 38px;width:860px;text-align:left;white-space:pre-wrap;overflow-wrap:anywhere;margin-bottom:36px}
.slide .code .k{color:#9ad1ff}
.slide .pics{display:flex;flex-wrap:wrap;justify-content:center;align-items:flex-start;margin-bottom:40px;max-width:880px}
.slide .cell{position:relative;display:flex;flex-direction:column;align-items:center}
.slide .cell img{display:block;object-fit:cover;border-radius:12px}
.slide .one img{object-fit:contain;border-radius:10px;width:auto;height:auto}
.slide .cap{font-size:24px;color:#8a8a8a;letter-spacing:.01em;margin-top:14px;text-align:center;line-height:1.25;max-width:100%}
.slide .letter{position:absolute;left:14px;top:10px;font-size:64px;color:#fff;text-shadow:0 2px 12px rgba(0,0,0,.45)}
.slide .gone{display:flex;align-items:center;justify-content:center;background:#f1f1f1;color:#9a9a9a;font-size:24px;border-radius:12px}
.slide .wrap>:last-child{margin-bottom:0}
.slide .bg{position:absolute;inset:0;width:1080px;height:1350px;object-fit:cover;object-position:50% 100%}
.slide .backdrop{position:absolute;inset:0;background:#e9e8e5}
.slide .hd{position:absolute;left:60px;right:60px;top:120px;text-align:center;color:#0c0c0c}
.slide .s{font-size:66px;font-weight:500;letter-spacing:-0.03em;line-height:1.05}
.slide .big{font-size:170px;white-space:nowrap;display:inline-block;margin:10px 0 14px}
.slide .full{position:absolute;inset:0;width:1080px;height:1350px;object-fit:cover}
`;

let loading = null;
/** The fonts and the template's rules, in the page once. */
export function ready() {
  loading ||= (async () => {
    if (!document.getElementById("slide-css")) {
      const style = document.createElement("style");
      style.id = "slide-css";
      style.textContent = CSS;
      document.head.append(style);
    }
    await Promise.all(
      FONTS.map(async (font) => {
        const face = new FontFace(font.family, `url(${font.url})`, { style: font.style, weight: font.weight, ...(font.stretch ? { stretch: font.stretch } : {}) });
        document.fonts.add(await face.load());
      }),
    );
  })();
  return loading;
}

/** Can this slide be drawn? An outro needs a picture: its own, or the one that was kept. */
export const drawable = (slide, look = {}) => !(slide?.kind === "outro" && !slide.pictures?.length && !look.outro?.file);

const make = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

/** Words with **bold** parts. */
function words(className, text) {
  const node = make("p", className);
  String(text)
    .split(/(\*\*[^*]+?\*\*)/g)
    .filter(Boolean)
    .forEach((part) => node.append(/^\*\*[^*]+\*\*$/.test(part) ? make("b", "", part.slice(2, -2)) : document.createTextNode(part)));
  return node;
}

/** A prompt box: each line's lead, up to its colon, in blue ("Camera:"). */
function promptBox(text) {
  const node = make("div", "code");
  String(text)
    .split("\n")
    .forEach((line, at) => {
      if (at) node.append(document.createTextNode("\n"));
      const lead = /^([^:\n]{1,28}:)(.*)$/.exec(line);
      if (lead) node.append(make("span", "k", lead[1]), document.createTextNode(lead[2]));
      else node.append(document.createTextNode(line));
    });
  return node;
}

/** A picture of the slide, read from its project; one that is gone shows a grey box. */
function picture(item, src, className = "") {
  const img = make("img", className);
  img.alt = "";
  img.decoding = "sync";
  img.src = mediaURL(src(item));
  return img;
}

/** The slide as HTML in the template, not laid out yet. `look`: { tag, outro }. `src(picture)`: where a picture is read. */
function build(slide, look, src) {
  const node = make("div", "slide");
  node.dataset.kind = slide.kind;
  if (slide.kind === "cover") {
    const photo = slide.pictures?.[0];
    node.append(photo ? picture(photo, src, "bg") : make("div", "backdrop"));
    const head = make("div", "hd");
    if (slide.top) head.append(make("div", "s", slide.top));
    if (slide.title) head.append(make("div", "t big", slide.title));
    if (slide.words) head.append(make("div", "s", slide.words));
    node.append(head);
    return node;
  }
  if (slide.kind === "outro") {
    const own = slide.pictures?.[0] || look.outro;
    if (own?.file) node.append(picture(own, src, "full"));
    return node;
  }
  const wrap = make("div", "wrap");
  if (slide.title) wrap.append(make("h1", "t", slide.title));
  if (slide.words) wrap.append(words("b", slide.words));
  if (slide.prompt) wrap.append(promptBox(slide.prompt));
  const items = slide.pictures || [];
  if (items.length) {
    const pics = make("div", `pics n${items.length}`);
    // Labels of a letter or two (A, B, C, D) stand on the pictures, as on a "your call" slide; others under them.
    const letters = items.every((item) => item.label && [...item.label].length <= 2);
    for (const item of items) {
      const cell = make("div", items.length === 1 ? "cell one" : "cell");
      cell.append(picture(item, src));
      if (item.label) cell.append(make("div", letters ? "t letter" : "cap", item.label));
      pics.append(cell);
    }
    wrap.append(pics);
  }
  if (slide.after) wrap.append(words("b after", slide.after));
  node.append(wrap);
  if (look.tag) node.append(make("div", "tag", look.tag));
  return node;
}

/** Wait for the pictures of a slide: a picture that cannot be read becomes a grey box of its size. */
async function pictures(node) {
  await Promise.all(
    [...node.querySelectorAll("img")].map(async (img) => {
      try {
        await img.decode();
      } catch {
        img.dataset.gone = "1";
      }
    }),
  );
}

/** A picture that could not be read, as a grey box of the size it was given. */
function grey(img, width, height) {
  const box = make("div", "gone", "Picture missing");
  box.style.width = `${Math.round(width)}px`;
  box.style.height = `${Math.round(height)}px`;
  img.replaceWith(box);
}

/**
 * Lay a slide out, the way the template's slides stand: the words keep their sizes, the pictures take the room that is left, the
 * whole sits a little above the middle. A cover's big line is made smaller until it fits. Says whether it is too full.
 */
function layout(node, slide) {
  if (slide.kind === "outro") return false;
  if (slide.kind === "cover") {
    const big = node.querySelector(".big");
    let size = 170;
    while (big && big.scrollWidth > 960 && size > 60) {
      size -= 2;
      big.style.fontSize = `${size}px`;
    }
    const head = node.querySelector(".hd");
    return Boolean((big && big.scrollWidth > 960) || (head && head.offsetHeight > 700));
  }
  const wrap = node.querySelector(".wrap");
  const pics = wrap.querySelector(".pics");
  // The words first, without the pictures: what is left is the pictures' room.
  if (pics) pics.style.display = "none";
  const words = wrap.scrollHeight + (pics && wrap.children.length > 1 ? 40 : 0);
  if (pics) pics.style.display = "";
  let over = false;
  if (pics) {
    const cells = [...pics.children];
    const n = cells.length;
    const caps = cells.some((cell) => cell.querySelector(".cap")) ? 52 : 0;
    const rows = n === 4 ? 2 : 1;
    let room = Math.floor((ROOM - words - caps * rows - (rows - 1) * 18) / rows);
    if (room < 160) {
      over = true;
      room = 160;
    }
    const sizes = { 1: [860, 1075], 2: [421, 560], 3: [274, 400], 4: [340, 425] }[n];
    pics.style.gap = n === 4 ? "18px" : n === 3 ? "19px" : n === 2 ? "18px" : "0";
    if (n === 4) pics.style.width = "698px";
    for (const cell of cells) {
      const img = cell.querySelector("img");
      if (n === 1) {
        img.style.maxWidth = `${sizes[0]}px`;
        img.style.maxHeight = `${Math.min(sizes[1], room)}px`;
        if (img.dataset.gone) grey(img, sizes[0], Math.min(480, room));
      } else {
        const height = Math.min(sizes[1], room);
        cell.style.width = `${sizes[0]}px`;
        if (img.dataset.gone) grey(img, sizes[0], height);
        else {
          img.style.width = `${sizes[0]}px`;
          img.style.height = `${height}px`;
        }
      }
    }
  }
  const height = wrap.scrollHeight;
  if (height > ROOM) over = true;
  const top = Math.max(TOP_MOST, Math.min(TOP_LEAST, Math.round((SLIDE_H - height) / 2 - 20)));
  wrap.style.paddingTop = `${top}px`;
  return over;
}

/** A slide, made and laid out inside `host` (which is in the page): { node, over }. Fonts and pictures are waited for. */
async function made(host, slide, look, src) {
  await ready();
  const node = build(slide, look, src);
  host.replaceChildren(node);
  await pictures(node);
  await document.fonts.ready;
  return { node, over: layout(node, slide) };
}

let turns = 0;
/**
 * Show a slide live in `host`, scaled to its width: what the editor's preview and strip show while you type.
 * Resolves with { over } (its words do not fit), or null when a newer slide was shown in the same host meanwhile.
 */
export async function show(host, slide, { look = {}, src }) {
  const turn = String(++turns);
  host.dataset.turn = turn;
  host.classList.add("slide-host");
  const fit = () => host.style.setProperty("--slide-k", String((host.clientWidth || SLIDE_W) / SLIDE_W));
  fit();
  // Laid out inside the page (a slide out of it has no sizes), out of sight, while the slide shown before stays.
  const inner = document.createElement("div");
  inner.className = "slide-scale";
  inner.style.visibility = "hidden";
  host.append(inner);
  const result = await made(inner, slide, look, src);
  if (host.dataset.turn !== turn) {
    inner.remove();
    return null;
  }
  inner.style.visibility = "";
  host.replaceChildren(inner);
  if (!host.slideWatch) {
    host.slideWatch = new ResizeObserver(fit);
    host.slideWatch.observe(host);
  }
  return { over: result.over };
}

const asData = (blob) =>
  new Promise((done, fail) => {
    const reader = new FileReader();
    reader.onload = () => done(reader.result);
    reader.onerror = () => fail(reader.error);
    reader.readAsDataURL(blob);
  });

let fontRules = null;
/** The fonts as rules with the files inside them: an SVG drawn as a picture reads nothing from outside. */
function fontsInside() {
  fontRules ||= Promise.all(
    FONTS.map(async (font) => {
      const data = await asData(await (await fetch(font.url)).blob());
      return `@font-face{font-family:'${font.family}';font-style:${font.style};font-weight:${font.weight};${font.stretch ? `font-stretch:${font.stretch};` : ""}src:url(${data}) format('woff2')}`;
    }),
  ).then((rules) => rules.join(""));
  return fontRules;
}

/** A picture as data, at the size it is shown (sharp at 1080 x 1350), on white. */
async function pictureInside(img) {
  const box = img.getBoundingClientRect();
  const width = Math.max(1, img.naturalWidth);
  const height = Math.max(1, img.naturalHeight);
  // As large as it is shown, both ways (a picture that is cut to its box covers it): never larger than it is.
  const scale = Math.min(1, Math.max(box.width / width, box.height / height) || 1);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const pen = canvas.getContext("2d");
  pen.fillStyle = "#fff";
  pen.fillRect(0, 0, canvas.width, canvas.height);
  pen.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.92);
}

let host = null;
/** A place in the page, out of sight, where a slide is laid out at its full size before it is drawn. */
function offstage() {
  if (!host?.isConnected) {
    host = document.createElement("div");
    host.setAttribute("aria-hidden", "true");
    host.style.cssText = `position:fixed;left:-${SLIDE_W * 3}px;top:0;width:${SLIDE_W}px;height:${SLIDE_H}px;overflow:hidden;pointer-events:none`;
    document.body.append(host);
  }
  return host;
}

let drawing = Promise.resolve();
/**
 * Draw a slide: a JPEG of 1080 x 1350, as { blob, over }, or null when it cannot be drawn (an outro without a
 * picture). One slide is drawn at a time.
 */
export function draw(slide, { look = {}, src }) {
  const run = drawing.then(async () => {
    if (!drawable(slide, look)) return null;
    const place = offstage();
    const { node, over } = await made(place, slide, look, src);
    const copy = node.cloneNode(true);
    const shown = [...node.querySelectorAll("img")];
    const copies = [...copy.querySelectorAll("img")];
    for (const [at, img] of shown.entries()) copies[at].setAttribute("src", await pictureInside(img));
    const page = new XMLSerializer().serializeToString(copy);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${SLIDE_W}" height="${SLIDE_H}"><foreignObject x="0" y="0" width="${SLIDE_W}" height="${SLIDE_H}"><div xmlns="http://www.w3.org/1999/xhtml"><style>${await fontsInside()}${CSS}</style>${page}</div></foreignObject></svg>`;
    const image = new Image();
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = SLIDE_W;
    canvas.height = SLIDE_H;
    const pen = canvas.getContext("2d");
    pen.fillStyle = "#fff";
    pen.fillRect(0, 0, SLIDE_W, SLIDE_H);
    // Drawn twice: the first time the fonts inside the SVG may still be on their way.
    pen.drawImage(image, 0, 0);
    await new Promise((done) => setTimeout(done, 30));
    pen.fillRect(0, 0, SLIDE_W, SLIDE_H);
    pen.drawImage(image, 0, 0);
    place.replaceChildren();
    const blob = await new Promise((done) => canvas.toBlob(done, "image/jpeg", 0.92));
    return blob ? { blob, over } : null;
  });
  drawing = run.catch(() => {});
  return run;
}
