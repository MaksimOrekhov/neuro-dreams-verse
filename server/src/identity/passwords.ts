import { randomBytes } from 'node:crypto'
import { argon2id, hash, verify } from 'argon2'
import { HttpException } from '@nestjs/common'

export const passwordOptions = {
  type: argon2id,
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
} as const
export function limited(): never {
  throw new HttpException('Rate limited', 429)
}

// One local instance, one loopback trust boundary. Never key by a user-supplied
// forwarding header or keep an unbounded map of attempted account names.
export class Budget {
  private remaining = 0
  private reset = 0
  constructor(private readonly capacity: number) {}
  take(now = performance.now()) {
    if (now >= this.reset) {
      this.reset = now + 60000
      this.remaining = this.capacity
    }
    if (this.remaining === 0) limited()
    this.remaining--
  }
}
export class Passwords {
  private active = 0
  private constructor(private readonly dummy: string) {}
  static async create() {
    return new Passwords(await hash(randomBytes(32), passwordOptions))
  }
  private async run<T>(operation: () => Promise<T>) {
    if (this.active >= 2) limited()
    this.active++
    try {
      return await operation()
    } finally {
      this.active--
    }
  }
  encode(value: string) {
    return this.run(() => hash(value, passwordOptions))
  }
  check(value: string, stored?: string) {
    return this.run(() => verify(stored ?? this.dummy, value))
  }
}
