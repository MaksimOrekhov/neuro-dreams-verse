import { spawn } from "node:child_process";
import { rejectMatches } from "./production-archive.mjs";

export class Failed extends Error {}

// Only control replies (inspect, status, short JSON reports) need a string.
// Never interpolate stderr, stdout, command arguments or Node child errors in logs.
export async function collect(stream, tokens, limit = 1024 * 1024) {
  const scan = rejectMatches(tokens);
  let length = 0;
  const chunks = [];
  for await (const chunk of stream) {
    scan(chunk);
    if (limit === 0) continue;
    length += chunk.length;
    if (length > limit) throw Error("Oversized control reply");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, length).toString("utf8").trim();
}

export async function command(
  file,
  args,
  { env, cwd, tokens = [], consume, timeout = 600000, signal } = {},
) {
  signal?.throwIfAborted();
  const group = process.platform === "linux";
  const child = spawn(file, args, {
    env,
    cwd,
    detached: group,
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let failedStart = false;
  const closed = new Promise((resolve) => {
    child.once("error", () => {
      failedStart = true;
    });
    child.once("close", resolve);
  });
  const stop = () => {
    if (group && child.pid) {
      // The Compose plugin can retain the CLI pipes after its parent exits.
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {
        child.kill("SIGKILL");
      }
    } else child.kill("SIGKILL");
    child.stdout.destroy();
    child.stderr.destroy();
  };
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    stop();
  }, timeout);
  signal?.addEventListener("abort", stop, { once: true });
  try {
    const [result, , code] = await Promise.all([
      consume ? consume(child.stdout) : collect(child.stdout, tokens),
      collect(child.stderr, tokens, 0),
      closed,
    ]);
    if (failedStart) throw Error("Cannot start command");
    if (code !== 0)
      throw new Failed("Command exited with status " + (code ?? "signal"));
    return result;
  } catch (error) {
    stop();
    await closed;
    if (timedOut) throw Error("Command timed out");
    if (signal?.aborted) throw Error("Command interrupted");
    throw error;
  } finally {
    signal?.removeEventListener("abort", stop);
    clearTimeout(timer);
  }
}
