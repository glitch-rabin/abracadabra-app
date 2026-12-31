// Use only at small image display sites. Full viewers, exports and agent
// attachments must continue to receive the original URL and bytes.
export function thumbnail(url, item) {
  return url + (url.includes("?") ? "&" : "?") + "thumbnail=" + encodeURIComponent(item?.revision || "1");
}
