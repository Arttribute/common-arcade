import { NextRequest, NextResponse } from 'next/server'
import { readSession } from '../../../../lib/session'
import { MAX_FILE_UPLOAD_BYTES } from '../../../../lib/upload-policy'

export async function POST(request: NextRequest) {
  if (request.headers.get('origin') !== request.nextUrl.origin)
    return NextResponse.json(
      { detail: 'Invalid request origin.' },
      { status: 403 },
    )
  const session = await readSession()
  if (!session)
    return NextResponse.json(
      { detail: 'Sign in to upload files.' },
      { status: 401 },
    )
  const input = await request.json().catch(() => ({}))
  if (
    !input ||
    typeof input.name !== 'string' ||
    !input.name.trim() ||
    input.name.length > 255 ||
    !Number.isSafeInteger(input.size) ||
    input.size < 1 ||
    input.size > MAX_FILE_UPLOAD_BYTES ||
    (input.agentId !== undefined &&
      (typeof input.agentId !== 'string' || input.agentId.length > 160)) ||
    (input.mimeType !== undefined &&
      (typeof input.mimeType !== 'string' || input.mimeType.length > 200))
  )
    return NextResponse.json(
      { detail: 'Choose a file up to 25 MB.' },
      { status: 400 },
    )
  const base =
    process.env.AGENT_COMMONS_API_URL ?? 'https://api.agentcommons.io'
  const response = await fetch(
    `${base.replace(/\/$/, '')}/v1/files/upload-ticket`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${session.accessToken}`,
        'x-initiator': session.id,
        'x-owner-id': session.id,
      },
      body: JSON.stringify({
        name: input.name,
        size: input.size,
        mimeType: input.mimeType,
        agentId: input.agentId,
      }),
      signal: AbortSignal.timeout(20_000),
    },
  )
  const result = await response.json().catch(() => ({}))
  if (!response.ok)
    return NextResponse.json(result, { status: response.status })
  if (typeof result.data?.ticket !== 'string')
    return NextResponse.json(
      { detail: 'Upload is temporarily unavailable.' },
      { status: 502 },
    )
  const url = new URL(`${base.replace(/\/$/, '')}/v1/files/upload-direct`)
  url.searchParams.set('ticket', result.data.ticket)
  return NextResponse.json(
    { data: { url: url.toString() } },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}
