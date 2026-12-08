import { NextResponse } from 'next/server'
import {
  cookieOptions,
  readSession,
  sessionCookie,
  SessionUnavailable,
} from '../../../../lib/session'
import {
  copilotCredentialLifetimeMs,
  sessionRefreshMarginMs,
} from '../../../../lib/auth-policy'
export async function GET(request: Request) {
  try {
    const requested = request
      ? Number(new URL(request.url).searchParams.get('minimumLifetimeMs') || 0)
      : 0
    const minimum = Number.isFinite(requested)
      ? Math.max(30_000, Math.min(copilotCredentialLifetimeMs, requested))
      : 30_000
    const session = await readSession(minimum + sessionRefreshMarginMs)
    const response = NextResponse.json(
      session
        ? {
            user: { id: session.id, name: session.name },
            expiresAt: session.expiresAt,
          }
        : { user: null },
      { headers: { 'Cache-Control': 'no-store' } },
    )
    if (!session)
      response.cookies.set(sessionCookie, '', { ...cookieOptions, maxAge: 0 })
    return response
  } catch (error) {
    if (!(error instanceof SessionUnavailable)) throw error
    return NextResponse.json(
      { user: error.user, retryable: true, detail: error.message },
      {
        status: 503,
        headers: { 'Cache-Control': 'no-store', 'Retry-After': '5' },
      },
    )
  }
}
