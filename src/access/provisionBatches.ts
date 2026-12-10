export interface ProvisionBatch<Account, Credential> {
  accounts: Account[]
  credentials: Credential[]
  hasMore: boolean
}

export async function collectProvisionBatches<Account, Credential>(
  request: () => Promise<ProvisionBatch<Account, Credential>>,
): Promise<{ accounts: Account[]; credentials: Credential[]; incomplete: boolean }> {
  let accounts: Account[] = []
  const credentials: Credential[] = []
  // Keep one-time PINs from completed requests when a later batch fails.
  for (let batch = 0; batch < 100; batch += 1) {
    try {
      const result = await request()
      accounts = result.accounts
      credentials.push(...result.credentials)
      if (!result.hasMore) return { accounts, credentials, incomplete: false }
      if (!result.credentials.length) return { accounts, credentials, incomplete: true }
    } catch (error) {
      if (!credentials.length) throw error
      return { accounts, credentials, incomplete: true }
    }
  }
  return { accounts, credentials, incomplete: true }
}
