import { Client } from "pg";
import { settings } from "./src/bootstrap.ts";
import { LocalStorage } from "./src/media/local.ts";
import { importCatalog } from "./scripts/catalog/import.mts";
import { initialize, syncMedia } from "./scripts/catalog/media.mts";
import { publicCatalog } from "../app/src/content/publicCatalog.ts";
import history from "../app/src/content/published.json" with { type: "json" };

async function run(action, expect, ...extra) {
  if (
    extra.length ||
    !["init", "catalog", "media", "verify"].includes(action) ||
    (expect !== undefined &&
      (!["catalog", "media"].includes(action) ||
        !/^[a-f0-9]{64}$/.test(expect)))
  ) {
    throw Error("arguments");
  }
  const config = settings();
  const client = new Client({ ...config.database, query_timeout: 60000 });
  const query = client.query.bind(client);
  const store = new LocalStorage(config.media);
  const options = { apply: Boolean(expect), expect };
  await client.connect();
  try {
    await query("select pg_advisory_lock(25040)");
    if (action === "init") return await initialize(query, store);
    const identity = await store.identity();
    const bound = (await query("select storage_id from media_binding")).rows[0];
    if (bound && bound.storage_id !== identity) throw Error("binding");
    if (action === "catalog")
      return await importCatalog(client, publicCatalog(history), options);
    return await syncMedia(query, store, {
      ...options,
      verify: action === "verify",
    });
  } finally {
    await client.end();
  }
}

run(...process.argv.slice(2))
  .then((report) => {
    const { maxRSS, userCPUTime, systemCPUTime } = process.resourceUsage();
    console.log(
      JSON.stringify({ ...report, maxRSS, cpuUs: userCPUTime + systemCPUTime }),
    );
    if (!report.canApply) process.exitCode = 1;
  })
  .catch(() => {
    console.error(
      "Maintenance blocked. Check mode, plan token, migrations, storage identity and integrity.",
    );
    process.exitCode = 1;
  });
