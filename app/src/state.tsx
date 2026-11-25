import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Address, PublicClient } from 'viem'
import type { Ctx } from './chain/actions'
import { keyStatus, listSeries, publicClient, type KeyStatus } from './chain/client'
import { loadDeployments } from './chain/config'
import { fetchOrders, fetchSeriesStats, type BookEntry, type SeriesStats } from './chain/orders'
import type { Deployment, Series, Token } from './chain/types'
import { localSession, qorexSession, type Session } from './chain/wallet'

export function message(error: unknown): string {
  if (error && typeof error === 'object') {
    const e = error as { shortMessage?: string; message?: string; cause?: { reason?: string } }
    if (e.cause?.reason) return e.cause.reason
    if (e.shortMessage) return e.shortMessage
    if (e.message) return e.message.split('\n')[0]
  }
  return String(error)
}

export interface Loaded<T> {
  data?: T
  error?: string
  loading: boolean
  reload: () => void
}

/** Runs `load` when deps change and every `intervalMs`; keeps the last good value while refreshing. */
export function useLoad<T>(load: (() => Promise<T>) | undefined, deps: unknown[], intervalMs = 0): Loaded<T> {
  const [state, setState] = useState<{ data?: T; error?: string; loading: boolean }>({ loading: !!load })
  const [tick, setTick] = useState(0)
  const ref = useRef(load)
  ref.current = load
  useEffect(() => {
    const run = ref.current
    if (!run) {
      setState({ loading: false })
      return
    }
    let live = true
    setState((s) => ({ ...s, loading: true }))
    run().then(
      (data) => live && setState({ data, loading: false }),
      (error: unknown) => live && setState((s) => ({ data: s.data, error: message(error), loading: false })),
    )
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick])
  useEffect(() => {
    if (!intervalMs) return
    const id = setInterval(() => setTick((t) => t + 1), intervalMs)
    return () => clearInterval(id)
  }, [intervalMs])
  return { ...state, reload: useCallback(() => setTick((t) => t + 1), []) }
}

interface TenorState {
  deployments: Deployment[]
  d: Deployment
  setNetwork: (network: Deployment['network']) => void
  client: PublicClient
  series: Loaded<Series[]>
  stats: Loaded<Map<string, SeriesStats>>
  book: Loaded<BookEntry[]>
  session?: Session
  key?: KeyStatus
  connect: (devIndex?: number) => Promise<void>
  disconnect: () => void
  ctx?: Ctx
  token: (address: Address) => Token
  seriesById: (id: string) => Series | undefined
  refreshAll: () => void
}

const TenorContext = createContext<TenorState | null>(null)

export function useTenor(): TenorState {
  const value = useContext(TenorContext)
  if (!value) throw new Error('useTenor outside TenorProvider')
  return value
}

export function DeploymentGate({ children }: { children: (deployments: Deployment[]) => ReactNode }) {
  const loaded = useLoad(loadDeployments, [])
  if (loaded.data?.length) return <>{children(loaded.data)}</>
  return (
    <main className="boot" id="main-content">
      {loaded.error ? (
        <div className="banner error" role="alert">
          <p>Tenor could not load its deployment: {loaded.error}</p>
          <button type="button" className="secondary control" onClick={loaded.reload}>
            Try again
          </button>
        </div>
      ) : (
        <p className="muted" role="status">
          Loading Tenor…
        </p>
      )}
    </main>
  )
}

export function TenorProvider({ deployments, children }: { deployments: Deployment[]; children: ReactNode }) {
  const [network, setNetworkState] = useState<Deployment['network']>(deployments[0].network)
  const d = deployments.find((x) => x.network === network) ?? deployments[0]
  const client = useMemo(() => publicClient(d), [d])
  const [session, setSession] = useState<Session>()
  const [key, setKey] = useState<KeyStatus>()
  const series = useLoad(() => listSeries(client, d.tenor), [client, d.tenor], 15_000)
  const stats = useLoad(d.api ? () => fetchSeriesStats(d.api!) : undefined, [d.api], 15_000)
  const book = useLoad(d.api ? () => fetchOrders(d.api!, { status: 'open' }) : undefined, [d.api], 10_000)

  const connect = useCallback(
    async (devIndex?: number) => {
      const next = d.network === 'local' ? localSession(d, client, devIndex ?? 0) : await qorexSession(d)
      setSession(next)
      setKey(await keyStatus(client, next.address).catch(() => undefined))
    },
    [client, d],
  )

  const value = useMemo<TenorState>(() => {
    const tokens = new Map(d.tokens.map((t) => [t.address.toLowerCase(), t]))
    const byId = new Map((series.data ?? []).map((s) => [s.id.toLowerCase(), s]))
    return {
      deployments,
      d,
      setNetwork: (n) => {
        setSession(undefined)
        setKey(undefined)
        setNetworkState(n)
      },
      client,
      series,
      stats,
      book,
      session,
      key,
      connect,
      disconnect: () => {
        setSession(undefined)
        setKey(undefined)
      },
      ctx: session ? { d, client, session } : undefined,
      token: (address) => tokens.get(address.toLowerCase()) ?? { address, symbol: `${address.slice(0, 6)}…`, decimals: 18 },
      seriesById: (id) => byId.get(id.toLowerCase()),
      refreshAll: () => {
        series.reload()
        stats.reload()
        book.reload()
      },
    }
  }, [deployments, d, client, series, stats, book, session, key, connect])

  return <TenorContext.Provider value={value}>{children}</TenorContext.Provider>
}
