const TOKEN_KEY = 'portal-personal-session-v1'
let memoryToken = ''

export function getPersonalToken(): string {
  if (typeof localStorage === 'undefined') return memoryToken
  try { return localStorage.getItem(TOKEN_KEY) ?? '' } catch { return memoryToken }
}

export function setPersonalToken(token: string): void {
  memoryToken = token
  if (typeof localStorage === 'undefined') return
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token)
    else localStorage.removeItem(TOKEN_KEY)
  } catch { /* The current browser may not allow persistent storage. */ }
}

/** Keep opaque credentials in headers or POST bodies, never in URL parameters. */
export const personalAccessFetch: typeof fetch = (input, init) => {
  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
  const token = getPersonalToken()
  if (token) headers.set('x-portal-token', token)
  else headers.delete('x-portal-token')
  return fetch(input, { ...init, headers })
}
