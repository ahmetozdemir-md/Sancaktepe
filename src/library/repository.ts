import { isSupabaseConfigured, supabase } from '../supabase'
import { portalRpc } from '../access/client'
import { ASSET_TYPES, libraryRow, normalizeRichBlock, parseLibraryRow, validateLibraryEntry, validAssetPath, type LibraryEntry } from './model'

import { validateAsset } from './assetValidation'

export const libraryIsLocal = !isSupabaseConfigured
export const CONFLICT_MESSAGE = 'Bu içerik başka bir oturumda değişti. Düzenlemen korundu; listeyi yenileyip güncel içerikle karşılaştır.'

function db(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('klinik-atlas-library-v1', 1)
    request.onupgradeneeded = () => {
      request.result.createObjectStore('entries', { keyPath: 'id' })
      request.result.createObjectStore('assets')
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(new Error('Bu cihazın içerik deposuna erişilemiyor.'))
  })
}

async function localRead<T>(store: string, key?: string): Promise<T> {
  const database = await db()
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(store, 'readonly')
    const request = key ? transaction.objectStore(store).get(key) : transaction.objectStore(store).getAll()
    let result: T
    request.onsuccess = () => { result = request.result as T }
    transaction.oncomplete = () => { database.close(); resolve(result) }
    transaction.onerror = () => { database.close(); reject(new Error('Yerel içerik okunamadı.')) }
  })
}

async function localAssetWrite(path: string, file?: File): Promise<void> {
  const database = await db()
  return new Promise((resolve, reject) => {
    const transaction = database.transaction('assets', 'readwrite')
    if (file) transaction.objectStore('assets').put(file, path)
    else transaction.objectStore('assets').delete(path)
    transaction.oncomplete = () => { database.close(); resolve() }
    transaction.onerror = () => { database.close(); reject(new Error('Dosya kaydedilemedi. Cihazın depolama alanını kontrol et.')) }
  })
}


export async function listLibraryEntries(admin: boolean): Promise<LibraryEntry[]> {
  if (!supabase) {
    const entries = (await localRead<LibraryEntry[]>('entries')).map((entry): LibraryEntry => ({ ...entry, kind: 'reference' }))
    return admin ? entries : entries.filter((entry) => entry.published && !entry.archivedAt)
  }
  const data = await portalRpc<Record<string, unknown>[]>('portal_library_list', {})
  return data.map(parseLibraryRow)
}

export async function saveLibraryEntry(entry: LibraryEntry): Promise<LibraryEntry> {
  const issues = validateLibraryEntry(entry)
  if (issues.length) throw new Error(issues.join(' '))
  if (!supabase) {
    const database = await db()
    return new Promise((resolve, reject) => {
      const transaction = database.transaction('entries', 'readwrite')
      const store = transaction.objectStore('entries')
      const request = store.get(entry.id)
      let saved: LibraryEntry
      let conflict = false
      request.onsuccess = () => {
        const previous = request.result as LibraryEntry | undefined
        if ((previous?.updatedAt ?? '') !== entry.updatedAt) { conflict = true; transaction.abort(); return }
        const now = new Date().toISOString()
        saved = { ...entry, reviewStatus: entry.published ? 'approved' : entry.reviewStatus ?? 'approved', blocks: entry.blocks.map(normalizeRichBlock), kind: 'reference', createdAt: entry.createdAt || now, updatedAt: now }
        store.put(saved)
      }
      transaction.oncomplete = () => { database.close(); resolve(saved) }
      transaction.onabort = () => { database.close(); reject(new Error(conflict ? CONFLICT_MESSAGE : 'İçerik kaydedilemedi.')) }
      transaction.onerror = () => { database.close(); reject(new Error('İçerik kaydedilemedi. Cihazın depolama alanını kontrol et.')) }
    })
  }
  const data = await portalRpc<Record<string, unknown>>('portal_library_save', { p_entry: libraryRow(entry), p_expected: entry.updatedAt || null })
  return parseLibraryRow(data)
}

export async function uploadLibraryAsset(entryId: string, file: File): Promise<string> {
  await validateAsset(file)
  const path = `${entryId}/${crypto.randomUUID()}.${ASSET_TYPES[file.type]}`
  if (!validAssetPath(path)) throw new Error('Dosya yolu geçersiz.')
  if (!supabase) await localAssetWrite(path, file)
  else {
    const bytes = new Uint8Array(await file.arrayBuffer()); let binary = ''
    for (let offset = 0; offset < bytes.length; offset += 32768) binary += String.fromCharCode(...bytes.subarray(offset, offset + 32768))
    const data = await assetRequest({ action: 'upload', entryId, base64: btoa(binary) })
    if (typeof data.path !== 'string' || !validAssetPath(data.path)) throw new Error('Dosya yolu doğrulanamadı.')
    return data.path
  }
  return path
}

export async function removeNewLibraryAssets(paths: string[]): Promise<void> {
  if (!paths.length) return
  if (!supabase) await Promise.all(paths.map((path) => localAssetWrite(path)))
  // Remote uploads stay private until referenced. Do not delete files after ambiguous network results.

}

export async function getLibraryAssetUrl(path: string): Promise<{ url: string; release: () => void }> {
  if (!validAssetPath(path)) throw new Error('Dosya yolu geçersiz.')
  if (!supabase) {
    const file = await localRead<File | undefined>('assets', path)
    if (!file) throw new Error('Dosya bulunamadı.')
    const url = URL.createObjectURL(file)
    return { url, release: () => URL.revokeObjectURL(url) }
  }
  const data = await assetRequest({ action: 'read', path })
  if (typeof data.url !== 'string') throw new Error('Dosya açılamadı. Yeniden dene.')
  return { url: data.url, release: () => {} }
}

async function assetRequest(body: Record<string, unknown>): Promise<Record<string, unknown>> {
  if (!supabase) throw new Error('Çevrimiçi bağlantı gerekli.')
  const { data, error } = await supabase.functions.invoke('library-assets', { body })
  if (data?.error) throw new Error(String(data.error))
  if (error) {
    if (error.context instanceof Response) {
      const failure = await error.context.json().catch(() => null)
      if (failure?.error) throw new Error(String(failure.error))
    }
    throw new Error('Dosyaya ulaşılamadı. Bağlantını ve oturumunu kontrol et.')
  }
  return data as Record<string, unknown>
}
