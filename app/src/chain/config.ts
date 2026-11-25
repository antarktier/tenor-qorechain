import { getAddress } from 'viem'
import type { Deployment } from './types'

const files = import.meta.glob<Deployment>('../../../deployments/*.json', { eager: true, import: 'default' })

export const DIANA = {
  chainId: 9800,
  rpc: 'https://evm-testnet.qore.host',
  explorer: 'https://explore.qore.network',
  api: 'https://tenor-api.antarktier.com',
} as const

export function isLoopback(url: string): boolean {
  try {
    const host = new URL(url).hostname
    return host === '127.0.0.1' || host === 'localhost' || host === '[::1]'
  } catch {
    return false
  }
}

export function normalizeDeployment(raw: Deployment): Deployment {
  if (!raw || typeof raw.tenor !== 'string' || !Array.isArray(raw.tokens))
    throw new Error('Deployment file is missing the Tenor address or token list.')
  return {
    ...raw,
    chainId: Number(raw.chainId),
    deployBlock: Number(raw.deployBlock ?? 0),
    tenor: getAddress(raw.tenor),
    tokens: raw.tokens.map((t) => ({ ...t, address: getAddress(t.address), decimals: Number(t.decimals) })),
    api: import.meta.env.VITE_TENOR_API || raw.api || (raw.network === 'diana' ? DIANA.api : undefined),
    explorer: raw.explorer ?? (raw.network === 'diana' ? DIANA.explorer : undefined),
  }
}

/** Deployments bundled at build time. Local deployments are only offered on a loopback origin. */
export function bundledDeployments(origin = typeof location === 'undefined' ? '' : location.origin): Deployment[] {
  const localOrigin = isLoopback(origin)
  return Object.values(files)
    .map(normalizeDeployment)
    .filter((d) => d.network === 'diana' || (localOrigin && isLoopback(d.rpc)))
    .sort((a, b) => (a.network === b.network ? 0 : a.network === 'local' ? -1 : 1))
}

/** Falls back to the API's /config when no deployment file was bundled. */
export async function loadDeployments(): Promise<Deployment[]> {
  const bundled = bundledDeployments()
  if (bundled.length) return bundled
  const api = import.meta.env.VITE_TENOR_API || DIANA.api
  const res = await fetch(`${api}/config`, { headers: { accept: 'application/json' } })
  if (!res.ok) throw new Error(`Tenor API returned ${res.status} for /config.`)
  return [normalizeDeployment({ ...(await res.json()), api })]
}
