import { once } from "node:events";
import { pathToFileURL } from "node:url";

export function header(name, size, type = "0", prefix = "") {
  const block = Buffer.alloc(512);
  block.write(name, 0, 100);
  block.write("0000644", 100);
  block.write("0000000", 108);
  block.write("0000000", 116);
  block.write(size.toString(8).padStart(11, "0"), 124);
  block.write("00000000000", 136);
  block.fill(32, 148, 156);
  block.write(type, 156);
  block.write("ustar", 257);
  block.write("00", 263);
  block.write(prefix, 345);
  const sum = block.reduce((a, b) => a + b, 0);
  block.write(sum.toString(8).padStart(6, "0") + "\0 ", 148);
  return block;
}

const data = Buffer.alloc(64 * 1024, 32);
export function* fixture(mib, shape) {
  // All lengths include headers and end records, and are multiples of 512.
  let left = mib * 1024 * 1024 - 1024;
  function* file(name, size) {
    yield header(name, size);
    left -= 512 + size;
    const first = Buffer.from(
      name === "revision.json"
        ? '{"revision":"fixture"}'
        : name.endsWith(".webp")
          ? "RIFF....WEBP"
          : "/**/",
    );
    yield first;
    size -= first.length;
    while (size > 0) {
      const n = Math.min(data.length, size);
      yield data.subarray(0, n);
      size -= n;
    }
  }
  if (shape === "single") yield* file("revision.json", left - 512);
  else {
    yield* file("revision.json", 512);
    if (shape === "many") {
      for (let i = 0; left > 0; i++) {
        const size = left <= 8704 ? left - 512 : 7680;
        yield* file("assets/item-" + String(i).padStart(8, "0") + ".js", size);
      }
    } else if (shape === "mixed") {
      const size = Math.floor(left / 4 / 512) * 512 - 512;
      yield* file("index.html", size);
      yield* file("assets/page-12345678.js", size);
      yield* file("assets/page-12345678.css", size);
      yield* file("moonlit-valley.webp", left - 512);
    } else throw Error("Unknown profile");
  }
  if (left !== 0) throw Error("Fixture length mismatch");
  yield Buffer.alloc(1024);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  for (const block of fixture(Number(process.argv[2]), process.argv[3])) {
    if (!process.stdout.write(block)) await once(process.stdout, "drain");
  }
}
