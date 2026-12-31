// A private, bounded RAM cache. The artifact route still has to resolve the
// file inside the project before each lookup, including conditional requests.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { constants, existsSync, promises as fs } from "node:fs";
import { fileURLToPath } from "node:url";
import { availableParallelism } from "node:os";
import { fileRevision } from "./studio.mjs";

const helper = fileURLToPath(new URL("../build/thumbnail", import.meta.url));
export const canPreview = process.platform === "darwin" && existsSync(helper);
const maxBytes = 64 * 1024;
const changed = () => Object.assign(new Error("Image changed. Refresh the gallery."), { status: 409 });

async function convert(file, revision) {
  // Hand ImageIO an already-open descriptor, never an untrusted path. Check it
  // against the revision observed before entering the decode queue.
  const fd = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    if (fileRevision(await fd.stat()) !== revision) throw changed();
    return await new Promise((resolve, reject) => {
      const child = spawn(helper, [], { stdio: [fd.fd, "pipe", "ignore"], env: {}, timeout: 8000 });
      const parts = [];
      let size = 0;
      child.on("error", reject);
      child.stdout.on("data", bytes => {
        size += bytes.length;
        if (size > maxBytes) child.kill();
        else parts.push(bytes);
      });
      child.on("close", code => {
        if (code || !size || size > maxBytes) return reject(new Error("Image unavailable"));
        const bytes = Buffer.concat(parts);
        if (bytes[0] === 0xff && bytes[1] === 0xd8) return resolve({ type: "image/jpeg", bytes });
        if (bytes[0] === 0x89 && bytes[1] === 0x50) return resolve({ type: "image/png", bytes });
        reject(new Error("Unexpected image format"));
      });
    });
  } finally {
    await fd.close();
  }
}

export function previewCache({ render = convert, limit = 20 * 1024 * 1024, concurrency = 2 } = {}) {
  const cache = new Map(), pending = new Map(), waiting = [];
  let active = 0, total = 0;
  async function produce(key, file, revision) {
    if (active >= concurrency) await new Promise(start => waiting.push(start));
    else active++;
    try {
      const result = await render(file, revision);
      cache.set(key, result);
      total += result.bytes.length;
      while (cache.size > 768 || total > limit) {
        const oldest = cache.keys().next().value;
        total -= cache.get(oldest).bytes.length;
        cache.delete(oldest);
      }
      return result;
    } finally {
      if (waiting.length) waiting.shift()();
      else active--;
    }
  }
  return (key, file, revision) => {
    const hit = cache.get(key);
    if (hit) {
      cache.delete(key);
      cache.set(key, hit);
      return hit;
    }
    if (!pending.has(key)) {
      if (waiting.length >= 96) throw Object.assign(new Error("Gallery busy"), { status: 503 });
      pending.set(key, produce(key, file, revision).finally(() => pending.delete(key)));
    }
    return pending.get(key);
  };
}

// Keep CPU available for chat and the foreground app during a cold gallery load.
const workers = Math.max(1, Math.min(4, Math.floor(availableParallelism() / 3)));
const preview = previewCache({ concurrency: workers });

export async function sendPreview(req, res, projectId, file, stillAllowed) {
  const fail = status => {
    res.writeHead(status, { "Cache-Control": "no-store" });
    res.end();
  };
  try {
    const stat = await fs.lstat(file);
    if (!stat.isFile()) return fail(404);
    if (stat.size > 20_000_000) return fail(413);
    const revision = fileRevision(stat);
    const key = createHash("sha256").update(JSON.stringify(["480-v1", projectId, file, revision])).digest("hex");
    const etag = '"' + key + '"';
    const headers = { "Cache-Control": "private, no-cache, must-revalidate", "X-Content-Type-Options": "nosniff", ETag: etag };
    if (req.headers["if-none-match"] === etag) {
      res.writeHead(304, headers);
      return res.end();
    }
    const { type, bytes } = await preview(key, file, revision);
    if (res.destroyed) return;
    if (!stillAllowed() || fileRevision(await fs.lstat(file)) !== revision) return fail(409);
    res.writeHead(200, { ...headers, "Content-Type": type, "Content-Length": bytes.length });
    res.end(bytes);
  } catch (error) {
    if (!res.destroyed) fail(error.status || (error.code === "ENOENT" ? 404 : 415));
  }
}
