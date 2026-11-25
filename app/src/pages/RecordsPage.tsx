import { ExternalLink } from 'lucide-react'
import { useState } from 'react'
import { formatUnits } from '../chain/math'
import { big, fetchOrders, fetchSettlements, str, type Settlement } from '../chain/orders'
import { DataTable, FilterChips } from '../components'
import { navigate } from '../router'
import { useLoad, useTenor } from '../state'
import { fmtAmount, fmtExpiry, seriesName, shortHex } from '../ui/format'

const LABELS: Record<string, string> = {
  Written: 'Written',
  Exercised: 'Exercised',
  Cancelled: 'Closed by writer',
  Reclaimed: 'Collateral reclaimed',
  SeriesFinalized: 'Series finalized',
  OrderFilled: 'Order filled',
  Deposited: 'Deposited',
  Withdrawn: 'Withdrawn',
}

export function RecordsPage() {
  const { d, session } = useTenor()
  const [scope, setScope] = useState<'all' | 'mine'>('all')
  const records = useLoad(
    d.api ? () => fetchSettlements(d.api!, { account: scope === 'mine' ? session?.address : undefined }) : undefined,
    [d.api, scope, session?.address],
    15_000,
  )
  const orders = useLoad(d.api ? () => fetchOrders(d.api!, { status: 'all' }) : undefined, [d.api], 30_000)
  const premiumToken = new Map((orders.data ?? []).map((e) => [e.hash.toLowerCase(), e.order.premiumToken]))
  return (
    <>
      <h1 data-page-title tabIndex={-1}>
        Settlement records
      </h1>
      <p className="field-hint">
        Every row is a Tenor contract event on {d.network === 'diana' ? 'QoreChain Diana' : 'the local devnet'}, linked to its transaction.
      </p>
      {session && (
        <FilterChips
          label="Records shown"
          value={scope}
          onChange={setScope}
          options={[
            { value: 'all', label: 'All accounts' },
            { value: 'mine', label: 'Mine' },
          ]}
        />
      )}
      {!d.api && <p className="surface-card pad muted">This network has no indexer configured.</p>}
      {records.error && !records.data && (
        <p className="banner error" role="alert">
          {records.error}
        </p>
      )}
      {records.data && !records.data.length && <p className="surface-card pad muted">No settlement events yet.</p>}
      {records.data && records.data.length > 0 && (
        <DataTable
          caption="Settlement records"
          rows={records.data}
          rowKey={(r) => r.id}
          columns={[
            {
              key: 'when',
              header: 'Time',
              render: (r) => (r.timestamp ? fmtExpiry(r.timestamp) : `Block ${r.block.toLocaleString('en-US')}`),
            },
            { key: 'what', header: 'Event', render: (r) => LABELS[r.name] ?? r.name },
            { key: 'series', header: 'Series', render: (r) => <SeriesCell r={r} /> },
            {
              key: 'detail',
              header: 'Details',
              render: (r) => <Detail r={r} premiumToken={premiumToken.get(str(r.args.orderHash).toLowerCase())} />,
            },
            { key: 'acct', header: 'Account', render: (r) => (r.account ? <span className="mono">{shortHex(r.account)}</span> : '—') },
            {
              key: 'tx',
              header: 'Transaction',
              render: (r) =>
                r.txUrl || d.explorer ? (
                  <a className="mono" href={r.txUrl ?? `${d.explorer}/tx/${r.tx}`} target="_blank" rel="noreferrer">
                    {shortHex(r.tx, 8, 6)} <ExternalLink size={12} aria-label="(opens explorer)" />
                  </a>
                ) : (
                  <span className="mono">{shortHex(r.tx, 8, 6)}</span>
                ),
            },
          ]}
        />
      )}
    </>
  )
}

function SeriesCell({ r }: { r: Settlement }) {
  const { seriesById, token } = useTenor()
  const s = r.seriesId ? seriesById(r.seriesId) : undefined
  if (!s) return <span className="muted">—</span>
  return (
    <button type="button" className="text-button left" onClick={() => navigate(`/trade/${s.id}`)}>
      {seriesName(s, token)}
    </button>
  )
}

function Detail({ r, premiumToken }: { r: Settlement; premiumToken?: `0x${string}` }) {
  const { seriesById, token } = useTenor()
  const s = r.seriesId ? seriesById(r.seriesId) : undefined
  const q = r.quantity !== undefined ? `${formatUnits(r.quantity, 0)} options` : ''
  const a = r.args
  if ((r.name === 'Deposited' || r.name === 'Withdrawn') && typeof a.token === 'string')
    return <>{fmtAmount(big(a.amount), token(a.token as `0x${string}`))}</>
  if (r.name === 'OrderFilled')
    return (
      <>
        {q} · {a.primary ? 'new issue' : 'resale'}
        {premiumToken ? ` · premium ${fmtAmount(big(a.premium), token(premiumToken))}` : ''}
      </>
    )
  if (r.name === 'Exercised' && s) {
    const call = s.params.optionType === 0
    const paidTok = token(call ? s.params.strikeAsset : s.params.underlying)
    const gotTok = token(call ? s.params.underlying : s.params.strikeAsset)
    return (
      <>
        {q} · paid {fmtAmount(big(a.paid), paidTok)} · received {fmtAmount(big(a.received), gotTok)}
      </>
    )
  }
  if (r.name === 'SeriesFinalized') return <>{formatUnits(big(a.expiredLongs), 0)} options expired unexercised</>
  return <>{q || '—'}</>
}
