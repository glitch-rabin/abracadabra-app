// Studio Agent Video Editor — local ffmpeg/ffprobe timeline assembly, trimming, aspect cropping,
// audio/voiceover mixing, and libass caption burn-in. Exports straight into <project>/studio/.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { childEnv } from "./child-env.mjs";

const ASPECTS = {
  original: null,
  "9:16": { w: 1080, h: 1920 },
  "1:1": { w: 1080, h: 1080 },
  "16:9": { w: 1920, h: 1080 },
};

// Homebrew's plain ffmpeg cannot draw captions since 2026. Its ffmpeg-full can, but Homebrew leaves it out of the PATH.
const FULL_DIRS = ["/opt/homebrew/opt/ffmpeg-full/bin", "/usr/local/opt/ffmpeg-full/bin"];

function failure(status, message) {
  return Object.assign(new Error(message), { status });
}

function formatAssTime(sec) {
  const s = Math.max(0, Number(sec) || 0);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  const whole = Math.floor(rem);
  const cs = Math.floor((rem - whole) * 100);
  return `${h}:${String(m).padStart(2, "0")}:${String(whole).padStart(2, "0")}.${String(cs).padStart(2, "0")}`;
}

function escapeAssText(text) {
  return String(text || "")
    .replace(/\\/g, "\\\\")
    .replace(/\{/g, "\\{")
    .replace(/\}/g, "\\}")
    .replace(/\r?\n/g, "\\N")
    .trim();
}

function buildAssFile(captions, width, height) {
  const fontSize = Math.max(28, Math.round(height * 0.044));
  const marginV = Math.max(48, Math.round(height * 0.12));
  const header = [
    "[Script Info]",
    "ScriptType: v4.00+",
    `PlayResX: ${width}`,
    `PlayResY: ${height}`,
    "WrapStyle: 2",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    `Style: Default,Helvetica Neue,${fontSize},&H00FFFFFF,&H000000FF,&H00121216,&H80000000,-1,0,0,0,100,100,0,0,1,3,1,2,48,48,${marginV},1`,
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
  ];
  for (const cap of captions) {
    const start = Math.max(0, Number(cap.start) || 0);
    const end = Math.max(start + 0.25, Number(cap.end) || start + 2.5);
    const text = escapeAssText(cap.text);
    if (!text) continue;
    header.push(`Dialogue: 0,${formatAssTime(start)},${formatAssTime(end)},Default,,0,0,0,,${text}`);
  }
  return `${header.join("\n")}\n`;
}

export class VideoEditor {
  constructor({ store, studio, claim, emit, agentPath, fullDirs = FULL_DIRS }) {
    this.store = store;
    this.studio = studio;
    this.claim = claim;
    this.emit = emit;
    this.agentPath = agentPath;
    this.fullDirs = fullDirs;
    this.probeCache = new Map(); // file -> { stamp, info }
  }

  #env() {
    const env = { ...childEnv(), ...(this.agentPath ? { PATH: this.agentPath() } : {}) };
    return { ...env, PATH: [...this.fullDirs.filter((dir) => fs.existsSync(path.join(dir, "ffmpeg"))), env.PATH].join(":") };
  }

  /** Whether this Mac's ffmpeg can draw captions. When it does not say, the answer is yes. */
  #drawsCaptions() {
    return new Promise((resolve) => {
      execFile("ffmpeg", ["-hide_banner", "-filters"], { env: this.#env(), timeout: 8000, maxBuffer: 4_000_000 }, (err, stdout) => resolve(Boolean(err) || /^\s*\S+\s+ass\s/m.test(stdout)));
    });
  }

  /** Probe one video or audio file with ffprobe (cached by mtime+size). */
  async probeFile(fullPath) {
    let stat;
    try {
      stat = fs.statSync(fullPath);
    } catch {
      return null;
    }
    const stamp = `${stat.mtimeMs}:${stat.size}`;
    const hit = this.probeCache.get(fullPath);
    if (hit && hit.stamp === stamp) return hit.info;

    const info = await new Promise((resolve) => {
      execFile(
        "ffprobe",
        ["-v", "quiet", "-print_format", "json", "-show_format", "-show_streams", fullPath],
        { env: this.#env(), timeout: 8000 },
        (err, stdout) => {
          if (err) return resolve({ duration: 0, width: 0, height: 0, hasAudio: false });
          try {
            const parsed = JSON.parse(stdout);
            const v = (parsed.streams || []).find((s) => s.codec_type === "video");
            const a = (parsed.streams || []).find((s) => s.codec_type === "audio");
            const duration = Number(parsed.format?.duration || v?.duration || a?.duration || 0);
            resolve({
              duration: Number.isFinite(duration) ? Math.round(duration * 100) / 100 : 0,
              width: Number(v?.width || 0),
              height: Number(v?.height || 0),
              hasAudio: Boolean(a),
            });
          } catch {
            resolve({ duration: 0, width: 0, height: 0, hasAudio: false });
          }
        },
      );
    });
    this.probeCache.set(fullPath, { stamp, info });
    return info;
  }

  /** List all video & sound files inside a project (Studio items + files in project root & studio/) with probed durations. */
  async listMedia(project) {
    const VIDEO_EXT = new Set([".mp4", ".m4v", ".mov", ".webm"]);
    const SOUND_EXT = new Set([".mp3", ".wav", ".m4a", ".aac", ".ogg", ".flac"]);
    const root = fs.realpathSync(this.store.folderOf(project));
    const seen = new Map(); // rel -> { file, name, kind, mtime }

    for (const item of this.studio.made(project)) {
      if (!item.file || (item.kind !== "video" && item.kind !== "sound")) continue;
      const full = this.studio.inside(project, item.file);
      if (!full) continue;
      const rel = path.relative(root, full).replace(/\\/g, "/");
      seen.set(rel, { file: rel, name: item.name || path.basename(full), kind: item.kind, full, mtime: fs.statSync(full).mtimeMs });
    }

    for (const sub of ["studio", ""]) {
      const dir = sub ? path.join(root, sub) : root;
      let entries = [];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const entry of entries) {
        if (!entry.isFile() || entry.name.startsWith(".")) continue;
        const ext = path.extname(entry.name).toLowerCase();
        const kind = VIDEO_EXT.has(ext) ? "video" : SOUND_EXT.has(ext) ? "sound" : "";
        if (!kind) continue;
        const full = path.join(dir, entry.name);
        const rel = path.relative(root, full).replace(/\\/g, "/");
        if (seen.has(rel)) continue;
        try {
          const st = fs.statSync(full);
          if (st.size > 0) seen.set(rel, { file: rel, name: entry.name, kind, full, mtime: st.mtimeMs });
        } catch {
          // ignore
        }
      }
    }

    const sorted = [...seen.values()].sort((a, b) => b.mtime - a.mtime).slice(0, 40);
    const videos = [];
    const sounds = [];
    for (const item of sorted) {
      const meta = (await this.probeFile(item.full)) || { duration: 0, width: 0, height: 0, hasAudio: false };
      const entry = {
        file: item.file,
        name: item.name,
        kind: item.kind,
        duration: meta.duration,
        width: meta.width,
        height: meta.height,
        hasAudio: meta.hasAudio,
      };
      if (item.kind === "video") videos.push(entry);
      else sounds.push(entry);
    }
    return { videos, sounds };
  }

  #resolveInside(project, given) {
    const raw = String(given || "").trim();
    if (!raw) return null;
    try {
      const root = fs.realpathSync(this.store.folderOf(project));
      const expanded = raw === "~" || raw.startsWith("~/") ? path.join(os.homedir(), raw.slice(1)) : raw;
      const candidate = path.isAbsolute(expanded) ? expanded : path.resolve(root, expanded);
      const real = fs.realpathSync(candidate);
      return real.startsWith(root + path.sep) && fs.statSync(real).isFile() ? real : null;
    } catch {
      return null;
    }
  }

  /**
   * Render a multi-clip timeline edit into `<project>/studio/<title>-<id>.mp4`.
   * spec: { clips: [{ file, start, end }], audio: { file, volume, start } | null, aspect, captions: [{ start, end, text }], title }
   */
  async render(project, spec = {}) {
    const rawClips = Array.isArray(spec.clips) ? spec.clips : [];
    if (!rawClips.length) throw failure(400, "Add at least one video clip to the timeline.");
    if (rawClips.length > 16) throw failure(400, "Up to 16 clips per timeline render.");

    const aspectKey = Object.prototype.hasOwnProperty.call(ASPECTS, spec.aspect) ? spec.aspect : "original";
    const resolvedClips = [];
    for (const clip of rawClips) {
      const full = this.#resolveInside(project, clip?.file);
      if (!full) throw failure(404, `Clip not found inside this project: ${clip?.file || "(empty)"}`);
      const meta = (await this.probeFile(full)) || { duration: 0, width: 1280, height: 720, hasAudio: false };
      const start = Math.max(0, Number(clip.start) || 0);
      const rawEnd = Number(clip.end);
      const end = Number.isFinite(rawEnd) && rawEnd > start ? rawEnd : meta.duration > start ? meta.duration : 0;
      const dur = end > start ? Math.max(0.1, end - start) : Math.max(0.1, meta.duration - start);
      resolvedClips.push({ full, start, end, dur, ...meta });
    }

    let audioTrack = null;
    if (spec.audio?.file) {
      const fullAudio = this.#resolveInside(project, spec.audio.file);
      if (!fullAudio) throw failure(404, `Audio track not found inside this project: ${spec.audio.file}`);
      audioTrack = {
        full: fullAudio,
        volume: Math.max(0.05, Math.min(2, Number(spec.audio.volume) || 0.85)),
        start: Math.max(0, Number(spec.audio.start) || 0),
      };
    }

    const first = resolvedClips[0];
    const target = ASPECTS[aspectKey] || {
      w: first.width && first.width % 2 === 0 ? first.width : Math.max(640, (first.width || 1280) & ~1),
      h: first.height && first.height % 2 === 0 ? first.height : Math.max(360, (first.height || 720) & ~1),
    };

    const captions = (Array.isArray(spec.captions) ? spec.captions : [])
      .filter((c) => c && String(c.text || "").trim())
      .slice(0, 60);
    let assFile = "";
    if (captions.length) {
      assFile = path.join(os.tmpdir(), `abracadabra-caps-${randomBytes(6).toString("hex")}.ass`);
      fs.writeFileSync(assFile, buildAssFile(captions, target.w, target.h), "utf8");
    }

    const root = fs.realpathSync(this.store.folderOf(project));
    const outDir = path.join(root, "studio");
    fs.mkdirSync(outDir, { recursive: true });
    const slug =
      String(spec.title || "timeline")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "")
        .slice(0, 32) || "timeline";
    const outFile = path.join(outDir, `${slug}-${Date.now().toString(36)}.mp4`);

    const args = ["-y"];
    for (const c of resolvedClips) {
      if (c.start > 0) args.push("-ss", String(c.start));
      if (c.end > c.start) args.push("-t", String(c.dur));
      args.push("-i", c.full);
    }
    const audioInputIdx = resolvedClips.length;
    if (audioTrack) {
      if (audioTrack.start > 0) args.push("-ss", String(audioTrack.start));
      args.push("-i", audioTrack.full);
    }

    // Build unified filter_complex: normalize each clip's frame size/aspect + audio stream, then concat.
    const filters = [];
    const concatInputs = [];
    const hasClipAudio = resolvedClips.some((c) => c.hasAudio);
    const needClipAudio = hasClipAudio || !audioTrack;
    const scaleExpr = `scale=${target.w}:${target.h}:force_original_aspect_ratio=increase,crop=${target.w}:${target.h},setsar=1,fps=30,format=yuv420p`;

    resolvedClips.forEach((c, i) => {
      filters.push(`[${i}:v]${scaleExpr},setpts=PTS-STARTPTS[v${i}]`);
      if (needClipAudio) {
        if (c.hasAudio) {
          filters.push(`[${i}:a]aformat=sample_rates=44100:channel_layouts=stereo,asetpts=PTS-STARTPTS[a${i}]`);
        } else {
          filters.push(`anullsrc=r=44100:cl=stereo:d=${c.dur.toFixed(3)}[a${i}]`);
        }
        concatInputs.push(`[v${i}][a${i}]`);
      } else {
        concatInputs.push(`[v${i}]`);
      }
    });

    const totalDur = resolvedClips.reduce((sum, c) => sum + c.dur, 0);
    if (resolvedClips.length === 1) {
      filters.push(`[v0]copy[vcat]`);
      if (needClipAudio) filters.push(`[a0]acopy[acat]`);
    } else if (needClipAudio) {
      filters.push(`${concatInputs.join("")}concat=n=${resolvedClips.length}:v=1:a=1[vcat][acat]`);
    } else {
      filters.push(`${concatInputs.join("")}concat=n=${resolvedClips.length}:v=1:a=0[vcat]`);
    }

    let finalVideo = "vcat";
    if (assFile) {
      const escapedPath = assFile.replace(/\\/g, "\\\\").replace(/:/g, "\\:").replace(/'/g, "\\'");
      filters.push(`[vcat]ass='${escapedPath}'[vout]`);
      finalVideo = "vout";
    }

    let finalAudio = "acat";
    if (audioTrack) {
      filters.push(`[${audioInputIdx}:a]aformat=sample_rates=44100:channel_layouts=stereo,volume=${audioTrack.volume.toFixed(2)},atrim=0:${totalDur.toFixed(3)},asetpts=PTS-STARTPTS[bg]`);
      if (hasClipAudio) {
        filters.push(`[acat][bg]amix=inputs=2:duration=first:dropout_transition=2[aout]`);
      } else {
        filters.push(`[bg]acopy[aout]`);
      }
      finalAudio = "aout";
    }

    args.push(
      "-filter_complex",
      filters.join(";"),
      "-map",
      `[${finalVideo}]`,
      "-map",
      `[${finalAudio}]`,
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "21",
      "-c:a",
      "aac",
      "-b:a",
      "160k",
      "-movflags",
      "+faststart",
      outFile,
    );

    const started = Date.now();
    try {
      await new Promise((resolve, reject) => {
        const child = spawn("ffmpeg", args, { cwd: root, env: this.#env(), stdio: ["ignore", "pipe", "pipe"] });
        let err = "";
        const timer = setTimeout(() => {
          child.kill("SIGKILL");
          reject(failure(504, "Video render timed out after 120 seconds."));
        }, 120_000);
        child.stderr.on("data", (d) => {
          err = (err + d.toString("utf8")).slice(-3000);
        });
        child.once("error", () => {
          clearTimeout(timer);
          reject(failure(500, "ffmpeg is not installed or could not be started on this Mac."));
        });
        child.once("close", (code) => {
          clearTimeout(timer);
          if (code !== 0 || !fs.existsSync(outFile)) {
            return reject(failure(500, `Video render failed (exit ${code}): ${err.split("\n").slice(-4).join(" ").trim()}`));
          }
          resolve();
        });
      });
    } catch (err) {
      if (assFile && err.status === 500 && !(await this.#drawsCaptions())) {
        throw failure(500, "The ffmpeg on this Mac can't draw captions. In Terminal, run: brew install ffmpeg-full. Or take the captions off.");
      }
      throw err;
    } finally {
      if (assFile) {
        try {
          fs.rmSync(assFile, { force: true });
        } catch {
          // ignore
        }
      }
    }

    this.claim?.(outFile);
    const probed = await this.probeFile(outFile);
    const rel = path.relative(root, outFile);
    const result = {
      ok: true,
      file: rel,
      name: path.basename(outFile),
      duration: probed?.duration || totalDur,
      width: probed?.width || target.w,
      height: probed?.height || target.h,
      ms: Date.now() - started,
    };
    this.emit?.("video-export", { project: project.id, ...result });
    return result;
  }
}
