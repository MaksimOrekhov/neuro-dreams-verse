import { Inject, Injectable, UnauthorizedException } from '@nestjs/common'
import { randomUUID, createHash } from 'node:crypto'
import { IdentityService } from '../identity/service'
import type { Operation, Result } from './contract'
import { Conflict, plan, undo, type Patch } from './domain'
import { Store } from './store'

@Injectable()
export class LibraryService {
  constructor(@Inject(IdentityService) private readonly identity: IdentityService) {}
  read(key?: string, expected?: string) {
    return this.identity.withViewer(key, false, async (tx, owner) => {
      if (expected !== undefined && expected !== owner) throw new UnauthorizedException()
      const store = new Store(tx, owner)
      const revision = await store.revision()
      const state = await store.load()
      return {
        revision,
        saved: [...state.saved.keys()],
        bookmarks: [...state.bookmarks.keys()],
        folders: Array.from(state.folders, ([id, folder]) => ({
          id,
          name: folder.name,
          ids: Array.from(state.members.get(id)?.keys() ?? []),
        })),
      }
    })
  }
  apply(key: string | undefined, request: Operation, expected?: string) {
    return this.identity.withViewer(key, true, async (tx, owner) => {
      if (expected !== undefined && expected !== owner) throw new UnauthorizedException()
      const store = new Store(tx, owner)
      const currentRevision = await store.revision()
      const { command, operationId, expectedRevision } = request
      // Zod emits strict objects in schema order. Array order is significant.
      const hash = createHash('sha256').update(JSON.stringify(request)).digest('hex')
      try {
        const prior = await store.receipt(operationId)
        if (prior) {
          if (prior.fingerprint !== hash) throw new Conflict('OPERATION_REUSED')
          return prior.result
        }
        if (expectedRevision !== currentRevision) {
          // A snapshot comparison misses save / remove cycles. Check tombstones too.
          const keys =
            command.type === 'save'
              ? command.ids.map((id) => 's:' + id)
              : command.type === 'bookmark'
                ? ['b:' + command.releaseId]
                : []
          const independent =
            BigInt(expectedRevision) < BigInt(currentRevision) &&
            (command.type === 'undo' ||
              (keys.length > 0 && !(await store.changedSince(keys, expectedRevision))))
          return {
            reason: 'STALE_REVISION' as const,
            currentRevision,
            ...(independent && { independent: true }),
          }
        }
        const next = BigInt(currentRevision) + 1n
        const result: Result = { operationId, revision: currentRevision, changed: false }
        let changes: Patch[],
          inverse: Patch[] = []
        const target = command.type === 'undo' ? command.target : undefined
        const original = target ? await store.receipt(target) : undefined
        if (target) {
          if (!original?.inverse.length) throw new Conflict('NOT_UNDOABLE')
          if (original.consumed) throw new Conflict('ALREADY_UNDONE')
        }
        const state = await store.load(command, original?.inverse)
        if (command.type === 'undo' && original) {
          const applied = undo(state, original.inverse, await store.newer(original))
          changes = applied.changes
          result.undo = applied.report
        } else if (command.type !== 'undo') {
          const folderId = (command.type === 'createFolder' && command.folderId) || randomUUID()
          if (
            command.type === 'createFolder' &&
            command.folderId &&
            (await store.changedSince(['life:' + folderId], '0'))
          )
            throw new Conflict('OPERATION_REUSED')
          const applied = plan(state, command, next, folderId)
          changes = applied.changes
          inverse = applied.inverse
          if (command.type === 'createFolder') result.folderId = folderId
        } else throw new Conflict('NOT_UNDOABLE')
        if (changes.length) {
          if (next > 9223372036854775807n) throw new Conflict('REVISION_LIMIT')
          result.revision = String(next)
          result.changed = true
          const rename = changes.some(
            (p) => p.item.kind === 'folder' && p.value && state.folders.has(p.item.folderId),
          )
          await store.persist(changes, result.revision, rename)
        }
        await store.record(hash, result, inverse, target)
        return result
      } catch (error) {
        if (error instanceof Conflict) return { reason: error.reason, currentRevision }
        throw error
      }
    })
  }
}
