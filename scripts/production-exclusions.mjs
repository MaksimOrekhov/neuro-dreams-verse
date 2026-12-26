// Independent smoke expectations for the pilot retired by publicEditions.
// Keep the archive and catalog assertions on the same exact identities.
export const retiredRelease = "winter-watch";
export const retiredWork = "holly-archer";

const slug = "(?:" + retiredRelease + "|" + retiredWork + ")";
// Hyphens are part of a slug. Only strip the suffixes emitted by editorial
// assets, social cards (pages.ts) and Vite, including their file extension.
const reference = new RegExp(
  String.raw`(?<=[^\w-])(?:` +
    [
      slug,
      slug + String.raw`-v[1-9]\d{0,15}-(?:thumb|preview|download)\.webp`,
      slug + String.raw`-[\w-]{8}\.(?:js|css|woff2)`,
      "(?:collections|wallpapers)-" +
        slug +
        String.raw`(?:-[a-f0-9]{16})?\.jpg`,
      String.raw`art0\.webp`,
    ].join("|") +
    String.raw`)(?=[^\w-])`,
  "gi",
);

// Paths and text share the same boundaries. Keep secret and test sentinels
// literal. The caller supplies both boundaries, including at the file edges.
export function forbiddenReference(value, javascript = false, previous = 0) {
  if (
    /PGPASSWORD|APPROVE-TEST-|sourceMappingURL=|\/api\/v1(?=[^\w-])/.test(value)
  )
    return true;
  for (const { index, 0: hit } of value.matchAll(reference)) {
    const end = index + hit.length;
    // Do not reconsider an already classified match with truncated left context.
    if (end < previous) continue;
    // publicEditions itself ships in the JS bundle. Its negative ID comparison
    // is executable policy, not a publication, URL or serialized entry.
    if (
      javascript &&
      hit === retiredRelease &&
      value[end] === value[index - 1] &&
      /\.id!==["']$/.test(value.slice(Math.max(0, index - 7), index))
    )
      continue;
    return true;
  }
  return false;
}

export function textScanner(javascript) {
  // Two boundary bytes plus the longest formatted reference fit in 128
  // bytes even for a 60-character slug. Never treat a chunk edge as EOF.
  let tail = "\0";
  return (chunk, final) => {
    for (let start = 0; start < chunk.length; start += 65536) {
      const end = Math.min(start + 65536, chunk.length);
      const value =
        tail +
        chunk.toString("latin1", start, end) +
        (final && end === chunk.length ? "\0" : "");
      if (forbiddenReference(value, javascript, tail.length))
        throw Error("Forbidden marker in stream");
      tail = value.slice(-128);
    }
  };
}
