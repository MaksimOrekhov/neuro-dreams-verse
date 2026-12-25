import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { Inject, Injectable, UnauthorizedException } from '@nestjs/common'
import { and, eq, gt, lte, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { Pool } from 'pg'
import { loginIdentities as identities, sessions, users } from '../db/schema'
import { lifetime, type Credentials } from './contract'
import { Passwords } from './passwords'

export const digest = (token: string) => createHash('sha256').update(token).digest('hex')
const live = (key: string) =>
  and(eq(sessions.digest, key), gt(sessions.expiresAt, sql`clock_timestamp()`))
const local = (subject: string) =>
  and(eq(identities.provider, 'local'), eq(identities.subject, subject))
type DB = ReturnType<typeof drizzle>
export type Transaction = Parameters<Parameters<DB['transaction']>[0]>[0]

@Injectable()
export class IdentityService {
  private readonly db
  constructor(
    @Inject(Pool) private readonly pool: Pool,
    @Inject(Passwords) private readonly passwords: Passwords,
  ) {
    this.db = drizzle(pool)
  }
  async onApplicationShutdown() {
    await this.pool.end()
  }

  // Serialize only short identity writes, never Argon2 or catalog reads.
  private mutate<T>(work: (tx: Transaction) => Promise<T>) {
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(32001)`)
      return work(tx)
    })
  }
  // Library reads share an owner lock. Writes and revocations take it exclusively.
  // Recheck the cookie after waiting because the original snapshot may be stale.
  private async lockOwner(tx: Transaction, key: string, write: boolean) {
    const [row] = await tx
      .select({ id: users.id })
      .from(users)
      .innerJoin(sessions, eq(sessions.userId, users.id))
      .where(live(key))
      .for(write ? 'update' : 'share', { of: users })
    return row?.id
  }
  async withViewer<T>(
    key: string | undefined,
    write: boolean,
    work: (tx: Transaction, owner: string) => Promise<T>,
  ) {
    if (!key) throw new UnauthorizedException()
    return this.db.transaction(async (tx) => {
      const owner = await this.lockOwner(tx, key, write)
      if (!owner) throw new UnauthorizedException()
      const [confirmed] = await tx.select({ id: sessions.userId }).from(sessions).where(live(key))
      if (confirmed?.id !== owner) throw new UnauthorizedException()
      return work(tx, owner)
    })
  }
  async register(input: Credentials) {
    const subject = input.username.toLowerCase()
    const passwordHash = await this.passwords.encode(input.password)
    await this.mutate(async (tx) => {
      const [existing] = await tx
        .select({ id: identities.userId })
        .from(identities)
        .where(local(subject))
      if (existing) return
      const id = randomUUID()
      // The query builder also names DEFAULT columns outside the role's INSERT grant.
      await tx.execute(sql`insert into users(id) values (${id})`)
      await tx.execute(
        sql`insert into login_identities(provider,subject,user_id,password_hash) values ('local',${subject},${id},${passwordHash})`,
      )
    })
  }
  async login(input: Credentials, previous?: string) {
    const username = input.username.toLowerCase()
    const [account] = await this.db
      .select({
        id: users.id,
        generation: users.generation,
        hash: identities.passwordHash,
        replacing: previous
          ? sql<boolean>`exists(select 1 from sessions where ${live(previous)})`
          : sql<boolean>`false`,
      })
      .from(identities)
      .innerJoin(users, eq(users.id, identities.userId))
      .where(local(username))
    const valid = await this.passwords.check(input.password, account?.hash)
    if (!account || !valid) throw new UnauthorizedException()
    const token = randomBytes(32).toString('base64url')
    await this.mutate(async (tx) => {
      const [unchanged] = await tx
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.id, account.id), eq(users.generation, account.generation)))
      if (!unchanged) throw new UnauthorizedException()
      if (previous && account.replacing) {
        await this.lockOwner(tx, previous, true)
        const replaced = await tx
          .delete(sessions)
          .where(live(previous))
          .returning({ key: sessions.digest })
        if (!replaced.length) throw new UnauthorizedException()
      }
      await tx.delete(sessions).where(lte(sessions.expiresAt, sql`now()`))
      await tx.execute(
        sql`insert into sessions(user_id,digest,expires_at) values (${account.id},${digest(token)},now()+${lifetime}*interval '1 second')`,
      )
    })
    return { username, token }
  }
  async me(key?: string) {
    if (!key) throw new UnauthorizedException()
    const [viewer] = await this.db
      .select({ username: identities.subject, owner: sessions.userId })
      .from(sessions)
      .innerJoin(identities, eq(identities.userId, sessions.userId))
      .where(and(live(key), eq(identities.provider, 'local')))
    if (!viewer) throw new UnauthorizedException()
    return viewer
  }
  async logout(key: string | undefined, all: boolean, expected?: string) {
    if (!key) {
      if (all) throw new UnauthorizedException()
      return
    }
    await this.mutate(async (tx) => {
      const owner = await this.lockOwner(tx, key, true)
      if (expected !== undefined && owner !== expected) throw new UnauthorizedException()
      if (!all) {
        await tx.delete(sessions).where(eq(sessions.digest, key))
        return
      }
      const [session] = await tx.select({ id: sessions.userId }).from(sessions).where(live(key))
      if (!session) throw new UnauthorizedException()
      await tx
        .update(users)
        .set({ generation: sql`${users.generation}+1` })
        .where(eq(users.id, session.id))
      await tx.delete(sessions).where(eq(sessions.userId, session.id))
    })
  }
}
