// One way to write a file that other things rely on: all of it, or nothing.
// The new text goes into a file of its own next to the real one, is flushed to the disk, and then takes the real
// one's place in one step. A crash, a full disk or a mistake in the middle leaves the real file as it was, never
// half of the new one. The lists of chats and projects, your picks, the brief and the Studio's jobs are written
// this way. (Measured on this Mac, 24 Nov 2026: about 4 ms for a list of 60 chats, against 0.04 ms unflushed.)
import fs from "node:fs";

/** Write `content` (text or bytes) to `file` whole. The file keeps who may read it; a new one is readable as usual. */
export function writeWhole(file, content) {
  const next = `${file}.next`;
  let mode = 0o644;
  try {
    mode = fs.statSync(file).mode & 0o777;
  } catch {
    // a new file
  }
  let fd;
  try {
    fd = fs.openSync(next, "w", mode);
    fs.writeFileSync(fd, content);
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;
    fs.renameSync(next, file);
  } catch (err) {
    if (fd !== undefined) fs.closeSync(fd);
    fs.rmSync(next, { force: true });
    throw err;
  }
}
