import { Layers } from "lucide-react";
import { useMemo, useState } from "react";
import { formatUnits } from "../chain/math";
import { remaining, type BookEntry } from "../chain/orders";
import type { Series } from "../chain/types";
import {
  Badge,
  Button,
  EmptyState,
  FilterChips,
  MetricStrip,
  SegmentedTabs,
  Select,
} from "../components";
import { useTenor } from "../state";
import { fmtDay, fmtNumber, kindOf, pairKey, phaseOf, strikeOf } from "../ui/format";
import { navigate } from "../router";

type View = "both" | "call" | "put";

export interface Quote {
  bid?: BookEntry;
  ask?: BookEntry;
}

/** Best bid (highest buy) and best ask (lowest sell) per series from open, unfilled orders. */
export function quotes(
  book: BookEntry[] | undefined,
  now = Math.floor(Date.now() / 1000),
): Map<string, Quote> {
  const out = new Map<string, Quote>();
  for (const e of book ?? []) {
    if (remaining(e) <= 0n || Number(e.order.deadline) <= now) continue;
    const id = e.order.seriesId.toLowerCase();
    const q = out.get(id) ?? {};
    if (e.order.isBuy) {
      if (!q.bid || e.order.premiumPerOption > q.bid.order.premiumPerOption) q.bid = e;
    } else if (!q.ask || e.order.premiumPerOption < q.ask.order.premiumPerOption) q.ask = e;
    out.set(id, q);
  }
  return out;
}

export function ChainPage() {
  const { series, stats, book, token, d } = useTenor();
  const all = useMemo(
    () => (series.data ?? []).filter((s) => phaseOf(s) !== "finalized" && phaseOf(s) !== "expired"),
    [series.data],
  );
  const pairs = useMemo(() => [...new Map(all.map((s) => [pairKey(s), s])).values()], [all]);
  const [pair, setPair] = useState<string>("");
  const activePair = pairs.some((p) => pairKey(p) === pair)
    ? pair
    : pairs[0]
      ? pairKey(pairs[0])
      : "";
  const inPair = all.filter((s) => pairKey(s) === activePair);
  const expiries = [...new Set(inPair.map((s) => Number(s.params.expiry)))].sort((a, b) => a - b);
  const [expiry, setExpiry] = useState<string>("");
  const activeExpiry = expiries.map(String).includes(expiry) ? expiry : String(expiries[0] ?? "");
  const [view, setView] = useState<View>("both");
  const quoteMap = useMemo(() => quotes(book.data), [book.data]);

  const rows = useMemo(() => {
    const at = inPair.filter((s) => String(s.params.expiry) === activeExpiry);
    const byStrike = new Map<
      number,
      { strike: number; call?: Series; put?: Series; more: Series[] }
    >();
    for (const s of at) {
      const k = strikeOf(s, token);
      const row = byStrike.get(k) ?? { strike: k, more: [] };
      const kind = kindOf(s);
      if (!row[kind]) row[kind] = s;
      else row.more.push(s);
      byStrike.set(k, row);
    }
    return [...byStrike.values()].sort((a, b) => a.strike - b.strike);
  }, [inPair, activeExpiry, token]);

  const openInterest = all.reduce((sum, s) => sum + s.state.longSupply, 0n);
  const openOrders = (book.data ?? []).filter((e) => remaining(e) > 0n).length;

  if (series.error && !series.data)
    return (
      <p className="banner error" role="alert">
        Could not read option series from {d.network === "diana" ? "Diana" : "the devnet"}:{" "}
        {series.error}
      </p>
    );
  if (series.loading && !series.data)
    return (
      <p className="muted" role="status">
        Reading option series…
      </p>
    );

  if (!all.length)
    return (
      <EmptyState
        icon={<Layers size={28} aria-hidden="true" />}
        title="No live option series"
        description="Create a series by choosing the assets, strike and expiry. Anyone can then write and trade it."
        action={
          <Button shape="control" onClick={() => navigate("/issue")}>
            Create a series
          </Button>
        }
      />
    );

  const u = pairs.find((p) => pairKey(p) === activePair);
  const uTok = u ? token(u.params.underlying) : undefined;
  const kTok = u ? token(u.params.strikeAsset) : undefined;
  const cell = (s: Series | undefined, side: "bid" | "ask" | "oi") => {
    if (!s) return <span className="muted">—</span>;
    if (side === "oi") return formatUnits(s.state.longSupply, 0);
    const q = quoteMap.get(s.id.toLowerCase())?.[side];
    if (!q) return <span className="muted">—</span>;
    const t = token(q.order.premiumToken);
    return (
      <span>
        {formatUnits(q.order.premiumPerOption, t.decimals)}{" "}
        <small className="muted">{t.symbol}</small>
      </span>
    );
  };
  const open = (s?: Series) => s && navigate(`/trade/${s.id}`);
  const showCall = view !== "put";
  const showPut = view !== "call";

  return (
    <>
      <MetricStrip
        items={[
          { label: "Live series", value: all.length.toLocaleString("en-US") },
          { label: "Open interest", value: `${formatUnits(openInterest, 0)} options` },
          {
            label: "Open orders",
            value: book.data ? openOrders.toLocaleString("en-US") : "—",
            detail: book.error ? "Order book unavailable" : undefined,
          },
          {
            label: "Traded volume",
            value: stats.data
              ? `${formatUnits(
                  [...stats.data.values()].reduce((a, s) => a + s.tradedVolume, 0n),
                  0,
                )} options`
              : "—",
          },
        ]}
      />
      <div className="toolbar">
        {pairs.length > 1 ? (
          <Select
            label="Market"
            value={activePair}
            onChange={setPair}
            options={pairs.map((p) => ({
              value: pairKey(p),
              label: `${token(p.params.underlying).symbol} / ${token(p.params.strikeAsset).symbol}`,
            }))}
          />
        ) : (
          uTok && kTok && <Badge tone="accent">{`${uTok.symbol} / ${kTok.symbol}`}</Badge>
        )}
        <SegmentedTabs
          label="Option type"
          value={view}
          onChange={setView}
          options={[
            { value: "both", label: "Calls and puts" },
            { value: "call", label: "Calls" },
            { value: "put", label: "Puts" },
          ]}
        />
      </div>
      <FilterChips
        label="Expiry"
        value={activeExpiry}
        onChange={setExpiry}
        options={expiries.map((e) => ({
          value: String(e),
          label: fmtDay(e),
          count: inPair.filter((s) => Number(s.params.expiry) === e).length,
        }))}
      />
      <div
        className="data-panel table-scroll"
        role="region"
        aria-label="Options chain"
        tabIndex={0}
      >
        <table className="data-table chain-table">
          <caption className="sr-only">
            Options chain for {uTok?.symbol} priced in {kTok?.symbol}, expiring{" "}
            {fmtDay(Number(activeExpiry))}. Premiums are per option.
          </caption>
          <thead>
            <tr>
              {showCall && (
                <>
                  <th scope="col" className="num">
                    Call bid
                  </th>
                  <th scope="col" className="num">
                    Call ask
                  </th>
                  <th scope="col" className="num">
                    Call open interest
                  </th>
                </>
              )}
              <th scope="col" className="num strike-col">
                Strike ({kTok?.symbol})
              </th>
              {showPut && (
                <>
                  <th scope="col" className="num">
                    Put bid
                  </th>
                  <th scope="col" className="num">
                    Put ask
                  </th>
                  <th scope="col" className="num">
                    Put open interest
                  </th>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.strike}>
                {showCall && (
                  <>
                    <td className="num">{cell(r.call, "bid")}</td>
                    <td className="num">{cell(r.call, "ask")}</td>
                    <td className="num">{cell(r.call, "oi")}</td>
                  </>
                )}
                <th scope="row" className="num strike-col">
                  <span className="strike-links">
                    {fmtNumber(r.strike, 6)}
                    {r.call && showCall && (
                      <button
                        type="button"
                        className="text-button"
                        onClick={() => open(r.call)}
                        aria-label={`Trade ${fmtNumber(r.strike, 6)} call`}
                      >
                        Call
                      </button>
                    )}
                    {r.put && showPut && (
                      <button
                        type="button"
                        className="text-button"
                        onClick={() => open(r.put)}
                        aria-label={`Trade ${fmtNumber(r.strike, 6)} put`}
                      >
                        Put
                      </button>
                    )}
                  </span>
                </th>
                {showPut && (
                  <>
                    <td className="num">{cell(r.put, "bid")}</td>
                    <td className="num">{cell(r.put, "ask")}</td>
                    <td className="num">{cell(r.put, "oi")}</td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.some((r) => r.more.length > 0) && (
        <p className="muted small">
          Some strikes also list series with other contract sizes or exercise styles. Open them from
          Portfolio or Issue.
        </p>
      )}
    </>
  );
}
