import type { Readable } from 'node:stream'

export type ObjectInfo = { sha256: string; bytes: number }
export type Staged = { commit(): Promise<boolean>; abort(): Promise<void> }
export type Candidate = { kind: 'object' | 'stage'; key: string; stamp: string; modified: number }

export interface Reader {
  identity(): Promise<string>
  // Always verify before sending headers. The caller must consume or destroy the stream.
  read(file: ObjectInfo, signal?: AbortSignal): Promise<Readable>
  verify(file: ObjectInfo, signal?: AbortSignal): Promise<void>
  stat(key: string): Promise<{ bytes: number } | undefined>
}
export interface Storage extends Reader {
  initialize(options?: { adopt?: boolean }): Promise<string>
  stage(file: ObjectInfo, input: Readable): Promise<Staged>
  inventory(): AsyncIterable<Candidate>
  remove(candidate: Candidate, expectedIdentity: string): Promise<void>
}
export async function assertIdentity(store: Reader, expected: string) {
  if ((await store.identity()) !== expected) throw Error('storage_mismatch')
}
export class Missing extends Error {}
export class IntegrityError extends Error {}
export const maxBytes = 64 * 1024 * 1024
export function validateKey(key: string) {
  if (typeof key !== 'string' || !/^[a-f0-9]{64}$/.test(key)) throw new IntegrityError()
}
