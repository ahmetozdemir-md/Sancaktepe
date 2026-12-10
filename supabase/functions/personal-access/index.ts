import { createClient } from 'npm:@supabase/supabase-js@2.105.1'

const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? Deno.env.get('SUPABASE_SECRET_KEY')
const url = Deno.env.get('SUPABASE_URL')
if (!serviceKey || !url) throw new Error('Missing server configuration')
const admin = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } })
const origins = (Deno.env.get('PERSONAL_ACCESS_ORIGINS') ?? Deno.env.get('LIBRARY_CONTRIBUTION_ORIGINS') ?? 'https://sancaktepe-kappa.vercel.app').split(',').map(value => value.trim())

function headers(origin: string): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Headers': 'authorization,x-client-info,apikey,content-type,x-portal-token',
    'Access-Control-Allow-Methods': 'POST,OPTIONS',
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Vary': 'Origin',
  }
}
function reply(origin: string, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: headers(origin) })
}

async function readBody(request: Request): Promise<{ accountId: string; pin: string }> {
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) throw new Error('invalid')
  const reader = request.body?.getReader()
  if (!reader) throw new Error('invalid')
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > 2048) { await reader.cancel(); throw new Error('invalid') }
    chunks.push(value)
  }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength }
  const data = JSON.parse(new TextDecoder().decode(bytes))
  if (!data || typeof data.accountId !== 'string' || data.accountId.length < 1 || data.accountId.length > 200
    || typeof data.pin !== 'string' || !/^\d{4}$/.test(data.pin)) throw new Error('invalid')
  return { accountId: data.accountId, pin: data.pin }
}

Deno.serve(async request => {
  const origin = request.headers.get('origin') ?? ''
  if (!origins.includes(origin)) return new Response('Forbidden', { status: 403, headers: { 'Cache-Control': 'no-store' } })
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: headers(origin) })
  if (request.method !== 'POST') return reply(origin, { error: 'method_not_allowed' }, 405)
  try {
    const body = await readBody(request)
    // The address is derived here, never from a client-supplied RPC/body field. Account and
    // global database limits remain effective even when clients vary their network address.
    const forwarded = request.headers.get('x-forwarded-for')?.split(',').map(value => value.trim()).filter(Boolean)
    const address = request.headers.get('x-real-ip') || forwarded?.at(-1) || 'unknown'
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${serviceKey}:personal-login:${address}`))
    const ipHash = Array.from(new Uint8Array(hash), value => value.toString(16).padStart(2, '0')).join('')
    const { data, error } = await admin.rpc('portal_pin_login', { p_account_id: body.accountId, p_pin: body.pin, p_ip_hash: ipHash })
    if (error) return reply(origin, { error: 'server_unavailable', message: 'Giriş servisine ulaşılamadı. Yeniden dene.' }, 503)
    return reply(origin, data, data?.error === 'rate_limited' ? 429 : data?.error ? 401 : 200)
  } catch {
    return reply(origin, { error: 'invalid_request', message: 'Giriş bilgileri geçersiz.' }, 400)
  }
})
