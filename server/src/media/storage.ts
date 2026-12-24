import type { Readable } from 'node:stream'

export type ObjectInfo = { sha256: string; bytes: number }
export type Staged = { commit(): Promise<boolean>; abort(): Promise<void> }
export type Candidate = { kind: 'object' | 'stage'; key: string; stamp: string; modified: number }

export interface Reader {
  // Always verify before sending headers. The caller must consume or destroy the stream.
  read(file: ObjectInfo, signal?: AbortSignal): Promise<Readable>
  verify(file: ObjectInfo, signal?: AbortSignal): Promise<void>
  stat(key: string): Promise<{ bytes: number } | undefined>
}
export interface Storage extends Reader {
  stage(file: ObjectInfo, input: Readable): Promise<Staged>
  inventory(): AsyncIterable<Candidate>
  remove(candidate: Candidate): Promise<void>
}
export class Missing extends Error {}
export class IntegrityError extends Error {}
export const maxBytes = 64 * 1024 * 1024
export function validateKey(key: string) {
  if (typeof key !== 'string' || !/^[a-f0-9]{64}$/.test(key)) throw new IntegrityError()
}
