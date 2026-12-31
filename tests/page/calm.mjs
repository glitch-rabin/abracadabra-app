// Shared harness for phase-1 guards and page tests: stand-ins shaped like spec §19 (generic names),
// WebKit look helper with a large output buffer and flow-aware wait, and in-page readers.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { asOwner, startServer, fakeAgent, fakeModelServer, png, root } from "../../server/tests/helpers.mjs";
import { tool } from "./window.mjs";

const SILENT = `document.addEventListener("loadstart", (event) => { event.target.volume = 0; }, true); { const play = HTMLMediaElement.prototype.play; HTMLMediaElement.prototype.play = function () { this.volume = 0; return play.call(this); }; } void 0;`;
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

export const FABLE_FILES = [
  "server/feeds-scrapecreators.mjs",
  "server/feeds-x-user.mjs",
  "server/feeds-x.mjs",
  "server/feeds.mjs",
  "server/socials-writers.mjs",
  "server/socials-zernio.mjs",
  "server/socials.mjs",
  "server/tests/door-socials.test.mjs",
  "server/tests/fake-scrapecreators.mjs",
  "server/tests/fake-x.mjs",
  "server/tests/fake-zernio.mjs",
  "server/tests/feeds-mine.test.mjs",
  "server/tests/feeds-scrapecreators.test.mjs",
  "server/tests/feeds-x-user.test.mjs",
  "server/tests/feeds-x.test.mjs",
  "server/tests/feeds.test.mjs",
  "server/tests/socials-plan.test.mjs",
  "server/tests/socials-writers.test.mjs",
  "server/tests/socials-zernio.test.mjs",
  "server/tests/socials.test.mjs",
  "tests/page/socials-deck.test.mjs",
  "tests/page/socials-feeds.test.mjs",
  "tests/page/socials-good-feeds.test.mjs",
  "tests/page/socials-writers.test.mjs",
  "tests/page/socials.test.mjs",
  "web/feeds-rules.js",
  "web/socials-feeds.js",
  "web/socials-rules.js",
  "web/socials-writers.js",
  "web/socials.js",
];

export const DECK_PROPS =
  "color backgroundColor backgroundImage borderTopWidth borderRightWidth borderBottomWidth borderLeftWidth borderTopStyle borderRightStyle borderBottomStyle borderLeftStyle borderTopColor borderRightColor borderBottomColor borderLeftColor borderTopLeftRadius borderTopRightRadius borderBottomRightRadius borderBottomLeftRadius boxShadow outlineStyle outlineWidth outlineColor fontFamily fontSize fontWeight fontStyle letterSpacing lineHeight textTransform paddingTop paddingRight paddingBottom paddingLeft marginTop marginRight marginBottom marginLeft rowGap columnGap opacity filter backdropFilter webkitBackdropFilter display visibility".split(" ");

export const NOT_WORDS = [
  "Several, side by side", "To ▾", "dots", "parallel dots", "pool", "Swarm combos", "crews",
  "coordinator", "constraint", "Pin", "Add an answer", "Also ask", "Hand to",
  "Save first to Socials draft", "Send to Socials draft", "Turn into Tool", "Mount folder",
  "Obsidian vault", "Phone Bridge", "Details", "Look & Glass", "Wallpaper",
  "Higgsfield Cloud Library", "✦ All projects", "Changes", "hands",
  "Don't ask in this project", "Keys",
];

export function baseline(name) {
  return JSON.parse(fs.readFileSync(path.join(root, "tests/page/baselines", `${name}.json`), "utf8"));
}

export const steps = (...lines) =>
  `(async () => { const wait = (ms) => new Promise((done) => setTimeout(done, ms)); ${lines.map((line) => `${line}; await wait(400);`).join(" ")} })(); "started"`;

export const openSocials = `document.querySelectorAll('#side-tabs [role="tab"]')[3].click()`;

export const CLICK = (q) => `document.querySelector(${JSON.stringify(q)}).click()`;
export const FOCUS = (q) => `document.querySelector(${JSON.stringify(q)}).focus()`;
export const TYPE = (text, q = "#input") =>
  `(() => { const el = document.querySelector(${JSON.stringify(q)}); el.focus(); el.value = ${JSON.stringify(text)}; el.dispatchEvent(new Event("input", { bubbles: true })); })()`;
export const ENTER = (init = {}, q = "#input") =>
  `document.querySelector(${JSON.stringify(q)}).dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true, cancelable: true, ...${JSON.stringify(init)} }))`;
export const KEY = (init = {}) =>
  `document.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...${JSON.stringify(init)} }))`;

const SAMPLE_PNG_BYTES = [...png(4, 3)];
export const ATTACH = `(() => {
  const dt = new DataTransfer();
  dt.items.add(new File([new Uint8Array(${JSON.stringify(SAMPLE_PNG_BYTES)})], "sample.png", { type: "image/png" }));
  dt.items.add(new File(["Some notes.\\n"], "notes.txt", { type: "text/plain" }));
  window.dispatchEvent(new DragEvent("dragenter", { dataTransfer: dt, bubbles: true, cancelable: true }));
  window.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
})()`;

export const MODE = `(document.querySelector('.crew-mode[aria-checked="true"]')?.textContent.trim() || "")`;
export const CHIP = `[...document.querySelectorAll("#crew-chip .crew-txt")].map((n) => n.textContent).join(" ").replace(/\\s+/g, " ").trim()`;

export const CALM = `
const shown = (node) => { if (!node.getClientRects().length) return false; const s = getComputedStyle(node); return s.display !== "none" && s.visibility !== "hidden" && Number(s.opacity) > 0.05; };
const controls = (root) => [...root.querySelectorAll('button, a, [role="button"], [role="radiogroup"]')].filter((node) =>
  shown(node) &&
  !(node.getAttribute("role") !== "radiogroup" && node.parentElement?.closest('[role="radiogroup"]')) &&
  !node.closest(".prose") &&
  !(node.getAttribute("role") === "option" && node.closest('[role="listbox"]'))).length;
const snapshot = (root, props, withRoot = false) => { const styles = []; const at = new Map(); const els = {}; for (const node of [...(withRoot ? [root] : []), ...root.querySelectorAll("*")]) { const path = []; for (let n = node; n && n !== root; n = n.parentElement) path.unshift(\`\${n.tagName.toLowerCase()}\${n.id ? "#" + n.id : ""}:\${[...n.parentElement.children].filter((c) => c.tagName === n.tagName).indexOf(n)}\`); const s = getComputedStyle(node); const row = props.map((p) => s[p] ?? "").join("|"); if (!at.has(row)) { at.set(row, styles.length); styles.push(row); } els[path.join(">") || "(itself)"] = at.get(row); } return { styles, els }; };
const elTag = (node) => node.tagName.toLowerCase() + (node.id ? "#" + node.id : node.classList.length ? "." + node.classList[0] : "");
const elFull = (node) => node.tagName.toLowerCase() + (node.id ? "#" + node.id : "") + (node.classList.length ? "." + [...node.classList].slice(0, 2).join(".") : "");
const tonesIn = (raw) => {
  const str = String(raw || "");
  const out = [];
  for (const m of str.matchAll(/rgba?\\(\\s*([0-9.]+)[\\s,]+([0-9.]+)[\\s,]+([0-9.]+)(?:[\\s,/]+([0-9.]+%?))?\\s*\\)/gi)) {
    let a = m[4] === undefined ? 1 : m[4].endsWith("%") ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
    if (a > 0) out.push({ r: parseFloat(m[1]), g: parseFloat(m[2]), b: parseFloat(m[3]), a });
  }
  for (const m of str.matchAll(/color\\(\\s*srgb\\s+([0-9.]+)\\s+([0-9.]+)\\s+([0-9.]+)(?:\\s*\\/\\s*([0-9.]+%?))?\\s*\\)/gi)) {
    let a = m[4] === undefined ? 1 : m[4].endsWith("%") ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
    if (a > 0) out.push({ r: parseFloat(m[1]) * 255, g: parseFloat(m[2]) * 255, b: parseFloat(m[3]) * 255, a });
  }
  return out;
};
const youTone = () => {
  const probe = document.createElement("span");
  probe.style.cssText = "color:var(--you);display:none";
  document.body.appendChild(probe);
  const tone = tonesIn(getComputedStyle(probe).color)[0] || { r: 255, g: 220, b: 88, a: 1 };
  probe.remove();
  return { r: tone.r, g: tone.g, b: tone.b };
};
const isYou = (t, you) => t.a > 0 && Math.abs(t.r - you.r) <= 2 && Math.abs(t.g - you.g) <= 2 && Math.abs(t.b - you.b) <= 2;
const isBlue = (t) => {
  if (t.a <= 0) return false;
  const r = t.r / 255, g = t.g / 255, b = t.b / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  const l = ((max + min) / 2) * 100;
  if (d === 0) return false;
  const s = (d / (1 - Math.abs(2 * (max + min) / 2 - 1))) * 100;
  let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h = Math.round(h * 60);
  if (h < 0) h += 360;
  return h >= 190 && h <= 260 && s >= 30 && l >= 20 && l <= 80;
};
const nodeTones = (node) => {
  const s = getComputedStyle(node);
  const parts = [s.backgroundColor, s.backgroundImage, s.color, s.fill, s.boxShadow];
  for (const side of ["Top", "Right", "Bottom", "Left"]) {
    if (s["border" + side + "Style"] !== "none" && parseFloat(s["border" + side + "Width"]) > 0) parts.push(s["border" + side + "Color"]);
  }
  if (s.outlineStyle !== "none" && parseFloat(s.outlineWidth) > 0) parts.push(s.outlineColor);
  return parts.flatMap(tonesIn);
};
const hairlines = (root) => {
  const out = [];
  for (const node of [root, ...root.querySelectorAll("*")]) {
    const b = node.getBoundingClientRect();
    if (b.width * b.height < 600 || !shown(node)) continue;
    const s = getComputedStyle(node);
    const sides = ["Top", "Right", "Bottom", "Left"].filter((side) => {
      const w = parseFloat(s["border" + side + "Width"]);
      return s["border" + side + "Style"] !== "none" && w > 0 && w <= 1 && tonesIn(s["border" + side + "Color"]).length > 0;
    });
    const ring = /0px 0px 0px (0\\.5|1)px/.test(s.boxShadow);
    if (sides.length === 4 || ring) out.push(\`\${elFull(node)} \${Math.round(b.width)}x\${Math.round(b.height)}\${ring ? " (ring)" : " (border)"}\`);
  }
  return out;
};
const yellow = (root) => {
  const you = youTone();
  const out = [];
  for (const node of [root, ...root.querySelectorAll("*")]) {
    if (["IMG", "VIDEO", "CANVAS"].includes(node.tagName) || !shown(node)) continue;
    if (nodeTones(node).some((t) => isYou(t, you))) out.push(elTag(node));
  }
  return out;
};
const yellowPseudo = (node) => {
  if (!node) return ["missing node"];
  const you = youTone();
  const out = [];
  for (const pseudo of ["::before", "::after"]) {
    const s = getComputedStyle(node, pseudo);
    if (s.display === "none" || s.content === "none") continue;
    if (tonesIn(s.backgroundImage).some((t) => isYou(t, you))) out.push(elTag(node) + pseudo);
  }
  return out;
};
const blue = (root) => {
  const out = [];
  for (const node of [root, ...root.querySelectorAll("*")]) {
    if (["IMG", "VIDEO", "CANVAS"].includes(node.tagName) || !shown(node)) continue;
    if (nodeTones(node).some(isBlue)) out.push(elTag(node));
  }
  return out;
};
const cssRules = () => {
  const out = [];
  const walk = (list, media, href) => {
    for (const r of list || []) {
      if (r.type === CSSRule.STYLE_RULE) out.push({ selector: r.selectorText, text: r.style.cssText, media, href });
      else if (r.cssRules) walk(r.cssRules, r.conditionText || r.media?.mediaText || media, href);
    }
  };
  for (const sheet of document.styleSheets) {
    try { walk(sheet.cssRules, "", sheet.href || ""); } catch {}
  }
  return out;
};
const yellowRules = () => {
  const out = [];
  for (const r of cssRules()) {
    if (r.href.includes("/ui/deck-pin.css") || !r.text.includes("--you")) continue;
    const sels = r.selector.split(",").map((s) => s.trim());
    if (!sels.some((s) => /:focus(-visible|-within)?(?![-\\w])|\\[aria-selected="?true"?\\]|\\.switch\\b/.test(s))) continue;
    if (sels.every((s) => /#socials|\\[data-from="socials"\\]|\\.(post|feed|deck|setup|socials)-/.test(s))) continue;
    out.push(r.selector);
  }
  return out;
};
const NOT_WORDS = ${JSON.stringify(NOT_WORDS)};
const NOT_WORD_RES = NOT_WORDS.map((w) => [w, new RegExp("(?<!\\\\p{L})" + w.replace(/[.*+?^$()|[\\]\\\\]/g, "\\\\$&") + "(?!\\\\p{L})", "u")]);
const words = (root) => {
  const out = [];
  for (const node of [root, ...root.querySelectorAll("*")]) {
    if (!shown(node)) continue;
    const s = getComputedStyle(node);
    const own = [...node.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join("").trim();
    if (s.textTransform === "uppercase" && (own || node.textContent.trim())) out.push("uppercase: " + (own || node.textContent.trim()));
    if (own.length > 90) out.push("long: " + own.slice(0, 40));
    const texts = [own, node.getAttribute("title") || "", node.getAttribute("aria-label") || "", node.getAttribute("placeholder") || ""].filter(Boolean);
    for (const t of texts) {
      if (t.includes("&")) out.push("&: " + t);
      if (/\\p{Extended_Pictographic}/u.test(t)) out.push("emoji: " + t);
      for (const [w, re] of NOT_WORD_RES) if (re.test(t)) out.push("word " + w + ": " + t);
    }
  }
  return out;
};
const lightTwinsMissing = () => {
  const rules = cssRules().filter((r) => !r.href.includes("/ui/deck-pin.css"));
  const normSel = (s) => s.replace(/\\s+/g, " ").trim();
  const normCss = (c) => c.replace(/\\s+/g, " ").trim();
  const isBareLight = (sel) => sel.split(",").some((part) => {
    const cleaned = part.replace(/:not\\([^)]*\\)/g, "");
    return cleaned.includes('[data-theme="light"]');
  });
  const toTwin = (sel) => normSel(sel.replace(/\\[data-theme="light"\\]/g, ':not([data-theme="dark"])'));
  const mediaLight = rules.filter((r) => /prefers-color-scheme:\\s*light/.test(r.media));
  const missing = [];
  for (const r of rules) {
    if (r.media || !isBareLight(r.selector)) continue;
    const wantSel = toTwin(r.selector);
    const wantCss = normCss(r.text);
    const hasTwin = mediaLight.some((m) => normSel(m.selector) === wantSel && normCss(m.text) === wantCss);
    if (!hasTwin) missing.push(r.selector);
  }
  return missing;
};
`;

export async function calmServer({ realMac = false } = {}) {
  const modelServer = await fakeModelServer(["qwen3.6:latest"]);
  let s;
  try {
    s = await startServer({
      env: realMac ? { ABRACADABRA_APPS_DIRS: "", ABRACADABRA_BIN_DIRS: "" } : {},
      agents: (dir) => [
        fakeAgent("codex", path.join(dir, "codex.jsonl"), { models: "option", color: "#19B35B" }),
        fakeAgent("claude", path.join(dir, "claude.jsonl"), {
          models: "option",
          color: "#FF5A1F",
          says: "One promise, three plans, one button: start free and keep every answer.",
        }),
        fakeAgent("grok", path.join(dir, "grok.jsonl"), { color: "#000000" }),
        { id: "hermes", name: "Hermes", kind: "acp", command: "/nowhere/hermes", args: [], color: "#A16207" },
        {
          id: "local",
          name: "Local",
          kind: "openai",
          baseUrl: modelServer.baseUrl,
          model: "qwen3.6:latest",
          color: "#FF4FA3",
          ...(realMac ? { program: "ollama" } : {}),
        },
        fakeAgent("antigravity", path.join(dir, "antigravity.jsonl"), { models: "option", color: "#4D7C0F" }),
      ],
    });
    if (realMac) await sleep(2500);
    const runnable = ["codex", "claude", "grok", "local", "antigravity"];
    for (let tries = 0; tries < 200; tries++) {
      const agents = (await s.get("/api/state")).body.agents;
      if (runnable.every((id) => agents.find((a) => a.id === id)?.status === "ready")) break;
      await sleep(50);
    }

    const general = (await s.get("/api/state")).body.projects[0].id;

    const one = (await s.post("/api/rooms", { project: general, one: true, to: ["claude"] })).body.id;
    await s.post(`/api/rooms/${one}/messages`, { text: "Write the one-line promise for the pricing page.", to: ["claude"] });
    await s.answerFrom(one, "claude");

    const compare = (await s.post("/api/rooms", { project: general, one: false, to: ["codex", "claude", "grok"] })).body.id;
    await s.post(`/api/rooms/${compare}/messages`, { text: "Three names for the coffee app, please.", to: ["codex", "claude", "grok"] });
    await Promise.all(["codex", "claude", "grok"].map((id) => s.answerFrom(compare, id)));

    const swarm = (await s.post("/api/rooms", {
      project: general,
      one: true,
      lead: "claude",
      to: ["claude"],
      workerConfig: { codex: { count: 2 }, grok: { count: 1 }, local: { count: 1 }, antigravity: { count: 0 } },
    })).body.id;
    await s.post(`/api/rooms/${swarm}`, { name: "Plan the crew" });

    const more = [];
    for (const title of [
      "Plan the launch week",
      "Review the pricing page copy",
      "Fix the header on phones",
      "Tidy the sign-up form",
      "Add a memory panel",
    ]) {
      const id = (await s.post("/api/rooms", { project: general, one: true, to: ["codex"] })).body.id;
      await s.post(`/api/rooms/${id}/messages`, { text: title, to: ["codex"] });
      await s.answerFrom(id, "codex");
      more.push(id);
    }

    for (const text of [
      "Renew the domain",
      "Call the printer about the flyers",
      "Book the venue for Friday",
      "Order the banners",
    ]) {
      const id = (await s.post("/api/todos", { project: general, text })).body.id;
      await s.post(`/api/rooms/${id}`, { done: true });
    }

    const siteV3 = (await s.post("/api/projects", { name: "site-v3" })).body.id;
    const empty = (await s.post("/api/rooms", { project: siteV3 })).body.id;

    const eight = [one, compare, swarm, ...more];
    assert.equal(new Set(eight).size, 8, "eight General chats must have eight different ids");
    const swarmRoom = (await s.get("/api/state")).body.rooms.find((r) => r.id === swarm);
    assert.equal(swarmRoom?.lead, "claude", "rooms.swarm must keep lead: claude");
    assert.equal((await s.get(`/api/rooms/${swarm}/messages`)).body.length, 0, "rooms.swarm must remain empty");

    return {
      s,
      rooms: { one, compare, swarm, empty },
      stop: async () => {
        await s.stop();
        modelServer.stop();
      },
    };
  } catch (err) {
    if (s) await s.stop().catch(() => {});
    modelServer.stop();
    throw err;
  }
}

export function look(s, room, read, { flow = "", size = "1440x900", wait = 2000, theme = "", sky = "", still = true } = {}) {
  const shot = path.join(s.dir, `calm-${Math.random().toString(36).slice(2, 8)}.png`);
  const address = `${s.base}/${room ? `#${room}` : ""}`;
  let flowMs = 0;
  for (const m of String(flow).matchAll(/\bawait\s+wait\(\s*(\d+)\s*\)/g)) flowMs += Number(m[1]);
  const open = Math.max(wait, flowMs + 800);

  const setup = [];
  if (still === true) {
    setup.push(`{ const st = document.createElement("style"); st.textContent = "*, *::before, *::after { transition: none !important; animation: none !important; }"; document.head.appendChild(st); }`);
  } else if (still === "transitions") {
    setup.push(`{ const st = document.createElement("style"); st.textContent = "*, *::before, *::after { transition: none !important; }"; document.head.appendChild(st); }`);
  }
  if (theme) setup.push(`document.documentElement.dataset.theme = ${JSON.stringify(theme)};`);
  if (sky) setup.push(`document.documentElement.dataset.wallpaper = ${JSON.stringify(sky)};`);
  const first = `${SILENT} ${setup.join(" ")} ${flow}`;

  return new Promise((resolve, reject) => {
    execFile(
      tool,
      ["look", asOwner(address), shot, size, first, String(open), `JSON.stringify(${read})`],
      { timeout: 90_000, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, PRESS: "", INK_IN: "", LOOK_OUTSIDE: "" } },
      (err, stdout) => {
        if (err) return reject(new Error(`the page could not be opened: ${err.message}\n${stdout}`));
        try {
          assert.equal(
            /^the window reaches: (.*)$/m.exec(stdout)?.[1],
            "this Mac only",
            "the window of a check only reaches this Mac. Build the Mac test tool again: npm run test:mac",
          );
          assert.equal(/^page errors: (.*)$/m.exec(stdout)?.[1], "[]", "the page ran without errors");
          resolve(JSON.parse(/^after the wait: (.*)$/m.exec(stdout)?.[1]));
        } catch (problem) {
          reject(new Error(`${problem.message}\n${stdout}`));
        }
      },
    );
  });
}

export async function deckLooks(s, size = "1180x800") {
  const rooms = (await s.get("/api/state")).body.rooms;
  const compare = rooms.find((r) => !r.one && !r.archived && r.to?.length >= 2)?.id || s.room;
  const propsJson = JSON.stringify(DECK_PROPS);
  const flow = `(async () => {
    const wait = (ms) => new Promise((done) => setTimeout(done, ms));
    ${CALM}
    const props = ${propsJson};
    window.__deck = {};
    ${openSocials};
    await wait(1500);
    // The board of the network in front: Ideas, To post, Posted.
    window.__deck.socials = snapshot(document.querySelector("#socials"), props, false);
    // The menu of + in Ideas: a new feed from that network.
    document.querySelector("#feeds-add").click();
    await wait(400);
    window.__deck.menu = snapshot(document.querySelector("#menu"), props, true);
    document.querySelector("#menu").hidePopover?.();
    // The editor, open for a new post, with the cursor in its words ("focused": the name the look had when the
    // post was written in a box under the deck).
    document.querySelector("#post-new").click();
    await wait(400);
    window.__deck.focused = snapshot(document.querySelector("#socials"), props, false);
  })(); "started"`;

  const out = {};
  for (const [name, opts] of [
    ["light", { theme: "light" }],
    ["dark", { theme: "dark" }],
    ["light-dawn", { theme: "light", sky: "dawn" }],
    ["dark-dawn", { theme: "dark", sky: "dawn" }],
  ]) {
    out[name] = await look(s, compare, "window.__deck", { flow, size, wait: 3400, ...opts });
  }
  return out;
}

export function compareLooks(want, got) {
  const diffs = [];
  const decode = (row) => (Array.isArray(row) ? row : String(row).split("|"));
  for (const part of ["socials", "focused", "menu"]) {
    const w = want[part];
    const g = got[part];
    if (!w || !g) {
      if (w !== g) diffs.push(`${part}: ${w ? "missing" : "new"}`);
      continue;
    }
    for (const [elPath, wIdx] of Object.entries(w.els)) {
      if (!(elPath in g.els)) {
        diffs.push(`${part} ${elPath}: missing`);
        continue;
      }
      const wRow = decode(w.styles[wIdx]);
      const gRow = decode(g.styles[g.els[elPath]]);
      for (let i = 0; i < DECK_PROPS.length; i++) {
        if (wRow[i] === null) continue;
        if (wRow[i] !== gRow[i]) diffs.push(`${part} ${elPath} ${DECK_PROPS[i]}: ${wRow[i]} → ${gRow[i]}`);
      }
    }
    for (const elPath of Object.keys(g.els)) {
      if (!(elPath in w.els)) diffs.push(`${part} ${elPath}: new`);
    }
  }
  return diffs;
}

export async function countAll(s, room) {
  const read = `(() => {
    ${CALM}
    const takes = document.querySelectorAll(".take");
    return {
      list: controls(document.querySelector("#side")),
      top: controls(document.querySelector("#stage > .top")),
      box: controls(document.querySelector("#desk")),
      answer: takes.length ? controls(takes[takes.length - 1]) : 0,
      chat: controls(document.body),
      speech: "SpeechRecognition" in window || "webkitSpeechRecognition" in window,
    };
  })()`;
  const flow = steps("document.activeElement?.blur?.()", "await wait(1500)");
  return look(s, room, read, { size: "1440x900", flow, wait: 2500 });
}

const OLD_STRIP = new Set(["mode", "oneAgent", "compare", "swarmLead", "swarmCombo", "picks"]);

function stripOld(value, force = false) {
  if (Array.isArray(value)) return value.map((item) => stripOld(item, false));
  if (!value || typeof value !== "object") return value;
  const isRoom = force || (typeof value.id === "string" && Array.isArray(value.to));
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (isRoom && OLD_STRIP.has(k)) continue;
    out[k] = stripOld(v, false);
  }
  return out;
}

/** A private proxy in front of a stand-in server that plays a server which knows no modes: strips mode, oneAgent,
 * compare, swarmLead, swarmCombo and picks from POST /api/rooms* bodies, from rooms in JSON answers, and from SSE lines. */
export async function oldShape(s) {
  const target = new URL(s.base);
  const sockets = new Set();
  const server = http.createServer((req, res) => {
    const reqChunks = [];
    req.on("data", (chunk) => reqChunks.push(chunk));
    req.on("end", () => {
      let bodyBuf = Buffer.concat(reqChunks);
      const headers = { ...req.headers, cookie: s.pass, "x-abracadabra-page": s.pagePass }; // the window signs in at the real server only
      const isRoomPost = req.method === "POST" && /^\/api\/rooms(\/[^/?]+)?(\?|$)/.test(req.url || "");
      if (isRoomPost && bodyBuf.length && /application\/json/i.test(headers["content-type"] || "")) {
        try {
          bodyBuf = Buffer.from(JSON.stringify(stripOld(JSON.parse(bodyBuf.toString("utf8")), true)), "utf8");
          headers["content-length"] = String(bodyBuf.length);
        } catch {
          // leave malformed JSON untouched
        }
      }
      const upstream = http.request(
        { hostname: target.hostname, port: target.port, method: req.method, path: req.url, headers },
        (upRes) => {
          const ct = String(upRes.headers["content-type"] || "");
          if ((req.url || "").startsWith("/api/events") || /text\/event-stream/i.test(ct)) {
            res.writeHead(upRes.statusCode || 200, upRes.headers);
            let pending = "";
            upRes.setEncoding("utf8"); // a character split across two chunks stays whole
            upRes.on("data", (chunk) => {
              pending += chunk;
              const lines = pending.split("\n");
              pending = lines.pop() ?? "";
              for (const line of lines) {
                if (line.startsWith("data: ")) {
                  try {
                    res.write(`data: ${JSON.stringify(stripOld(JSON.parse(line.slice(6)), false))}\n`);
                    continue;
                  } catch {
                    // fall through raw
                  }
                }
                res.write(`${line}\n`);
              }
            });
            upRes.on("end", () => {
              if (pending) res.write(pending);
              res.end();
            });
            return;
          }
          if (/application\/json/i.test(ct)) {
            const chunks = [];
            upRes.on("data", (chunk) => chunks.push(chunk));
            upRes.on("end", () => {
              let out = Buffer.concat(chunks);
              try {
                out = Buffer.from(JSON.stringify(stripOld(JSON.parse(out.toString("utf8")), false)), "utf8");
              } catch {
                // leave non-JSON untouched
              }
              const resHeaders = { ...upRes.headers, "content-length": String(out.length) };
              delete resHeaders["transfer-encoding"];
              res.writeHead(upRes.statusCode || 200, resHeaders);
              res.end(out);
            });
            return;
          }
          res.writeHead(upRes.statusCode || 200, upRes.headers);
          upRes.pipe(res);
        },
      );
      upstream.on("error", () => {
        if (!res.headersSent) res.writeHead(502);
        res.end();
      });
      res.on("close", () => {
        if (!res.writableEnded) upstream.destroy();
      });
      if (bodyBuf.length) upstream.write(bodyBuf);
      upstream.end();
    });
  });
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return {
    base: `http://127.0.0.1:${port}`,
    stop: async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
