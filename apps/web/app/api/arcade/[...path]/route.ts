import { NextRequest, NextResponse } from 'next/server'
import {
  cookieOptions,
  copilotCredentialLifetimeMs,
  readSession,
  sessionCookie,
} from '../../../../lib/session'
export const maxDuration = 120
async function proxy(
  request: NextRequest,
  context: { params: Promise<{ path: string[] }> },
) {
  if (
    !request.headers.get('authorization') &&
    request.cookies.has(sessionCookie) &&
    !['GET', 'HEAD'].includes(request.method) &&
    request.headers.get('origin') !== request.nextUrl.origin
  )
    return NextResponse.json(
      { detail: 'Invalid request origin.' },
      { status: 403 },
    )
  const path = (await context.params).path.map(encodeURIComponent).join('/')
  const assetContent =
    request.method === 'GET' &&
    /^v1\/studio\/assets\/ast_[a-f0-9]{32}\/content$/.test(path)
  const startsCopilot =
    request.method === 'POST' && /^v1\/projects\/[^/]+\/copilot$/.test(path)
  const session = request.headers.get('authorization')
    ? null
    : await readSession(startsCopilot ? copilotCredentialLifetimeMs : undefined)
  if (startsCopilot && !session && !request.headers.get('authorization'))
    return NextResponse.json(
      {
        detail:
          'Your Commons session could not be renewed. Sign in again to continue.',
      },
      { status: 401 },
    )
  const publicDocument = [
    'openapi.json',
    'asyncapi.json',
    '.well-known/arcade.json',
    '.well-known/jwks.json',
  ].includes(path)
  if (!path.startsWith('v1/') && !(publicDocument && request.method === 'GET'))
    return NextResponse.json({ detail: 'Unknown API route.' }, { status: 404 })
  const headers = new Headers({
    Accept: 'application/json',
    'Content-Type': 'application/json',
  })
  if (request.headers.get('authorization'))
    headers.set('Authorization', request.headers.get('authorization')!)
  else if (session)
    headers.set('Authorization', `Bearer ${session.accessToken}`)
  for (const name of ['If-Match', 'Idempotency-Key']) {
    const value = request.headers.get(name)
    if (value) headers.set(name, value)
  }
  const body = ['GET', 'HEAD'].includes(request.method)
    ? undefined
    : await request.text()
  if (body && Buffer.byteLength(body) > 262144)
    return NextResponse.json(
      { detail: 'Request is too large.' },
      { status: 413 },
    )
  try {
    const response = await fetch(
      `${(process.env.ARCADE_API_URL ?? 'http://localhost:4100').replace(/\/$/, '')}/${path}${request.nextUrl.search}`,
      {
        method: request.method,
        headers,
        body,
        cache: 'no-store',
        redirect: assetContent ? 'manual' : 'error',
        signal: AbortSignal.timeout(110_000),
      },
    )
    let responseBody: BodyInit | null = response.body
    let contentType = response.headers.get('Content-Type') ?? 'application/json'
    const assetRedirect =
      assetContent &&
      response.status === 302 &&
      response.headers.has('Location')
    if (!response.ok && !assetRedirect) {
      // A proxy may label an HTML outage page as JSON. Validate the body too.
      const text = await response.text()
      try {
        JSON.parse(text)
        responseBody = text
      } catch {
        responseBody = JSON.stringify({
          detail: `Arcade is temporarily unavailable (HTTP ${response.status}). Please retry.`,
          retryable: response.status === 429 || response.status >= 500,
        })
      }
      contentType = 'application/json'
    }
    const output = new NextResponse(responseBody, {
      status: response.status,
      headers: {
        'Content-Type': contentType,
        'Cache-Control':
          assetContent && (response.ok || assetRedirect)
            ? response.headers.get('Cache-Control') || 'public, max-age=300'
            : 'no-store',
        ...(assetRedirect
          ? { Location: response.headers.get('Location')! }
          : {}),
        ...(assetContent
          ? {
              'Access-Control-Allow-Origin': '*',
              'Cross-Origin-Resource-Policy': 'cross-origin',
            }
          : {}),
        'X-Content-Type-Options': 'nosniff',
      },
    })
    // An old or revoked Commons token must not poison every Arcade page. The
    // next render should be honestly signed out and offer a fresh sign-in.
    // Only clear the browser session when this proxy supplied its token; an
    // external caller's Authorization header remains entirely caller-owned.
    if (
      response.status === 401 &&
      session &&
      !request.headers.get('authorization')
    )
      output.cookies.set(sessionCookie, '', {
        ...cookieOptions,
        maxAge: 0,
      })
    return output
  } catch {
    return NextResponse.json(
      { detail: 'Arcade is temporarily unavailable. Please retry.' },
      { status: 502 },
    )
  }
}
export {
  proxy as GET,
  proxy as POST,
  proxy as PUT,
  proxy as PATCH,
  proxy as DELETE,
}
