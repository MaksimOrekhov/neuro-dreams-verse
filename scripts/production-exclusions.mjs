// Independent smoke expectations for the pilot retired by publicEditions.
// Keep the archive and catalog assertions on the same exact identities.
export const retiredRelease = "winter-watch";
export const retiredWork = "holly-archer";

const slug = "(?:" + retiredRelease + "|" + retiredWork + ")";
// Hyphens are part of a slug. Only strip the suffixes emitted by editorial
// assets, social cards (pages.ts) and Vite, including their file extension.
const reference = new RegExp(
  "(?:" +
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
    // Test the left boundary only at candidate hits. A leading lookbehind
    // would run at every byte of the input, even in unrelated HTML or JS.
    if (index === 0 || /[\w-]/.test(value[index - 1])) continue;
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

// One scratch buffer per archive. Reuse it across text files without carrying
// matches or a backing string from one file into the next.
export function createTextScanner() {
  const block = 64 * 1024;
  // Includes both boundaries, the slug (up to 60 bytes) and generated affixes.
  const overlap = 128;
  const window = Buffer.alloc(block + overlap + 1);
  return function startFile(javascript) {
    let kept = 1;
    window[0] = 0;
    return (chunk, final) => {
      for (let start = 0; start < chunk.length; start += block) {
        const n = chunk.copy(window, kept, start, start + block);
        let end = kept + n;
        // A chunk edge alone is never a slug boundary.
        if (final && start + n === chunk.length) window[end++] = 0;
        if (
          forbiddenReference(
            window.toString("latin1", 0, end),
            javascript,
            kept,
          )
        )
          throw Error("Forbidden marker in stream");
        kept = Math.min(overlap, end);
        window.copyWithin(0, end - kept, end);
      }
    };
  };
}
