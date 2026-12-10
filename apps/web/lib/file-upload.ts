import { sessionFetch } from './session-client'
import { MAX_FILE_UPLOAD_BYTES } from './upload-policy'
export { MAX_FILE_UPLOAD_BYTES } from './upload-policy'

/** Only metadata crosses the web function. The one-use ticket authorizes the
 * bytes directly at Commons without exposing the user's session credentials. */
export async function uploadCommonsFile(
  file: File,
  context: { agentId?: string } = {},
): Promise<{ fileId: string }> {
  if (file.size < 1 || file.size > MAX_FILE_UPLOAD_BYTES)
    throw new Error('Choose a file between 1 byte and 25 MB.')
  const ticketResponse = await sessionFetch('/api/files/upload-ticket', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: file.name,
      mimeType: file.type,
      size: file.size,
      agentId: context.agentId,
    }),
  })
  const ticket = await ticketResponse.json().catch(() => ({}))
  if (!ticketResponse.ok || !ticket.data?.url)
    throw new Error(
      ticket.detail ?? ticket.message ?? 'Could not start the upload.',
    )
  const form = new FormData()
  form.append('files', file)
  const response = await fetch(ticket.data.url, {
    method: 'POST',
    body: form,
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    redirect: 'error',
    signal: AbortSignal.timeout(120_000),
  })
  const result = await response.json().catch(() => ({}))
  if (!response.ok)
    throw new Error(
      result.detail ?? result.message ?? 'Upload failed. Please try again.',
    )
  const uploaded = (result.data ?? result)[0]
  if (!uploaded?.fileId)
    throw new Error('Upload did not return a file reference.')
  return uploaded
}
