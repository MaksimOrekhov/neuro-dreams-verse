import {
  forbiddenReference,
  createTextScanner,
} from "./production-exclusions.mjs";

// Keep only enough bytes to detect matches spanning any number of chunks.
export function rejectMatches(strings) {
  const needles = strings.map((value) => Buffer.from(value));
  const overlap = Math.max(1, ...needles.map((b) => b.length)) - 1;
  const edge = Buffer.alloc(2 * overlap);
  let kept = 0;
  return (chunk) => {
    const next = Math.min(overlap, chunk.length);
    chunk.copy(edge, kept, 0, next);
    const boundary = edge.subarray(0, kept + next);
    for (const needle of needles) {
      if (chunk.includes(needle) || (kept && boundary.includes(needle)))
        throw Error("Forbidden marker in stream");
    }
    if (chunk.length >= overlap) {
      chunk.copy(edge, 0, chunk.length - overlap);
      kept = overlap;
    } else {
      kept = Math.min(boundary.length, overlap);
      boundary.copy(edge, 0, boundary.length - kept);
    }
  };
}

const zero = Buffer.alloc(512);
function valid(condition) {
  if (!condition) throw Error("Invalid or incomplete static archive");
}
function octal(bytes) {
  const field = bytes
    .toString("latin1")
    .replace(/[\0 ]+$/, "")
    .trimStart();
  valid(/^[0-7]+$/.test(field));
  return parseInt(field, 8);
}
function nameField(bytes) {
  const end = bytes.indexOf(0);
  return bytes.toString("latin1", 0, end < 0 ? bytes.length : end);
}

function header(block) {
  let sum = 0;
  for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : block[i];
  valid(
    octal(block.subarray(148, 156)) === sum &&
      block.toString("latin1", 257, 262) === "ustar",
  );
  const prefix = block[262] === 0 ? nameField(block.subarray(345, 500)) : "";
  return {
    name: (prefix ? prefix + "/" : "") + nameField(block.subarray(0, 100)),
    type: block[156],
    size: octal(block.subarray(124, 136)),
  };
}

function checkName(path, directory, required, missing, tokens) {
  if (directory && (path === "." || path === "./")) return;
  const name = (directory ? path.replace(/\/$/, "") : path).replace(
    /^\.\//,
    "",
  );
  valid(
    /^[\w.-]+(?:\/[\w.-]+)*$/.test(name) &&
      !name.split("/").some((part) => part.startsWith(".")),
  );
  if (
    tokens.some((t) => name.includes(t)) ||
    forbiddenReference("\0" + name + "\0") ||
    /^(?:audit|design-system|test|tests|src|private|node_modules)(?:\/|$)|\.map$/i.test(
      name,
    )
  )
    throw Error("Forbidden static path");
  if (directory) return;
  const preview = name.startsWith("assets/") && name.endsWith(".webp");
  if (required.has(name)) valid(missing.delete(name));
  else if (!preview)
    valid(
      /^assets\/[\w.-]+-[\w-]{8}\.(css|js|woff2)$|^social\/(collections|wallpapers)-[a-z0-9-]+-[a-f0-9]{16}\.jpg$/.test(
        name,
      ),
    );
  if (preview) return "preview";
  return /\.(webp|jpg|woff2|png)$/.test(name);
}

// Strict reader for uncompressed BusyBox tar. No extraction or arbitrary links.
// The only extension accepted is a bounded GNU long filename for long release slugs.
export async function scanSite(stream, { required = [], tokens = [], onFile } = {}) {
  const files = new Set(["revision.json", ...required]);
  const missing = new Set(files);
  const block = Buffer.alloc(512);
  const credentials = [...tokens, "NDV_PRIVATE_CANARY"];
  const scanRaw = rejectMatches(credentials);
  const startText = createTextScanner();
  let filled = 0,
    remaining = 0,
    padding = 0,
    ends = 0,
    count = 0;
  let scanFile, longName, longBytes, previews;
  for await (const chunk of stream) {
    scanRaw(chunk);
    let offset = 0;
    while (offset < chunk.length) {
      if (remaining) {
        const n = Math.min(remaining, chunk.length - offset);
        const part = chunk.subarray(offset, offset + n);
        if (longBytes) part.copy(longBytes, longBytes.length - remaining);
        else scanFile?.(part, n === remaining);
        remaining -= n;
        offset += n;
        if (!remaining && longBytes) {
          valid(longBytes.indexOf(0) === longBytes.length - 1);
          longName = nameField(longBytes);
          longBytes = undefined;
        }
      } else if (padding) {
        const n = Math.min(padding, chunk.length - offset);
        valid(chunk.subarray(offset, offset + n).equals(zero.subarray(0, n)));
        offset += n;
        padding -= n;
      } else {
        const n = chunk.copy(block, filled, offset, offset + 512 - filled);
        filled += n;
        offset += n;
        if (filled < 512) continue;
        filled = 0;
        if (block.equals(zero)) {
          ends++;
          continue;
        }
        valid(!ends);
        const { name, type, size } = header(block);
        remaining = size;
        padding = (512 - (size % 512)) % 512;
        if (type === 76) {
          valid(longName === undefined && size > 1 && size <= 4096);
          longBytes = Buffer.alloc(size);
          continue;
        }
        const directory = type === 53;
        valid(directory ? size === 0 : type === 0 || type === 48);
        const path = longName ?? name;
        longName = undefined;
        const binary = checkName(path, directory, files, missing, credentials);
        if (!directory) {
          onFile?.(path.replace(/^\.\//, ""));
          count++;
          if (files.has(path.replace(/^\.\//, ""))) valid(size > 0);
        }
        if (binary === "preview") {
          valid(size > 0);
          // Prior releases and migration builds have no preview set.
          previews ??= (await import("../app/scripts/desktop-previews.mjs")).desktopPreviews();
          scanFile = previews.file(path.replace(/^\.\//, ""));
        } else {
          scanFile = directory || binary ? undefined : startText(path.endsWith(".js"));
        }
      }
    }
  }
  valid(
    ends >= 2 && !filled && !remaining && !padding && longName === undefined,
  );
  previews?.finish();
  if (missing.size) throw Error("Missing required static file");
  return count;
}
