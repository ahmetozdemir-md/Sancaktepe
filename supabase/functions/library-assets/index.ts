import { createClient } from 'npm:@supabase/supabase-js@2.105.1'
import { Buffer } from 'node:buffer'
import { sanitizeContributionImage } from '../library-contributions/images.mjs'

const url = Deno.env.get('SUPABASE_URL')!
const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? Deno.env.get('SUPABASE_SECRET_KEY')!
const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? Deno.env.get('SUPABASE_PUBLISHABLE_KEY')!
const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })
const allowedOrigins = (Deno.env.get('LIBRARY_CONTRIBUTION_ORIGINS') ?? 'https://sancaktepe-kappa.vercel.app').split(',').map(s => s.trim())
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
const pathPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.(png|jpg|webp|pdf)$/i
Deno.serve(async request => {
  const origin = request.headers.get('origin') ?? ''
  if (origin && !allowedOrigins.includes(origin) && !/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin)) return new Response('Forbidden', { status: 403 })
  const headers = { 'Access-Control-Allow-Origin': origin || allowedOrigins[0], 'Access-Control-Allow-Headers': 'authorization,x-client-info,apikey,content-type,x-portal-token', 'Access-Control-Allow-Methods': 'POST,OPTIONS', 'Vary': 'Origin', 'Cache-Control': 'no-store', 'Content-Type': 'application/json', 'X-Content-Type-Options': 'nosniff' }
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers })
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers })
  if (request.method !== 'POST') return reply({ error: 'Geçersiz istek.' }, 405)
  try {
    const reader = request.body?.getReader(); if (!reader) return reply({ error: 'İstek boş.' }, 400)
    const chunks: Uint8Array[] = []; let size = 0
    for (;;) { const { done, value } = await reader.read(); if (done) break; size += value.byteLength; if (size > 1450000) { await reader.cancel(); return reply({ error: 'Dosya en fazla 1 MB olabilir.' }, 413) }; chunks.push(value) }
    const bytes = new Uint8Array(size); let offset = 0; for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length }
    const body = JSON.parse(new TextDecoder().decode(bytes))
    const token = request.headers.get('x-portal-token') || null
    const client = createClient(url, anonKey, { global: { headers: { Authorization: request.headers.get('authorization') ?? `Bearer ${anonKey}` } }, auth: { persistSession: false, autoRefreshToken: false } })
    if (body.action === 'read') {
      if (typeof body.path !== 'string' || !pathPattern.test(body.path)) return reply({ error: 'Geçersiz dosya yolu.' }, 400)
      const access = await client.rpc('portal_library_asset_access', { p_path: body.path, p_token: token })
      if (access.error || access.data !== true) return reply({ error: 'Dosyayı görme yetkin bulunmuyor.' }, 403)
      const signed = await admin.storage.from('portal-library').createSignedUrl(body.path, 600)
      if (signed.error || !signed.data?.signedUrl) return reply({ error: 'Dosya açılamadı.' }, 404)
      return reply({ url: signed.data.signedUrl })
    }
    const permission = await client.rpc('portal_has_permission', { p_permission: 'library', p_token: token })
    if (permission.error || permission.data !== true) return reply({ error: 'Rehber düzenleme yetkisi gerekli.' }, 403)
    if (body.action !== 'upload' || typeof body.entryId !== 'string' || !uuid.test(body.entryId) || typeof body.base64 !== 'string' || body.base64.length > 1398104 || !/^[A-Za-z0-9+/]+={0,2}$/.test(body.base64)) return reply({ error: 'Geçersiz dosya.' }, 400)
    const attempt = await client.rpc('portal_library_upload_gate', { p_token: token })
    if (attempt.error || attempt.data !== true) return reply({ error: 'Saatlik dosya yükleme sınırına ulaşıldı.' }, 429)
    // Bounded re-decoding strips metadata, embedded payloads and trailing bytes. Only pixels are stored.
    const image = sanitizeContributionImage(Buffer.from(body.base64, 'base64'))
    const reserve = await client.rpc('portal_library_reserve_upload', { p_entry_id: body.entryId, p_bytes: image.length, p_token: token })
    if (reserve.error || typeof reserve.data !== 'string') return reply({ error: reserve.error?.message || 'Dosya yükleme sınırına ulaşıldı.' }, 429)
    const uploaded = await admin.storage.from('portal-library').upload(reserve.data, image, { contentType: 'image/png', upsert: false })
    if (uploaded.error) return reply({ error: 'Dosya yüklenemedi. Yeniden dene.' }, 503)
    return reply({ path: reserve.data })
  } catch (error) {
    return reply({ error: error instanceof Error && error.message === 'file-too-large' ? 'Dosya en fazla 1 MB olabilir.' : 'Dosya güvenlik kontrolünden geçemedi.' }, 400)
  }
})
