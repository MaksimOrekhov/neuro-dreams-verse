// A read-only MVCC statement. Only pseudonymous keys, clocks and digests leave PostgreSQL.
// The ledger and tombstones are append-only for the supported library protocol.
import assert from "node:assert/strict";
import { createReadStream } from "node:fs";
import { rm, rename, open } from "node:fs/promises";
import { createInterface } from "node:readline";
import { transfer } from "./deploy-index.mjs";
import { fileHash } from "./deploy-release.mjs";

const query = `
begin read only;
set local lock_timeout='2s';
set local statement_timeout='60s';
set local timezone='UTC';
with receipts as (
 select r.*, result->>'changed'='true' as changed
 from library_receipts r
), changed as (
 select owner,revision,row_number() over(partition by owner order by revision) as ordinal,
 operation_id from receipts where changed
), heads as (
 select u.id owner,coalesce(l.revision,0) rev,u.generation,u.created_at,
 coalesce(t.last,0) last_revision
 from users u left join libraries l on u.id=l.owner
 left join (select owner,max(revision) as last from changed group by owner) t on t.owner=u.id
), live as (
 select owner,'s:'||work_id entity, row(rank)::text val from saved_works
 union all select owner,'b:'||release_id,row(rank)::text from release_bookmarks
 union all select owner,'f:'||folder_id,row(rank,name)::text from library_folders
 union all select owner,'m:'||folder_id||':'||work_id,row(rank)::text from folder_members
), mutations as (
 select r.owner,r.revision,
 case item->>'kind'
 when 'saved' then 's:'||(item->>'workId')
 when 'bookmark' then 'b:'||(item->>'releaseId')
 when 'folder' then 'f:'||(item->>'folderId')
 when 'member' then 'm:'||(item->>'folderId')||':'||(item->>'workId') end entity,
 case when (item->>'kind')='folder' and patch ? 'value' and r.undo_of is null then null
 when r.undo_of is null then not(patch ? 'value') else patch ? 'value' end present
 from receipts r left join receipts orig on orig.owner=r.owner and orig.operation_id=r.undo_of
 cross join lateral jsonb_array_elements(coalesce(orig.inverse,r.inverse)) patch
 cross join lateral (select patch->'item' item) ref
 where r.changed and (r.undo_of is null or (r.result->'undo'->'restored') @> jsonb_build_array(item))
), recent as (
 select distinct on (owner,entity) owner,entity,revision,present
 from mutations order by owner,entity,revision desc
), expected as (
 -- Both rename and delete carry the previous folder in the inverse.
 -- Only delete advances life at that revision. Resolve this after
 -- selecting the latest mutation: life is not a historical clock.
 select m.owner,m.entity,m.revision,
 case when m.entity like 'f:%' then
   case when life.revision <= m.revision then
     coalesce(m.present,life.revision < m.revision)
   end
 else m.present end present
 from recent m left join library_versions life
 on m.entity like 'f:%' and life.owner=m.owner
 and life.entity='life:'||substr(m.entity,3)
), checks as (
 select h.owner,'0' kind,'' entity,rev clock,generation gen,created_at::text val,
 rev=last_revision as valid from heads h
 union all
 select user_id,'1',provider,0,0,i::text,true from login_identities i
 union all
 select r.owner,'2',r.operation_id::text,r.revision,0,r::text,
 r.revision<=h.rev and r.result->>'operationId'=r.operation_id::text and
 r.result->>'revision'=r.revision::text and jsonb_typeof(r.result->'changed')='boolean'
 and (not r.changed or c.ordinal=r.revision)
 and (case when r.undo_of is null then r.changed=(jsonb_array_length(r.inverse)>0)
 else orig.revision<=r.revision and jsonb_array_length(orig.inverse)>0 and
 r.changed=(jsonb_array_length(r.result->'undo'->'restored')>0) end)
 from receipts r left join heads h using(owner)
 left join changed c using(owner,operation_id)
 left join receipts orig on orig.owner=r.owner and orig.operation_id=r.undo_of
 union all
 select owner,'3',entity,v.revision,0,coalesce(l.val,'deleted'),
 v.revision<=h.rev and
 (entity like 'life:%' or entity like 'contents:%' or
 (v.revision=m.revision and m.present=(l.val is not null)))
 from library_versions v full join live l using(owner,entity)
 full join expected m using(owner,entity) left join heads h using(owner)
)
select encode(sha256(convert_to(owner::text,'UTF8')),'hex') as account,kind,
 encode(sha256(convert_to(entity,'UTF8')),'hex') as token,clock,gen,
 encode(sha256(convert_to(val,'UTF8')),'hex'),valid is true
 from checks order by 1,2,3;
select 'END';commit;`;

const limit = 256 * 1024 * 1024;
const bad = () => {
  throw Error("Library integrity failure");
};
async function* records(path) {
  const stream = createReadStream(path);
  const lines = createInterface({ input: stream, crlfDelay: Infinity });
  let last = "",
    account,
    done = false;
  try {
    for await (const line of lines) {
      if (done) bad();
      if (line === "END") {
        done = true;
        continue;
      }
      if (
        !/^[a-f0-9]{64}\|[0-3]\|[a-f0-9]{64}\|\d{1,19}\|\d{1,10}\|[a-f0-9]{64}\|t$/.test(
          line,
        )
      )
        bad();
      const [owner, kind, entity, c, g, value] = line.split("|");
      const key = owner + kind + entity;
      if (key <= last || (owner !== account && kind !== "0")) bad();
      last = key;
      account = owner;
      yield {
        owner,
        key,
        kind,
        clock: BigInt(c),
        generation: Number(g),
        value,
      };
    }
    if (!done) bad();
  } finally {
    lines.close();
    stream.destroy();
  }
}
export async function compareProof(before, after) {
  const prior = before ? records(before) : null;
  let old = (await prior?.next())?.value,
    floor = 0n;
  try {
    for await (const now of records(after)) {
      if (old && old.key < now.key) bad();
      const same = old?.key === now.key;
      if (now.kind === "0") floor = same ? old.clock : 0n;
      if (!same) {
        if (now.kind === "3" && now.clock <= floor) bad();
        continue;
      }
      if (now.clock < old.clock || now.generation < old.generation) bad();
      // Only a new receipted revision of this entity permits a value change.
      const advanced = now.kind === "3" && now.clock > floor;
      if (
        !advanced &&
        (now.value !== old.value ||
          (now.kind !== "0" && now.clock !== old.clock))
      )
        bad();
      old = (await prior.next()).value;
    }
    if (old) bad();
  } finally {
    await prior?.return();
  }
}

export function libraryGuard(dir, docker, db) {
  const path = dir + "/rollback.proof",
    tmp = path + ".next";
  async function check(proof) {
    if (proof) {
      assert.ok(
        proof.version === 1 && proof.digest === (await fileHash(path)),
        "Untrusted library checkpoint",
      );
    }
    await rm(tmp + ".partial", { force: true });
    try {
      await docker(
        [
          "exec",
          db,
          "psql",
          "-XqAt",
          "-v",
          "ON_ERROR_STOP=1",
          "-d",
          "ndv",
          "-c",
          query,
        ],
        (stream) => transfer(stream, tmp, limit),
      );
      await compareProof(proof ? path : null, tmp);
      if (proof) return;
      const digest = await fileHash(tmp);
      await rename(tmp, path);
      const parent = await open(dir, "r");
      try {
        await parent.sync();
      } finally {
        await parent.close();
      }
      return { version: 1, digest };
    } finally {
      await rm(tmp, { force: true });
    }
  }
  return check;
}
