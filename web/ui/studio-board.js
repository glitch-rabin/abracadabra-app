import { mediaURL } from "./come-back.js";
// Local, deterministic artwork. Derived from sandbox-seed.mjs, with independent
// composition for each crop. The review note belongs to the version, never the ad.
const names = { A: "Editorial", B: "Transit Route", C: "Sketch Ticket" };
const shortNames = { A: "Editorial", B: "Route", C: "Ticket" };
const formats = { "4:5": 1350, "1:1": 1080, "9:16": 1920 };
const originals = { A: "The city between stops.", B: "Next stop: a sketch.", C: "Good for one sketch." };
const otherCopy = { A: "An idea in motion.", B: "Where to next?", C: "Your next move." };
const serif = "Georgia, serif", sans = "system-ui, sans-serif", mono = "ui-monospace, monospace";
function xml(text) {
  return String(text).replace(/[\u0000-\u001f\ud800-\udfff\ufffe\uffff]/gu, " ").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// Keep words intact where possible. Bound the length of long URLs or unbroken strings.
function wrap(text) {
  const limit = Math.max(14, Math.ceil(Array.from(text).length / 3));
  const lines = [];
  let line = "";
  for (const word of text.split(/\s+/u)) {
    const chars = Array.from(word);
    if (line && (Array.from(line).length + 1 + chars.length > limit)) {
      lines.push(line);
      line = "";
    }
    while (chars.length > limit) lines.push(chars.splice(0, limit).join(""));
    line = line ? line + " " + word : word;
  }
  if (line) lines.push(line);
  return lines;
}

export function posterSVG(direction, revision, shape = "4:5", projectName = null) {
  const h = Object.hasOwn(formats, shape) ? formats[shape] : 1350;
  const route = direction === "B", ticket = direction === "C";
  const sample = projectName == null;
  const brand = sample ? "Margin Press" : Array.from(String(projectName)).slice(0, 25).join("");
  const cta = sample ? "Pocket the idea." : "Learn more";
  const title = String(revision?.headline || (sample ? originals : otherCopy)[direction] || "Your headline").trim();
  const label = sample ? (route ? "COMMUTE LINE · B" : "THE POCKET NOTEBOOK") : "STUDIO EDITION";
  const ink = route ? "#FFFFFF" : "#18181B";
  const family = route || ticket ? sans : serif;
  const x = ticket ? 136 : 112;
  const lines = sample && title === originals.A ? ["The city", "between stops."] :
    sample && title === originals.B ? ["Next stop:", "a sketch."] : wrap(ticket ? title.toUpperCase() : title);
  const headingBlock = ticket ? h - 705 : h === 1920 ? 405 : 230;
  const fontSize = Math.min(ticket ? 168 : 106, Math.floor(headingBlock / (lines.length * 1.08)));
  function lettering(text, y, size, width, attrs = "", left = x) {
    const units = Array.from(text).reduce((n, c) => n + (/[ .i,lt!:]/.test(c) ? .31 : /[A-ZMWmw]/.test(c) ? .79 : c.charCodeAt(0) > 255 ? 1 : .59), 0);
    const fit = units * size > width ? `textLength="${width}" lengthAdjust="spacingAndGlyphs"` : "";
    return `<text x="${left}" y="${y}" font-size="${size}" ${fit} ${attrs}>${xml(text)}</text>`;
  }
  const heading = lines.map((line, i) => lettering(line, (ticket ? 228 : 186) + fontSize * (1 + i * 1.08), fontSize, 1060 - 2 * x,
    ticket ? 'font-weight="900"' : route ? 'font-weight="800"' : i === 1 ? 'font-style="italic"' : "")).join("");
  const stamp = lettering(brand, ticket ? 162 : 138, 34, 464, 'font-weight="700"') +
    `<text x="${1080 - x}" y="${ticket ? 162 : 138}" text-anchor="end" font-family="${mono}" font-size="24" opacity=".77">${label}</text>`;
  const begin = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="${h}" viewBox="0 0 1080 ${h}" font-family="${family}" fill="${ink}"><rect width="1080" height="${h}" fill="${ticket ? "#111111" : route ? "#1F4BF2" : "#F4EFE6"}"/>`;
  if (ticket) {
    const cut = h - 418;
    const bar = [8,14,6,18,8,12,20,8,14].map((w,i) =>
      `<rect x="${[730,746,770,786,814,832,854,884,902][i]}" y="${cut + 78}" width="${w}" height="120"/>`).join("");
    const printed = title === (sample ? originals.C : otherCopy.C) ? `<g transform="translate(0 212) scale(1 ${(cut - 260)/620})" font-family="Impact, system-ui, sans-serif" font-weight="900">
      <text x="136" y="147" font-size="146" textLength="780" lengthAdjust="spacingAndGlyphs">${sample ? "GOOD FOR" : "YOUR"}</text>
      <text x="136" y="344" font-size="210" textLength="462" lengthAdjust="spacingAndGlyphs">${sample ? "ONE" : "NEXT"}</text>
      <rect x="650" y="194" width="280" height="165" fill="none" stroke="#111" stroke-width="5"/>
      <path d="M675 334 L745 254 L805 309 L850 269 L908 334 Z" fill="none" stroke="#111" stroke-width="5"/>
      <text x="136" y="554" font-size="162" textLength="780" lengthAdjust="spacingAndGlyphs">${sample ? "SKETCH." : "MOVE."}</text>
    </g>` : heading;
    return begin + `<path d="M84 84 H996 V${cut - 34} a34 34 0 0 0 0 68 V${h-84} H84 V${cut+34} a34 34 0 0 0 0 -68 Z" fill="#FAFAFA"/>
      ${stamp}<path d="M136 196 H944" stroke="#111" stroke-width="4"/>${printed}
      <path d="M136 ${cut} H944" stroke="#111" stroke-width="4" stroke-dasharray="16 14"/>
      <text x="136" y="${cut+96}" font-family="${mono}" font-size="22" fill="#52525B">${sample ? "VALID BETWEEN STOPS" : "ADMIT ONE"}</text>
      <text x="136" y="${cut+183}" font-size="52" font-weight="800">${cta}</text>${bar}</svg>`;
  }
  const frame = begin + `<rect x="64" y="64" width="952" height="${h-128}" rx="18" fill="none" stroke="${route ? "#93C5FD" : ink}" stroke-width="4"/>${stamp}${heading}`;
  const bottom = h - 337, top = h === 1920 ? 700 : 536;
  if (route) {
    const low = bottom - 33, high = top + 84, middle = Math.round((low+high)/2);
    return frame + `<path d="M120 ${low} H430 L610 ${middle} H820 V${high}" fill="none" stroke="#F97316" stroke-width="24" stroke-linecap="round" stroke-linejoin="round"/>
      <circle cx="290" cy="${low}" r="18" stroke="#F97316" stroke-width="8"/>
      <circle cx="520" cy="${(low+middle)/2}" r="18" stroke="#F97316" stroke-width="8"/>
      <circle cx="820" cy="${high}" r="46" fill="#F97316" stroke="#FFF" stroke-width="8"/>
      <rect x="112" y="${h-210}" width="856" height="92" rx="14"/>
      <text x="148" y="${h-152}" font-size="34" font-weight="700" fill="#1F4BF2">${cta}</text>
      <text x="932" y="${h-152}" text-anchor="end" font-size="34" fill="#1F4BF2">→</text></svg>`;
  }
  return frame + `<g transform="translate(0 ${top}) scale(1 ${(bottom-top)/475}) translate(0 -540)" stroke="#18181B" stroke-width="5" fill="none" stroke-linecap="round">
      <path d="M112 960 Q540 820 968 960 M112 1015 Q540 875 968 1015"/>
      <rect x="190" y="610" width="130" height="290"/><rect x="360" y="540" width="150" height="330"/>
      <rect x="550" y="590" width="140" height="285"/><rect x="730" y="650" width="130" height="260"/>
    </g><path d="M112 ${h-185} H968" stroke="#18181B" stroke-width="3"/>
    <text x="112" y="${h-128}" font-size="37">${cta}</text>
    <text x="968" y="${h-128}" text-anchor="end" font-family="${sans}" font-size="38">→</text></svg>`;
}

export async function posterPNG(href) {
  const img = new Image();
  img.src = mediaURL(href);
  await img.decode();
  const canvas = document.createElement("canvas");
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  canvas.getContext("2d").drawImage(img, 0, 0);
  const png = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
  if (!png) throw new Error("Couldn’t render this artwork. Try exporting it again.");
  return png;
}

async function exportPNG(download) {
  // Decode an immutable snapshot, even if the user starts editing during export.
  const filename = download.download.replace(/\.svg$/, ".png");
  const png = await posterPNG(download.href);
  const link = document.createElement("a");
  link.download = filename;
  link.href = URL.createObjectURL(png);
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

export function renderStudioBoard(ctx) {
  const { el, icon, work, ui, margin, project } = ctx;
  const copy = margin ? originals : otherCopy;
  const signature = JSON.stringify([work.selected, work.direction, work.brief]);
  const approved = work.approved && work.revisions.find(r => r.id === work.approved);
  const latest = d => work.revisions.filter(r => r.direction === d).at(-1);
  const byId = id => work.revisions.find(r => r.id === id);
  const label = r => r ? `v${1 + work.revisions.filter(a => a.direction === r.direction).indexOf(r)}` : "Original";
  if (ui.board?.signature !== signature) {
    const afterSave = ui.board?.saving && ui.board?.direction === work.direction;
    ui.board = { signature, direction: work.direction, compare: !!afterSave, drafts: ui.board?.drafts || {} };
    delete ui.board.drafts[work.direction];
  }
  const board = ui.board;
  if (ui.previewRevision) {
    const preview = byId(ui.previewRevision);
    delete ui.previewRevision;
    if (preview) {
      board.direction = preview.direction;
      board.drafts[preview.direction] = fromRevision(preview.direction,preview);
      board.compare = false;
      board.crop = null;
    }
  }
  const root = el("section", { class: "sb-root", "aria-label": "Creative board" });
  function draftFor(d) {
    const source = d === work.direction ? byId(work.selected) : latest(d);
    return board.drafts[d] ??= fromRevision(d, source);
  }
  function fromRevision(d, r) {
    return { direction: d, headline: r?.headline || copy[d], note: r?.note || "", shape: r?.shape || "4:5", parent: r?.id || null };
  }
  function paint() {
    const d = board.direction;
    const draft = draftFor(d);
    const base = byId(draft.parent);
    const original = fromRevision(d, base);
    const history = work.revisions.filter(r => r.direction === d);
    const changed = (v = draft, source = original) => ["headline", "note", "shape"].some(k => v[k].trim() !== source[k]);
    function changeDirection(next) {
      if (board.crop) draftFor(next).shape = board.crop;
      board.direction = next;
      board.compare = false;
      paint();
    }
    function button(title, action, symbol, active) {
      return el("button", { type: "button", class: "sb-action", onclick: action, "aria-pressed": active == null ? null : String(active) },
        symbol && icon(symbol, 15), title);
    }
    const heading = el("header", { class: "sb-head" },
      el("h2", { text: ctx.live ? "Poster templates" : margin ? "The pocket notebook" : project.name }),
      el("div", { class: "sb-tools" },
        ctx.live && button("Use brief",()=>{
          const brief=[work.brief,names[d]+" · "+draft.shape,draft.headline,draft.note].filter(Boolean).join("\n");
          if(!ctx.prepareStudio(brief))ctx.notice("Finish your current prompt in Gallery first.");
        },"edit"),
        button("Gallery", () => ctx.go("gallery"), "grid"),
        button("Assets", () => ctx.go("assets"), "folder")));
    const brief = work.brief && el("details", { class: "sb-brief" },
      el("summary", {}, icon("down", 14), el("span", {text: work.brief})));
    const stale = work.evidence?.stale && el("div", {class: "sb-stale", role: "status"},
      icon("info", 14), el("span", {text: "The data behind this brief changed."}),
      el("button", {type: "button", text: "Open Growth", onclick: () => {
        ctx.ui.growth = {...ctx.ui.growth,view:"performance",ad:work.evidence.row.adId};
        ctx.go("growth");
      }}));
    const modes = el("div", {class: "sb-segments", "aria-label": "View"},
      button("Directions", () => { board.compare = false; paint(); }, null, !board.compare),
      button("Compare", () => { board.compare = true; paint(); }, "cols", board.compare));
    const sizing = el("div", {class: "sb-segments", "aria-label": "Aspect ratio"},
      Object.keys(formats).map(shape => button(shape, () => { draft.shape = board.crop = shape; paint(); }, null, draft.shape === shape)));
    const stage = el("div", {class: "sb-stage" + (board.compare ? " sb-compare" : "")});
    const mobile = el("div", {class: "sb-mobile"}, Object.keys(names).map(k =>
      button(k + " · " + shortNames[k], () => changeDirection(k), null, k === d)));
    const download = el("a", { class: "sb-action", onclick: () => { fileMenu.open = false; } }, icon("doc", 15), "Download SVG");
    const png = button("Download PNG", async () => {
      fileMenu.open = false;
      try { await exportPNG(download); }
      catch { ctx.notice("PNG export failed. You can still download the SVG."); }
    }, "image");
    const fileMenu = el("details", {class: "sb-files",
      onfocusout: e => { if (e.relatedTarget && !fileMenu.contains(e.relatedTarget)) fileMenu.open = false; },
      onkeydown: e => { if (e.key === "Escape") { fileMenu.open = false; fileMenu.firstElementChild.focus(); } }},
      el("summary", {class: "sb-action"}, icon("share", 15), "Export"),
      el("div", {}, el("small", {text: "1080 × " + formats[draft.shape] + " px"}), png, download));
    root.onclick = e => { if (fileMenu.open && !fileMenu.contains(e.target)) fileMenu.open = false; };
    const historyPicker = el("select", {class: "sb-versions", "aria-label": "View a revision", onchange: e => {
      board.drafts[d] = fromRevision(d, byId(e.target.value));
      board.crop = null;
      paint();
    }}, el("option", {text: "Original", value: "", selected: !base}),
      history.map(r => el("option", {value: r.id, selected: r.id === base?.id, text: label(r) + (r.id === work.approved ? " · Approved" : "")})));
    const headline = el("input", {type: "text", class: "sb-title", "aria-label": "Headline", required: true,
      maxlength: 120, value: draft.headline, placeholder: "Write a headline", oninput: e => {
        draft.headline = e.target.value;
        update();
      }});
    const note = el("textarea", {class: "sb-note", rows: 2, maxlength: 2000, "aria-label": "Revision note", placeholder: "What should the team know about this version?", text: draft.note,
      oninput: e => { draft.note = e.target.value; update(); }});
    note.hidden = !draft.note;
    const annotate = button("Note", () => {
      note.hidden = !note.hidden;
      annotate.setAttribute("aria-pressed", String(!note.hidden));
      if (!note.hidden) note.focus();
    }, "chat", !note.hidden);
    const reset = button("Undo", () => { board.drafts[d] = original; board.crop = null; paint(); }, "again");
    const status = el("span", {class: "sb-status", "aria-live": "polite"});
    const next = el("button", {class: "btn btn-you sb-next", type: "submit"});
    const composer = el("form", {class: "sb-editor", onsubmit: async e => {
      e.preventDefault();
      if (next.disabled || !draft.headline.trim()) return;
      next.disabled = true;
      try {
        if (changed() || !base) {
          board.saving = true;
          await ctx.act("revise", {...draft, headline: draft.headline.trim(), note: draft.note.trim()});
        } else if (base.id !== work.selected) {
          await ctx.act("select", {id: base.id});
        } else if (base.id === work.approved || base.id === work.receipt?.revision) {
          ctx.go("socials");
        } else {
          await ctx.act("approve", {id: base.id});
        }
      } finally {
        board.saving = false;
        next.disabled = false;
      }
    }},
      el("div", {class: "sb-line"}, el("label", {class: "sb-key", text: board.compare ? d + " · " + names[d] : "Headline", onclick: () => headline.focus()}),
        history.length ? historyPicker : null, reset),
      headline, note,
      el("div", {class: "sb-line sb-actions"}, annotate, button("Skill", () => ctx.selectSkill(), "spark"), fileMenu, next),
      status);
    root.replaceChildren(heading, ...[brief, stale].filter(Boolean), el("div", {class: "sb-bar"}, modes, sizing), mobile, stage, composer);
    let previousKey, currentImage;
    function artwork(k, version, caption, selected, side) {
      const img = ctx.art(k, version, version?.shape || draft.shape);
      img.alt = version?.headline || copy[k];
      if (selected) currentImage = img;
      const inner = [
        el("span", {class: "sb-image"}, img),
        el("span", {class: "sb-caption"}, el("span", {class: "sb-dot"}, selected && icon("check", 12)),
          el("span", {class: "sb-name", text: caption}), el("span", {class: "sb-side", text: side}))];
      return board.compare ? el("div", {class: "sb-print"}, inner) :
        el("button", {type: "button", class: "sb-print", "aria-pressed": String(selected),
          title: selected ? "Edit headline" : "Choose " + names[k],
          onclick: () => {
            if (!selected) return changeDirection(k);
            headline.focus();
            headline.select();
          }}, inner);
    }
    function update() {
      const dirty = changed();
      const canSave = dirty || !base;
      const current = base && base.id === work.selected;
      const final = current && (base.id === work.approved || base.id === work.receipt?.revision);
      const src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(posterSVG(d, draft, draft.shape, margin ? null : project.name));
      const key = String(dirty);
      if (key !== previousKey) {
        previousKey = key;
        if (board.compare) {
          const prior = dirty ? base : byId(base?.parent);
          stage.replaceChildren(artwork(d, prior || fromRevision(d, null), "Before", false, label(prior) + " · " + (prior?.shape || "4:5")),
            artwork(d, draft, "After", true, (dirty || !base ? "Preview" : label(base)) + " · " + draft.shape));
        } else {
          stage.replaceChildren(...Object.keys(names).map(k => {
            const version = draftFor(k);
            const source = byId(version.parent);
            return artwork(k, {...version, shape: draft.shape}, k + " · " + names[k], k === d,
              changed(version, fromRevision(k, source)) ? "Preview" : label(source));
          }));
        }
      }
      currentImage.src = mediaURL(src);
      currentImage.alt = draft.headline || copy[d];
      reset.hidden = !dirty;
      next.disabled = !draft.headline.trim();
      next.textContent = canSave ? "Save revision" : !current ? "Use " + label(base) : final ? "Open Socials" : "Approve " + label(base);
      if (final && !dirty) next.append(icon("right", 14));
      download.href = src;
      download.download = `studio-${d}-${dirty ? "preview" : label(base)}-${draft.shape.replace(":", "x")}.svg`;
      status.textContent = approved && (canSave || !current) ? "This replaces the approved version and clears its draft." :
        board.compare && !base && !dirty ? "Edit the headline or format to see the difference." : "";
    }
    update();
  }
  paint();
  return root;
}
