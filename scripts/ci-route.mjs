// Both callers share the NDV-046 classifier. A failed import, malformed
// decision or unreadable event must run the full suites and block release.
import { appendFile, readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

export function decision(result) {
  if (
    result?.mode === "fast" &&
    result.reason === "verified-release" &&
    typeof result.base === "string" &&
    /^(?!0{40}$)[a-f0-9]{40}$/.test(result.base)
  )
    return { mode: "fast", route_error: false };
  if (
    result?.mode === "full" &&
    typeof result.reason === "string" &&
    result.reason &&
    typeof result.base === "string"
  )
    return { mode: "full", route_error: false };
  return { mode: "full", route_error: true };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const env = process.env;
  let result;
  try {
    const { classify } = await import("../app/scripts/fast-classify.mjs");
    result = await classify(process.cwd(), {
      name: env.GITHUB_EVENT_NAME,
      sha: env.GITHUB_SHA,
      event: JSON.parse(await readFile(env.GITHUB_EVENT_PATH, "utf8")),
    });
  } catch (error) {
    console.error("Classifier unavailable", error?.name);
  }
  const route = decision(result);
  if (route.route_error)
    console.error(
      "::error::Invalid routing decision. Running Full without release approval.",
    );
  console.log(JSON.stringify({ ...result, ...route }));
  const reason = /^[a-z0-9-]+$/.test(result?.reason ?? "")
    ? result.reason
    : "invalid-decision";
  await appendFile(
    env.GITHUB_OUTPUT,
    `mode=${route.mode}\nroute_error=${route.route_error}\nreason=${reason}\n`,
  );
}
