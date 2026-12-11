import { safeStorageGetItem, safeStorageSetItem, safeStorageRemoveItem } from '../browserStorage'

const TOKEN_KEY = 'portal-personal-session-v1'

export function getPersonalToken(): string {
  return safeStorageGetItem(TOKEN_KEY) ?? ''
}

export function setPersonalToken(token: string): void {
  if (token) safeStorageSetItem(TOKEN_KEY, token)
  else safeStorageRemoveItem(TOKEN_KEY)
}

/** Keep opaque credentials in headers or POST bodies, never in URL parameters. */
export const personalAccessFetch: typeof fetch = (input, init) => {
  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
  const token = getPersonalToken()
  if (token) headers.set('x-portal-token', token)
  else headers.delete('x-portal-token')
  return fetch(input, { ...init, headers })
}
