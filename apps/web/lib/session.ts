import { EncryptJWT, jwtDecrypt } from 'jose'
import { cookies } from 'next/headers'
export { copilotCredentialLifetimeMs } from './auth-policy'

export const sessionCookie = 'commons-arcade-session'
export const cookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax' as const,
  path: '/',
}
export const issuer = () =>
  (
    process.env.COMMONS_IDENTITY_ISSUER ??
    'https://auth.agentcommons.io/api/auth'
  ).replace(/\/$/, '')
export type ArcadeSession = {
  accessToken: string
  refreshToken?: string
  expiresAt: number
  id: string
  name: string
}
async function secret() {
  if (
    !process.env.ARCADE_SESSION_SECRET ||
    process.env.ARCADE_SESSION_SECRET.length < 32
  )
    throw new Error('Arcade sign-in is not configured.')
  return new Uint8Array(
    await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(process.env.ARCADE_SESSION_SECRET),
    ),
  )
}
export async function seal(data: Record<string, unknown>, ttl = '7d') {
  return new EncryptJWT(data)
    .setProtectedHeader({ alg: 'dir', enc: 'A256GCM' })
    .setIssuedAt()
    .setExpirationTime(ttl)
    .encrypt(await secret())
}
export async function unseal<T>(value: string): Promise<T> {
  return (await jwtDecrypt(value, await secret())).payload as T
}
// Copilot keeps the submitted credential for its ten-minute worker lifetime.
// Refresh before dispatch, while the encrypted browser session can renew it.
export class SessionUnavailable extends Error {
  constructor(readonly user?: { id: string; name: string }) {
    super(
      'Commons is temporarily unavailable. Your login has been kept. Please retry shortly.',
    )
    this.name = 'SessionUnavailable'
  }
}
class EndedGrant extends Error {}
const renewals = new Map<string, Promise<ArcadeSession>>()

async function renew(session: ArcadeSession) {
  const key = session.refreshToken!
  let pending = renewals.get(key)
  if (!pending) {
    pending = exchange(
      new URLSearchParams({ grant_type: 'refresh_token', refresh_token: key }),
    ).then((token) => ({
      ...session,
      accessToken: token.access_token,
      refreshToken: token.refresh_token ?? session.refreshToken,
      expiresAt: Date.now() + token.expires_in * 1000,
    }))
    renewals.set(key, pending)
    // Browser coordination handles different serverless instances; this also
    // coalesces overlapping requests within one instance. Never log this map.
    void pending.then(
      () => {
        setTimeout(() => renewals.delete(key), 3000).unref?.()
      },
      () => renewals.delete(key),
    )
  }
  return pending
}

export async function readSession(
  minimumLifetimeMs = 30_000,
): Promise<ArcadeSession | null> {
  const jar = await cookies(),
    value = jar.get(sessionCookie)?.value
  if (!value) return null
  let session: ArcadeSession
  try {
    session = await unseal<ArcadeSession>(value)
  } catch (error) {
    if (
      error &&
      typeof error === 'object' &&
      'code' in error &&
      [
        'ERR_JWT_EXPIRED',
        'ERR_JWE_INVALID',
        'ERR_JWT_CLAIM_VALIDATION_FAILED',
      ].includes(String(error.code))
    )
      return null
    throw new SessionUnavailable()
  }
  if (
    typeof session.id !== 'string' ||
    typeof session.name !== 'string' ||
    typeof session.accessToken !== 'string' ||
    !Number.isFinite(session.expiresAt)
  )
    return null
  try {
    if (session.expiresAt < Date.now() + minimumLifetimeMs) {
      if (!session.refreshToken) return null
      session = await renew(session)
      jar.set(sessionCookie, await seal(session), {
        ...cookieOptions,
        maxAge: 7 * 86400,
      })
    }
    if (session.expiresAt < Date.now() + minimumLifetimeMs)
      throw new SessionUnavailable({ id: session.id, name: session.name })
    return session
  } catch (error) {
    if (error instanceof EndedGrant) return null
    throw new SessionUnavailable({ id: session.id, name: session.name })
  }
}
export async function exchange(body: URLSearchParams): Promise<{
  access_token: string
  refresh_token?: string
  expires_in: number
}> {
  body.set('client_id', process.env.COMMONS_IDENTITY_CLIENT_ID ?? '')
  body.set('client_secret', process.env.COMMONS_IDENTITY_CLIENT_SECRET ?? '')
  // RFC 8707 resource indicator. Commons only mints a signed platform JWT when
  // the token request names the audience; without it the grant returns an
  // opaque token that no downstream service can verify offline. The value must
  // be sent on every grant, including refreshes, or the session silently
  // degrades to an unverifiable credential after fifteen minutes.
  body.set(
    'resource',
    process.env.COMMONS_IDENTITY_AUDIENCE ?? 'commons-platform',
  )
  const response = await fetch(`${issuer()}/oauth2/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  })
  const result = await response.json()
  if (!response.ok) {
    if (result.error === 'invalid_grant') throw new EndedGrant()
    throw new SessionUnavailable()
  }
  if (
    typeof result.access_token !== 'string' ||
    !Number.isFinite(result.expires_in) ||
    result.expires_in <= 0
  )
    throw new SessionUnavailable()
  return result
}
