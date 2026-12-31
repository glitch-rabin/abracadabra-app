// Captions in the Studio's editor (server/video-editor.mjs) need an ffmpeg that can draw them. Homebrew's plain ffmpeg
// cannot since 2026. Its ffmpeg-full can, but Homebrew leaves that one out of the PATH.
// Both are small scripts here: no real ffmpeg runs.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { VideoEditor } from "../video-editor.mjs";

/** A folder with an ffmpeg and an ffprobe. `captions`: whether that ffmpeg can draw them. */
function programs(root, name, captions) {
  const dir = path.join(root, name);
  fs.mkdirSync(dir);
  const put = (file, lines) => fs.writeFileSync(path.join(dir, file), `#!/bin/sh\n${lines}\n`, { mode: 0o755 });
  put("ffprobe", `echo '{"streams":[{"codec_type":"video","width":320,"height":240}],"format":{"duration":"1"}}'`);
  put("ffmpeg", `case "$*" in
*-filters*) echo " .. scale V->V Resize."${captions ? '; echo " .. ass V->V Render ASS subtitles."' : ""}; exit 0;;
*ass=*) ${captions ? ":" : "echo 'Error parsing a filter description' >&2; exit 234"};;
esac
for last in "$@"; do :; done
echo ${name} > "$last"`);
  return dir;
}
function made(t, fullDirs) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "abracadabra-captions-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const project = path.join(root, "project");
  fs.mkdirSync(project);
  fs.writeFileSync(path.join(project, "clip.mp4"), "a stand-in");
  const plain = programs(root, "plain", false);
  const editor = new VideoEditor({ store: { folderOf: () => project }, agentPath: () => `${plain}:/usr/bin:/bin`, fullDirs: fullDirs(root) });
  const film = () => fs.readFileSync(path.join(project, "studio", fs.readdirSync(path.join(project, "studio")).find((name) => name.endsWith(".mp4"))), "utf8").trim();
  return { editor, film };
}
const clips = [{ file: "clip.mp4", start: 0, end: 1 }];
const captions = [{ start: 0, end: 1, text: "Hello" }];

test("an ffmpeg that cannot draw captions: the app says so, and how to get one that can", async (t) => {
  const { editor } = made(t, () => []);
  await assert.rejects(editor.render("p", { clips, captions }), (err) => {
    assert.match(err.message, /can't draw captions/);
    assert.match(err.message, /brew install ffmpeg-full/);
    assert.doesNotMatch(err.message, /exit 234|filter/);
    return true;
  });
});

test("the same ffmpeg still makes a film without captions", async (t) => {
  const { editor, film } = made(t, () => []);
  await editor.render("p", { clips }).catch((err) => assert.fail(err.message));
  assert.equal(film(), "plain");
});

test("Homebrew's ffmpeg-full is used when it is there, also outside the PATH", async (t) => {
  const { editor, film } = made(t, (root) => [path.join(root, "not-there"), programs(root, "full", true)]);
  await editor.render("p", { clips, captions }).catch((err) => assert.fail(err.message));
  assert.equal(film(), "full");
});
