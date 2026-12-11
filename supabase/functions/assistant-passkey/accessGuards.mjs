/** Remembered expert sessions may be indefinite; bounded sessions must still be live. */
export function isSessionUnexpired(expiresAt, now = Date.now()) {
  return expiresAt === null || (typeof expiresAt === 'string' && Date.parse(expiresAt) > now)
}

/** Count bytes from the stream itself; Content-Length is optional and cannot be trusted. */
export async function readPasskeyRequest(request, maxBytes = 131_072) {
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) throw new Error('invalid-request')
  if (Number(request.headers.get('content-length') ?? '0') > maxBytes) throw new Error('request-too-large')
  const reader = request.body?.getReader()
  if (!reader) throw new Error('invalid-request')
  const chunks = []
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > maxBytes) { await reader.cancel(); throw new Error('request-too-large') }
      chunks.push(value)
    }
  } finally { reader.releaseLock() }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength }
  let data
  try { data = JSON.parse(new TextDecoder().decode(bytes)) } catch { throw new Error('invalid-request') }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('invalid-request')
  return data
}
