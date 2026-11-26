import { useMemo, useState } from "react";
import type { Hex } from "viem";
import { cancelOrder, fillOrder, publishOrder, signOrder } from "../chain/actions";
import { blackScholes, impliedVol, yearsUntil, type Leg } from "../chain/analytics";
import { collateralFor, exerciseAmounts, formatUnits, parseUnits, toNumber } from "../chain/math";
import { orderToWire, remaining, storeOrder, type BookEntry } from "../chain/orders";
import type { Series, Token } from "../chain/types";
import {
  Badge,
  Button,
  DataTable,
  FieldGroup,
  SegmentedTabs,
  Select,
  ToggleSwitch,
} from "../components";
import { navigate } from "../router";
import { useTenor } from "../state";
import { ActionStatus, Facts, Field, useAction } from "../ui/forms";
import {
  canExercise,
  fmtAmount,
  fmtExpiry,
  fmtNumber,
  kindOf,
  phaseOf,
  seriesName,
  shortHex,
  sizeOf,
  strikeOf,
  styleLabel,
} from "../ui/format";
import { PayoffChart } from "../ui/PayoffChart";
import { Connect } from "../ui/Connect";

const LIFETIMES = [
  { value: "3600", label: "1 hour" },
  { value: "86400", label: "1 day" },
  { value: "604800", label: "7 days" },
  { value: "expiry", label: "Until series expiry" },
];

export function TradePage({ id }: { id: string }) {
  const { seriesById, series } = useTenor();
  const s = seriesById(id);
  if (!s)
    return series.loading ? (
      <p className="muted" role="status">
        Reading series…
      </p>
    ) : (
      <div className="banner error" role="alert">
        <p>No series with id {shortHex(id, 10, 8)} exists on this network.</p>
        <Button variant="secondary" shape="control" onClick={() => navigate("/")}>
          Back to the options chain
        </Button>
      </div>
    );
  return <SeriesDesk s={s} />;
}

function SeriesDesk({ s }: { s: Series }) {
  const { token, book, d, session, ctx, refreshAll } = useTenor();
  const u = token(s.params.underlying);
  const k = token(s.params.strikeAsset);
  const open = (book.data ?? []).filter(
    (e) => e.order.seriesId.toLowerCase() === s.id.toLowerCase() && remaining(e) > 0n,
  );
  const [orderText, setOrderText] = useState("");
  const importAction = useAction();
  const bids = open
    .filter((e) => e.order.isBuy)
    .sort((a, b) => Number(b.order.premiumPerOption - a.order.premiumPerOption));
  const asks = open
    .filter((e) => !e.order.isBuy)
    .sort((a, b) => Number(a.order.premiumPerOption - b.order.premiumPerOption));
  const [selected, setSelected] = useState<BookEntry>();
  const [fillStatus, setFillStatus] = useState("");
  const phase = phaseOf(s);
  const tradable = phase === "live" || phase === "exercise-window";
  const one = collateralFor(s.params, 1n);
  const ex = exerciseAmounts(s.params, 1n);
  const tok = (w: "underlying" | "strike") => (w === "underlying" ? u : k);
  const cancelAction = useAction();

  const bookColumns = (side: "bid" | "ask") => [
    {
      key: "p",
      header: "Premium per option",
      align: "right" as const,
      render: (e: BookEntry) => fmtAmount(e.order.premiumPerOption, token(e.order.premiumToken)),
    },
    {
      key: "q",
      header: "Available",
      align: "right" as const,
      render: (e: BookEntry) => formatUnits(remaining(e), 0),
    },
    {
      key: "m",
      header: "Maker",
      render: (e: BookEntry) =>
        session && e.order.maker.toLowerCase() === session.address.toLowerCase() ? (
          <Badge tone="accent">You</Badge>
        ) : (
          <span className="mono">{shortHex(e.order.maker)}</span>
        ),
    },
    {
      key: "kind",
      header: "Type",
      render: (e: BookEntry) =>
        e.order.isBuy ? "Buy" : e.order.writeOnFill ? "Issue on fill" : "Resale",
    },
    { key: "exp", header: "Valid until", render: (e: BookEntry) => fmtExpiry(e.order.deadline) },
    {
      key: "act",
      header: "Action",
      render: (e: BookEntry) =>
        session && e.order.maker.toLowerCase() === session.address.toLowerCase() ? (
          <Button
            variant="text"
            danger
            disabled={cancelAction.busy}
            onClick={() =>
              void cancelAction.run(
                "Sign the cancellation in your wallet…",
                "Order cancelled on chain.",
                async () => {
                  await cancelOrder(ctx!, e);
                  book.reload();
                  refreshAll();
                },
              )
            }
          >
            Cancel
          </Button>
        ) : (
          <Button
            variant="text"
            disabled={!tradable}
            onClick={() => {
              setFillStatus("");
              setSelected(e);
            }}
            aria-label={`${side === "bid" ? "Sell to" : "Buy from"} this order`}
          >
            {side === "bid" ? "Sell" : "Buy"}
          </Button>
        ),
    },
  ];

  return (
    <>
      <div className="title-row">
        <h1 data-page-title tabIndex={-1}>
          {seriesName(s, token)}
        </h1>
        <Badge
          tone={phase === "live" ? "success" : phase === "exercise-window" ? "warn" : "neutral"}
        >
          {phase === "live"
            ? "Trading"
            : phase === "exercise-window"
              ? "Exercise window open"
              : phase === "expired"
                ? "Expired"
                : "Finalized"}
        </Badge>
      </div>
      <div className="terminal-grid">
        <div className="col-8 stack">
          <FieldGroup label="Order book">
            {book.error && !book.data ? (
              <p className="banner error" role="alert">
                {book.error}
              </p>
            ) : (
              <>
                <h3 className="sub-label">Bids: buyers paying premium</h3>
                {bids.length ? (
                  <DataTable
                    caption="Bids"
                    rows={bids}
                    rowKey={(e) => e.hash}
                    columns={bookColumns("bid")}
                  />
                ) : (
                  <p className="surface-card pad muted">No open bids.</p>
                )}
                <h3 className="sub-label">Asks: sellers and issuers</h3>
                {asks.length ? (
                  <DataTable
                    caption="Asks"
                    rows={asks}
                    rowKey={(e) => e.hash}
                    columns={bookColumns("ask")}
                  />
                ) : (
                  <p className="surface-card pad muted">No open asks.</p>
                )}
              </>
            )}
            <div className="surface-card pad">
              <Field
                label="Signed order JSON"
                value={orderText}
                onChange={(e) => setOrderText(e.target.value)}
              />
              <Button
                variant="secondary"
                shape="control"
                disabled={!orderText}
                onClick={() =>
                  void importAction.run("Importing…", "Order imported.", async () => {
                    storeOrder(orderText, d.tenor, d.chainId);
                    setOrderText("");
                    book.reload();
                  })
                }
              >
                Import signed order
              </Button>
              <ActionStatus action={importAction} />
            </div>
            <ActionStatus action={cancelAction} />
            {fillStatus && <p role="status">{fillStatus}</p>}
          </FieldGroup>
          {selected && (
            <FillPanel
              s={s}
              entry={selected}
              onDone={() => {
                setSelected(undefined);
                setFillStatus("Filled. Premium and options settled atomically.");
                book.reload();
                refreshAll();
              }}
              onClose={() => setSelected(undefined)}
            />
          )}
          <Ticket s={s} tradable={tradable} onPlaced={refreshAll} />
        </div>
        <div className="col-4 stack">
          <FieldGroup label="Contract terms">
            <Facts
              items={[
                [
                  "Underlying",
                  `${u.symbol} · ${fmtNumber(sizeOf(s, token), u.decimals)} per option`,
                ],
                ["Strike", `${fmtNumber(strikeOf(s, token), 8)} ${k.symbol} per ${u.symbol}`],
                ["Expiry", fmtExpiry(s.params.expiry)],
                [
                  "Exercise",
                  s.params.exerciseStyle === 0
                    ? "American: any time before expiry"
                    : "European: final hour before expiry",
                ],
                ["Writer locks per option", fmtAmount(one.amount, tok(one.token))],
                ["Holder pays to exercise one", fmtAmount(ex.paid, tok(ex.payToken))],
                ["Holder receives", fmtAmount(ex.received, tok(ex.receiveToken))],
                ["Settlement", "Physical delivery, no price oracle"],
              ]}
            />
          </FieldGroup>
          <FieldGroup label="Collateral pool">
            <Facts
              items={[
                ["Open interest", `${formatUnits(s.state.longSupply, 0)} options`],
                ["Writer claims", formatUnits(s.state.shortSupply, 0)],
                [`${u.symbol} held`, formatUnits(s.state.poolUnderlying, u.decimals)],
                [`${k.symbol} held`, formatUnits(s.state.poolStrike, k.decimals)],
                ["Exercised to date", formatUnits(s.state.totalExercised, 0)],
              ]}
            />
          </FieldGroup>
          <Valuation s={s} bestBid={bids[0]} bestAsk={asks[0]} />
          {!session && <Connect />}
          {session && canExercise(s) && (
            <Button variant="secondary" shape="control" onClick={() => navigate("/portfolio")}>
              Exercise from Portfolio
            </Button>
          )}
        </div>
      </div>
    </>
  );
}

function premiumInStrike(s: Series, premium: bigint, premiumToken: Token, strikeToken: Token) {
  return premiumToken.address.toLowerCase() === s.params.strikeAsset.toLowerCase()
    ? toNumber(premium, strikeToken.decimals)
    : 0;
}

function Ticket({ s, tradable, onPlaced }: { s: Series; tradable: boolean; onPlaced: () => void }) {
  const { d, ctx, token } = useTenor();
  const k = token(s.params.strikeAsset);
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [issue, setIssue] = useState(true);
  const [qty, setQty] = useState("1");
  const [premium, setPremium] = useState("");
  const [premiumToken, setPremiumToken] = useState<string>(s.params.strikeAsset);
  const [life, setLife] = useState("86400");
  const action = useAction();
  const pTok = token(premiumToken as Hex);

  const parsed = useMemo(() => {
    try {
      const q = parseUnits(qty, 0);
      const p = parseUnits(premium, pTok.decimals);
      if (q === 0n) return { error: "Enter at least 1 option." };
      return { q, p };
    } catch (e) {
      return { error: (e as Error).message };
    }
  }, [qty, premium, pTok.decimals]);

  const legs: Leg[] = useMemo(() => {
    const q = "q" in parsed ? Number(parsed.q) : 1;
    const p = "p" in parsed ? premiumInStrike(s, parsed.p!, pTok, k) : 0;
    return [
      {
        kind: kindOf(s),
        side: side === "buy" ? "long" : "short",
        strike: strikeOf(s, token),
        size: sizeOf(s, token),
        quantity: q,
        premium: p,
      },
    ];
  }, [parsed, s, side, token, pTok, k]);

  const ttl =
    life === "expiry" ? Number(s.params.expiry) - Math.floor(Date.now() / 1000) - 60 : Number(life);
  const collateral = "q" in parsed ? collateralFor(s.params, parsed.q!) : undefined;
  const cTok = collateral?.token === "underlying" ? token(s.params.underlying) : k;

  const [signedText, setSignedText] = useState("");
  const publish = d.network === "local" || d.version === 2;
  const submit = () =>
    action.run(
      "Sign the order with your ML-DSA-87 key…",
      publish
        ? "Order signed and published to the order book."
        : "Order signed and ready to share.",
      async () => {
        if (!("q" in parsed)) throw new Error(parsed.error);
        const signed = await signOrder(
          ctx!,
          {
            seriesId: s.id,
            isBuy: side === "buy",
            writeOnFill: side === "sell" && issue,
            quantity: parsed.q!,
            premiumPerOption: parsed.p!,
            premiumToken: pTok.address,
          },
          Math.max(60, Math.min(ttl, Number(s.params.expiry) - Math.floor(Date.now() / 1000) - 60)),
        );
        if (publish) await publishOrder(ctx!, signed);
        else {
          const wire = JSON.stringify({
            order: orderToWire(signed.order),
            signature: signed.signature,
          });
          storeOrder(wire, d.tenor, d.chainId);
          setSignedText(wire);
        }
        onPlaced();
      },
    );

  return (
    <>
      <FieldGroup label="Place an order">
        <div className="surface-card pad form-grid">
          <SegmentedTabs
            label="Order side"
            value={side}
            onChange={setSide}
            options={[
              { value: "buy", label: "Buy options" },
              { value: "sell", label: "Sell options" },
            ]}
          />
          {side === "sell" && (
            <ToggleSwitch
              label="Issue new options when filled (locks collateral at fill time)"
              checked={issue}
              onChange={setIssue}
            />
          )}
          <div className="form-row">
            <Field
              label="Quantity"
              inputMode="numeric"
              value={qty}
              onChange={(e) => setQty(e.target.value)}
              suffix="options"
            />
            <Field
              label="Premium per option"
              inputMode="decimal"
              value={premium}
              onChange={(e) => setPremium(e.target.value)}
              suffix={pTok.symbol}
              error={premium && "error" in parsed ? parsed.error : undefined}
            />
          </div>
          <div className="form-row">
            <Select
              label="Premium paid in"
              value={premiumToken}
              onChange={setPremiumToken}
              options={d.tokens.map((t) => ({ value: t.address, label: t.symbol }))}
            />
            <Select label="Order valid for" value={life} onChange={setLife} options={LIFETIMES} />
          </div>
          {"q" in parsed && (
            <Facts
              items={[
                [
                  side === "buy" ? "You pay in total" : "You receive in total",
                  fmtAmount(parsed.q! * parsed.p!, pTok),
                ],
                ...(side === "sell" && issue && collateral
                  ? ([["Collateral locked at fill", fmtAmount(collateral.amount, cTok)]] as [
                      string,
                      string,
                    ][])
                  : side === "sell"
                    ? ([["Options you must hold at fill", `${formatUnits(parsed.q!, 0)}`]] as [
                        string,
                        string,
                      ][])
                    : []),
              ]}
            />
          )}
          <p className="field-hint">
            {publish
              ? "Publishing creates an on-chain record."
              : "Share the signed JSON with your counterparty."}{" "}
            Funds move when someone fills the order, and the{" "}
            {side === "buy" ? "premium" : "collateral or options"} must then be in your Tenor
            balance.
          </p>
          <div className="actions">
            <Button
              shape="control"
              disabled={!ctx || !tradable || action.busy || !("q" in parsed)}
              onClick={() => void submit()}
            >
              Sign and place order
            </Button>
            {!ctx && <span className="muted">Connect a wallet to place orders.</span>}
          </div>
          {signedText && (
            <div className="actions">
              <a
                className="text-button"
                download="tenor-order.json"
                href={`data:application/json,${encodeURIComponent(signedText)}`}
              >
                Download signed order
              </a>
            </div>
          )}
          <ActionStatus action={action} />
        </div>
      </FieldGroup>
      <PayoffChart
        title={`Payoff at expiry: ${side === "buy" ? "long" : "short"} ${"q" in parsed ? formatUnits(parsed.q!, 0) : "1"} × ${seriesName(s, token)}`}
        legs={legs}
        unit={k.symbol}
        spotUnit={`${k.symbol} per ${token(s.params.underlying).symbol}`}
      />
      {pTok.address.toLowerCase() !== s.params.strikeAsset.toLowerCase() && (
        <p className="muted small">
          The premium is paid in {pTok.symbol}, not {k.symbol}, so the chart excludes it.
        </p>
      )}
    </>
  );
}

function FillPanel({
  s,
  entry,
  onDone,
  onClose,
}: {
  s: Series;
  entry: BookEntry;
  onDone: () => void;
  onClose: () => void;
}) {
  const { ctx, token } = useTenor();
  const pTok = token(entry.order.premiumToken);
  const max = remaining(entry);
  const [qty, setQty] = useState(max.toString());
  const [write, setWrite] = useState(true);
  const action = useAction();
  let q: bigint | undefined;
  let error: string | undefined;
  try {
    q = parseUnits(qty, 0);
    if (q === 0n || q > max) error = `Enter 1 to ${formatUnits(max, 0)} options.`;
  } catch (e) {
    error = (e as Error).message;
  }
  const selling = entry.order.isBuy;
  const c = q ? collateralFor(s.params, q) : undefined;
  const cTok = c?.token === "underlying" ? token(s.params.underlying) : token(s.params.strikeAsset);
  return (
    <FieldGroup label={selling ? "Sell to this bid" : "Buy from this ask"}>
      <div className="surface-card pad form-grid">
        <Facts
          items={[
            ["Price", `${fmtAmount(entry.order.premiumPerOption, pTok)} per option`],
            ["Maker", <span className="mono">{shortHex(entry.order.maker, 10, 6)}</span>],
            ["Available", `${formatUnits(max, 0)} options`],
          ]}
        />
        <Field
          label="Quantity to fill"
          inputMode="numeric"
          value={qty}
          onChange={(e) => setQty(e.target.value)}
          suffix="options"
          error={error}
        />
        {selling && (
          <ToggleSwitch
            label="Write new options to sell (locks collateral)"
            checked={write}
            onChange={setWrite}
          />
        )}
        {q && !error && (
          <Facts
            items={[
              [
                selling ? "You receive" : "You pay",
                fmtAmount(q * entry.order.premiumPerOption, pTok),
              ],
              ...(selling && write && c
                ? ([["Collateral you lock", fmtAmount(c.amount, cTok)]] as [string, string][])
                : []),
              ...(selling && !write
                ? ([["Options delivered from your holdings", formatUnits(q, 0)]] as [
                    string,
                    string,
                  ][])
                : []),
            ]}
          />
        )}
        <div className="actions">
          <Button
            shape="control"
            disabled={!ctx || action.busy || !!error}
            onClick={() =>
              void action.run(
                "Sign the fill with your ML-DSA-87 key…",
                "Filled. Premium and options settled atomically.",
                async () => {
                  await fillOrder(ctx!, entry, q!, selling && write);
                  onDone();
                },
              )
            }
          >
            {selling ? "Sign and sell" : "Sign and buy"}
          </Button>
          <Button variant="text" onClick={onClose}>
            Close
          </Button>
        </div>
        <ActionStatus action={action} />
      </div>
    </FieldGroup>
  );
}

function Valuation({
  s,
  bestBid,
  bestAsk,
}: {
  s: Series;
  bestBid?: BookEntry;
  bestAsk?: BookEntry;
}) {
  const { token } = useTenor();
  const k = token(s.params.strikeAsset);
  const strike = strikeOf(s, token);
  const size = sizeOf(s, token);
  const [spot, setSpot] = useState(String(strike));
  const [vol, setVol] = useState("60");
  const t = yearsUntil(Number(s.params.expiry));
  const S = Number(spot);
  const v = Number(vol) / 100;
  const valid = S > 0 && v > 0 && t > 0;
  const g = valid ? blackScholes(kindOf(s), S, strike, t, v) : undefined;
  const iv = (e?: BookEntry) => {
    if (!e || !valid || e.order.premiumToken.toLowerCase() !== s.params.strikeAsset.toLowerCase())
      return "—";
    const r = impliedVol(
      kindOf(s),
      toNumber(e.order.premiumPerOption, k.decimals) / size,
      S,
      strike,
      t,
    );
    return r === null ? "No solution" : `${fmtNumber(r * 100, 1)}%`;
  };
  return (
    <FieldGroup label="Analytical valuation">
      <div className="surface-card pad form-grid">
        <p className="field-hint">
          Black–Scholes estimate from your inputs. It never affects settlement, which is physical at
          the strike.
        </p>
        <div className="form-row">
          <Field
            label="Underlying price"
            inputMode="decimal"
            value={spot}
            onChange={(e) => setSpot(e.target.value)}
            suffix={k.symbol}
          />
          <Field
            label="Volatility (annual)"
            inputMode="decimal"
            value={vol}
            onChange={(e) => setVol(e.target.value)}
            suffix="%"
          />
        </div>
        {g ? (
          <Facts
            items={[
              ["Theoretical premium", `${fmtNumber(g.price * size, 6)} ${k.symbol} per option`],
              ["Delta", fmtNumber(g.delta, 4)],
              ["Gamma", fmtNumber(g.gamma, 6)],
              ["Vega (per 1 vol point)", `${fmtNumber(g.vega * size, 6)} ${k.symbol}`],
              ["Theta (per day)", `${fmtNumber(g.theta * size, 6)} ${k.symbol}`],
              ["Implied volatility at best bid", iv(bestBid)],
              ["Implied volatility at best ask", iv(bestAsk)],
            ]}
          />
        ) : (
          <p className="muted">
            {t > 0 ? "Enter a positive price and volatility." : "The series has expired."}
          </p>
        )}
        <p className="field-hint">
          Days to expiry: {fmtNumber(t * 365, 2)} · {styleLabel(s)} style
        </p>
      </div>
    </FieldGroup>
  );
}
