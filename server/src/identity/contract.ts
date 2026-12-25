import { z } from 'zod'
const username = z.string().regex(/^[A-Za-z0-9_]{3,32}$/)
export const credentials = z.strictObject({
  username,
  password: z
    .string()
    .min(15)
    .max(128)
    .refine(
      (value) =>
        Buffer.byteLength(value) <= 256 &&
        !value.includes('\0') &&
        Buffer.from(value).toString() === value,
    ),
})
export type Credentials = z.infer<typeof credentials>
export const empty = z.strictObject({})
export const viewer = z.strictObject({ username })
export const paths = {
  register: '/api/v1/auth/register',
  login: '/api/v1/auth/login',
  me: '/api/v1/me',
  logout: '/api/v1/auth/logout',
  logoutAll: '/api/v1/auth/logout-all',
} as const
export const csrfHeader = 'X-NDV-Request'
export const lifetime = 12 * 60 * 60
export const cookieName = 'ndv_viewer'
