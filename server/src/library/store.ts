import { sql, type SQL } from 'drizzle-orm'
import type { Transaction } from '../identity/service'
import type { Command, Result } from './contract'
import { Conflict, clocks, key, type Patch, type State } from './domain'

const json = (value: unknown) => sql`${JSON.stringify(value)}::jsonb`
const list = (value: unknown[]) => sql`select jsonb_array_elements_text(${json(value)})`
type Receipt = {
  revision: string
  fingerprint: string
  result: Result
  inverse: Patch[]
  consumed: boolean
}

// Every query receives the owner from the locked session. JSON recordsets keep
// statement count and parameter count independent of the number of items.
export class Store {
  constructor(
    private readonly tx: Transaction,
    private readonly owner: string,
  ) {}
  private async rows<T>(statement: SQL) {
    return (await this.tx.execute(statement)).rows as T[]
  }
  async revision() {
    const [row] = await this.rows<{ revision: string }>(
      sql`select revision from libraries where owner=${this.owner}`,
    )
    return row?.revision ?? '0'
  }
  async receipt(id: string) {
    const [row] = await this.rows<Receipt>(sql`select revision,fingerprint,result,inverse,
 exists(select from library_receipts where owner=${this.owner} and undo_of=${id}) as consumed
 from library_receipts where owner=${this.owner} and operation_id=${id}`)
    return row
  }
  async changedSince(keys: string[], revision: string) {
    return (
      (
        await this.rows(
          sql`select 1 from library_versions where owner=${this.owner} and revision>${revision} and entity in (${list(keys)}) limit 1`,
        )
      ).length > 0
    )
  }
  async newer(receipt: Receipt) {
    const keys = receipt.inverse.flatMap((p) => [key(p.item), ...(p.guards ?? [])])
    const rows = await this.rows<{ entity: string }>(sql`select entity from library_versions
 where owner=${this.owner} and revision>${receipt.revision} and entity in (${list(keys)})`)
    return new Set(rows.map((r) => r.entity))
  }
  async load(c?: Command, inverse: Patch[] = []): Promise<State> {
    const owner = this.owner
    const ids =
      c && 'ids' in c
        ? (c.ids ?? [])
        : inverse.flatMap(({ item }) => (item.kind === 'saved' ? [item.workId] : []))
    const workFilter = sql`work_id in (select jsonb_array_elements_text(${json(ids)})::bigint)`
    const s: State = {
      saved: new Map(),
      bookmarks: new Map(),
      folders: new Map(),
      members: new Map(),
    }
    if (!c || ids.length) {
      const rows = await this.rows<{ work_id: string; rank: string }>(
        sql`select work_id,rank from saved_works where owner=${owner} ${c ? sql`and ${workFilter}` : sql.empty()} order by rank`,
      )
      for (const r of rows) s.saved.set(Number(r.work_id), { rank: r.rank })
    }
    if (!c || 'releaseId' in c) {
      const rows = await this.rows<{ release_id: string; rank: string }>(
        sql`select release_id,rank from release_bookmarks where owner=${owner} ${c ? sql`and release_id=${c.releaseId}` : sql.empty()} order by rank`,
      )
      for (const r of rows) s.bookmarks.set(r.release_id, { rank: r.rank })
    }
    if (c && 'releaseId' in c && !s.bookmarks.has(c.releaseId)) {
      if (!(await this.rows(sql`select id from releases where id=${c.releaseId}`)).length)
        throw new Conflict('UNKNOWN_RELEASE')
    }
    if (c && 'ids' in c) {
      const missing = ids.filter((id) => !s.saved.has(id))
      if (missing.length) {
        const known = await this.rows(
          sql`select id from works where id in (select jsonb_array_elements_text(${json(missing)})::bigint)`,
        )
        if (known.length !== missing.length) throw new Conflict('UNKNOWN_WORK')
      }
    }
    if (c && ('releaseId' in c || c.type === 'save')) return s
    if (c?.type !== 'unsave') {
      const rows = await this.rows<{ folder_id: string; name: string; rank: string }>(
        sql`select folder_id,name,rank from library_folders where owner=${owner} order by rank`,
      )
      for (const r of rows) s.folders.set(r.folder_id, { rank: r.rank, name: r.name })
    }
    if (!c || c.type === 'deleteFolder' || ids.length) {
      const filter = !c
        ? sql.empty()
        : c.type === 'deleteFolder'
          ? sql`and folder_id=${c.folderId}`
          : sql`and ${workFilter}`
      const rows = await this.rows<{ folder_id: string; work_id: string; rank: string }>(
        sql`select folder_id,work_id,rank from folder_members where owner=${owner} ${filter} order by folder_id,rank`,
      )
      for (const r of rows) {
        const members = s.members.get(r.folder_id) ?? new Map()
        members.set(Number(r.work_id), { rank: r.rank })
        s.members.set(r.folder_id, members)
      }
    }
    return s
  }
  async persist(changes: Patch[], revision: string, rename: boolean) {
    const owner = this.owner
    const run = (statement: SQL) => this.tx.execute(statement)
    for (const { item, value } of changes) {
      if (item.kind === 'folder') {
        if (!value)
          await run(
            sql`delete from library_folders where owner=${owner} and folder_id=${item.folderId}`,
          )
        else if (rename)
          await run(
            sql`update library_folders set name=${value.name} where owner=${owner} and folder_id=${item.folderId}`,
          )
        else
          await run(
            sql`insert into library_folders(owner,folder_id,name,rank) values(${owner},${item.folderId},${value.name},${value.rank})`,
          )
      }
      if (item.kind === 'bookmark') {
        if (!value)
          await run(
            sql`delete from release_bookmarks where owner=${owner} and release_id=${item.releaseId}`,
          )
        else
          await run(
            sql`insert into release_bookmarks(owner,release_id,rank) values(${owner},${item.releaseId},${value.rank})`,
          )
      }
    }
    for (const add of [false, true]) {
      const works = [],
        members = []
      for (const { item, value } of changes) {
        if (Boolean(value) !== add) continue
        if (item.kind === 'saved') works.push({ id: item.workId, rank: value?.rank })
        if (item.kind === 'member')
          members.push({ folder: item.folderId, id: item.workId, rank: value?.rank })
      }
      if (works.length) {
        const rows = sql`jsonb_to_recordset(${json(works)}) as r(id bigint,rank numeric)`
        await run(
          add
            ? sql`insert into saved_works(owner,work_id,rank) select ${owner},id,rank from ${rows}`
            : sql`delete from saved_works using ${rows} where owner=${owner} and work_id=r.id`,
        )
      }
      if (members.length) {
        const rows = sql`jsonb_to_recordset(${json(members)}) as r(folder uuid,id bigint,rank numeric)`
        await run(
          add
            ? sql`insert into folder_members(owner,folder_id,work_id,rank) select ${owner},folder,id,rank from ${rows}`
            : sql`delete from folder_members using ${rows} where owner=${owner} and folder_id=r.folder and work_id=r.id`,
        )
      }
    }
    await run(sql`insert into library_versions(owner,entity,revision)
 select ${owner},jsonb_array_elements_text(${json(clocks(changes, rename))}),${revision}
 on conflict(owner,entity) do update set revision=excluded.revision`)
    await run(sql`insert into libraries(owner,revision) values(${owner},${revision})
 on conflict(owner) do update set revision=excluded.revision`)
  }
  async record(fingerprint: string, result: Result, inverse: Patch[], target?: string) {
    await this.tx
      .execute(sql`insert into library_receipts(owner,operation_id,fingerprint,revision,result,inverse,undo_of)
 values(${this.owner},${result.operationId},${fingerprint},${result.revision},${json(result)},${json(inverse)},${target ?? null})`)
  }
}
