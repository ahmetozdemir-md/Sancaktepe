import { supabase } from '../supabase'
import { getPersonalToken, setPersonalToken } from './sessionToken'
import { collectProvisionBatches } from './provisionBatches'

export { getPersonalToken, setPersonalToken } from './sessionToken'
export type Permission = 'full' | 'library' | 'daily' | 'duty'
export interface AccountPermissions { full: boolean; library: boolean; daily: boolean; duty: boolean }
export interface PersonalActor {
  id: string
  name: string
  is_admin: boolean
  permissions: AccountPermissions
  must_change_password: boolean
}
export interface PersonalAccount {
  id: string
  name: string
  permissions: AccountPermissions
  enabled: boolean
  must_change_password: boolean
  temporary_expires_at: string | null
  last_login_at: string | null
  created_at: string
}
export interface TemporaryCredential { id: string; name: string; temporaryPin: string }
export interface ProvisionedAccounts { accounts: PersonalAccount[]; credentials: TemporaryCredential[]; incomplete: boolean }
export interface PersonalLogin { token: string; actor: PersonalActor }
export interface PortalSavedState<T = Record<string, unknown>> { payload: T; updatedAt: string }

export class PersonalAccessError extends Error {
  readonly code: string
  constructor(message: string, code = 'access_error') { super(message); this.name = 'PersonalAccessError'; this.code = code }
}

function client() {
  if (!supabase) throw new PersonalAccessError('Çevrimiçi bağlantı yapılandırılmamış.')
  return supabase
}

export async function portalRpc<T = unknown>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await client().rpc(name, { ...args, p_token: getPersonalToken() || null })
  if (error) throw new PersonalAccessError(error.message || 'İşlem tamamlanamadı.', error.code)
  return data as T
}

export async function getPersonalActor(): Promise<PersonalActor | null> {
  return portalRpc<PersonalActor | null>('portal_actor')
}

export async function loginDirectory(): Promise<Array<{ id: string; name: string }>> {
  const { data, error } = await client().rpc('portal_login_directory')
  if (error) throw new PersonalAccessError('Asistan listesi yüklenemedi.', error.code)
  return (data ?? []) as Array<{ id: string; name: string }>
}

export async function loginPersonal(id: string, pin: string): Promise<PersonalLogin> {
  if (!/^\d{4}$/.test(pin)) throw new PersonalAccessError('Şifre tam 4 rakam olmalı.', 'invalid_pin')
  // Never let a remembered admin JWT override the chosen personal identity.
  setPersonalToken('')
  await client().auth.signOut({ scope: 'local' })
  const { data, error } = await client().functions.invoke('personal-access', { body: { accountId: id, pin } })
  let result = data as { token?: string; actor?: PersonalActor; error?: string; message?: string } | null
  if (error && 'context' in error && error.context instanceof Response) {
    try { result = await error.context.json() } catch { /* Keep the generic connection error. */ }
  }
  if (error || !result?.token || !result.actor) {
    throw new PersonalAccessError(result?.message || 'Giriş yapılamadı. Bağlantını ve şifreni kontrol et.', result?.error || 'login_failed')
  }
  setPersonalToken(result.token)
  return { token: result.token, actor: result.actor }
}

export async function changePersonalPin(newPin: string): Promise<PersonalLogin> {
  if (!/^\d{4}$/.test(newPin)) throw new PersonalAccessError('Yeni şifre tam 4 rakam olmalı.', 'invalid_pin')
  const result = await portalRpc<PersonalLogin>('portal_change_pin', { p_new_pin: newPin })
  setPersonalToken(result.token)
  return result
}

export async function logoutPersonal(): Promise<void> {
  const token = getPersonalToken()
  try {
    if (token) await client().rpc('portal_logout', { p_token: token })
  } finally {
    if (getPersonalToken() === token) setPersonalToken('')
  }
}

export function listPersonalAccounts(): Promise<PersonalAccount[]> { return portalRpc('portal_list_accounts') }
export async function provisionPersonalAccounts(): Promise<ProvisionedAccounts> {
  // Bcrypt work is bounded on the server so every batch fits the API timeout.
  return collectProvisionBatches<PersonalAccount, TemporaryCredential>(() => portalRpc('portal_provision_accounts'))
}
export function setAccountPermissions(id: string, permissions: AccountPermissions): Promise<PersonalAccount> {
  return portalRpc('portal_set_permissions', { p_account_id: id, p_permissions: permissions })
}
export function resetAccountPin(id: string): Promise<TemporaryCredential> { return portalRpc('portal_reset_pin', { p_account_id: id }) }
export function savePortalState<T>(payload: T, expectedRevision: string | null, source = 'manual'): Promise<PortalSavedState<T>> {
  return portalRpc('portal_save_state', { p_payload: payload, p_expected_revision: expectedRevision, p_source: source })
}
export function hasPermission(actor: PersonalActor | null, permission: Permission): boolean {
  return Boolean(actor && !actor.must_change_password && (actor.is_admin || actor.permissions.full || actor.permissions[permission]))
}
