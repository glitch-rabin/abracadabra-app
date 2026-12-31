// Pictures and files you attach to a message: what each one is, and how an agent gets it.
//   A picture goes to the agent as a picture, if that agent can see pictures.
//   A text file goes in as text, inside the prompt.
//   Anything else is passed by its place on disk, for the agent to open itself.
import fs from "node:fs";
import path from "node:path";

const text4 = (bytes, at) => bytes.toString("latin1", at, at + 4);

/** A JPEG is a row of parts. The part that starts the picture itself holds its size. */
function jpegSize(b) {
  let at = 2;
  while (at + 9 <= b.length && b[at] === 0xff) {
    const code = b[at + 1];
    const isFrame = code >= 0xc0 && code <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(code);
    if (isFrame) return [b.readUInt16BE(at + 7), b.readUInt16BE(at + 5)];
    at += 2 + b.readUInt16BE(at + 2);
  }
  return null;
}

function webpSize(b) {
  const form = text4(b, 12);
  if (form === "VP8X" && b.length >= 30) return [1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3)];
  if (form === "VP8 " && b.length >= 30) return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
  if (form === "VP8L" && b.length >= 25) {
    const bits = b.readUInt32LE(21);
    return [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1];
  }
  return null;
}

// How each kind of picture is told apart by its first bytes, and where it keeps its width and height.
const PICTURES = [
  { type: "image/png", ext: ".png", is: (b) => b.length > 8 && b.readUInt32BE(0) === 0x89504e47 && b.readUInt32BE(4) === 0x0d0a1a0a, size: (b) => (b.length >= 24 ? [b.readUInt32BE(16), b.readUInt32BE(20)] : null) },
  { type: "image/jpeg", ext: ".jpg", is: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff, size: jpegSize },
  { type: "image/gif", ext: ".gif", is: (b) => b.length > 6 && ["GIF87a", "GIF89a"].includes(b.toString("latin1", 0, 6)), size: (b) => (b.length >= 10 ? [b.readUInt16LE(6), b.readUInt16LE(8)] : null) },
  { type: "image/webp", ext: ".webp", is: (b) => b.length > 12 && text4(b, 0) === "RIFF" && text4(b, 8) === "WEBP", size: webpSize },
];
const OTHER_TYPES = { ".pdf": "application/pdf", ".zip": "application/zip", ".mp4": "video/mp4", ".mov": "video/quicktime", ".mp3": "audio/mpeg", ".svg": "image/svg+xml" };

/** The largest picture that is sent to an agent as a picture. The page shrinks pictures well below this. */
export const PICTURE_MAX_BYTES = 5_000_000;
/** The longest text file that is put into a prompt whole, and how much text files may add to one prompt. */
const TEXT_MAX_CHARS = 40_000;
const TEXT_BUDGET_CHARS = 100_000;

function isText(bytes) {
  if (bytes.includes(0)) return false;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

/** What a file is, judged by its bytes. The name is only used to guess the type of files that are neither picture nor text. */
export function describe(bytes, name = "") {
  const picture = PICTURES.find((kind) => kind.is(bytes));
  if (picture) {
    // Width and height let the page keep room for the picture before it has loaded.
    const [w, h] = picture.size(bytes) || [];
    return { kind: "picture", type: picture.type, ext: picture.ext, ...(w > 0 && h > 0 ? { w, h } : {}) };
  }
  const ext = path.extname(name).toLowerCase();
  if (isText(bytes)) return { kind: "text", type: "text/plain", ext };
  return { kind: "file", type: OTHER_TYPES[ext] || "application/octet-stream", ext };
}

/** The name as you see it: no folders, no control characters, not too long. */
export function cleanName(raw) {
  const base = String(raw ?? "")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .split(/[\\/]/)
    .pop()
    .trim()
    .replace(/^\.+/, "");
  if (!base) return "file";
  if (base.length <= 120) return base;
  const ext = path.extname(base).slice(0, 12);
  return base.slice(0, 120 - ext.length) + ext;
}

/** The name on disk: the id first, then a plain version of your name, so a path still tells what the file is. */
export function diskName(id, name, ext) {
  const stem = path
    .basename(name, path.extname(name))
    .normalize("NFKD")
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "")
    .slice(0, 60);
  const tail = /^\.[a-z0-9]{1,10}$/.test(ext) ? ext : "";
  return `${id}${stem ? `-${stem}` : ""}${tail}`;
}

/**
 * Decide, for one prompt, how each attached file reaches the agent.
 *   messages     the messages this prompt covers, oldest first
 *   find(id)     where a saved file is on disk, or null
 *   sees         can this agent take pictures?
 *   maxPictures  how many pictures one prompt may carry (the newest win)
 * Returns the words to add after each message, the text of the text files, and the pictures to send.
 */
export function planAttachments({ messages, find, sees, maxPictures }) {
  const labels = new Map(); // message id -> the words after that message
  const pictures = [];
  const texts = [];
  let budget = TEXT_BUDGET_CHARS;

  // The newest pictures win, so walk backwards to choose them.
  const shown = new Set();
  if (sees) {
    let room = maxPictures;
    for (const m of [...messages].reverse()) {
      for (const item of [...(m.attached || [])].reverse()) {
        if (item.kind !== "picture" || room <= 0) continue;
        const file = find(item.id);
        if (!file || item.size > PICTURE_MAX_BYTES) continue;
        shown.add(item.id);
        room--;
      }
    }
  }

  for (const m of messages) {
    if (!m.attached?.length) continue;
    const parts = m.attached.map((item) => {
      const file = find(item.id);
      const name = `"${item.name}"`;
      if (!file) return `${item.kind === "picture" ? "picture" : "file"} ${name} (no longer on disk)`;
      if (item.kind === "picture") {
        if (!sees) return `picture ${name} (you cannot see pictures; it is saved at ${file})`;
        if (!shown.has(item.id)) return `picture ${name} (not shown here; it is saved at ${file})`;
        pictures.push({ name: item.name, type: item.type, data: fs.readFileSync(file).toString("base64") });
        return `picture ${pictures.length} ${name}`;
      }
      if (item.kind === "text") {
        const text = fs.readFileSync(file, "utf8");
        if (text.length > TEXT_MAX_CHARS || text.length > budget) return `file ${name} (long text; it is saved at ${file})`;
        budget -= text.length;
        texts.push(`=== ${item.name} ===\n${text.endsWith("\n") ? text : `${text}\n`}=== end of ${item.name} ===`);
        return `file ${name} (its text is below)`;
      }
      return `file ${name} (saved at ${file})`;
    });
    labels.set(m.id, `[attached: ${parts.join("; ")}]`);
  }

  const notes = [];
  if (texts.length) notes.push(`The text of the attached files:\n\n${texts.join("\n\n")}`);
  if (pictures.length) notes.push(pictures.length === 1 ? "Picture 1 comes with this message." : `Pictures 1 to ${pictures.length} come with this message, in that order.`);
  return { label: (m) => labels.get(m?.id) || "", appendix: notes.join("\n\n"), pictures };
}
