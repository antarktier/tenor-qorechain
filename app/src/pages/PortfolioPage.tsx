import { Briefcase } from "lucide-react";
import { useMemo, useState } from "react";
import type { Address, Hex } from "viem";
import { authorized, finalizeSeries } from "../chain/actions";
import type { Leg } from "../chain/analytics";
import { holdings, type Holding } from "../chain/client";
import { exerciseAmounts, formatUnits, parseUnits, poolShare } from "../chain/math";
import { big, str } from "../chain/orders";
import { Op, type Series } from "../chain/types";
import {
  Badge,
  BarChart,
  Button,
  DataTable,
  EmptyState,
  FieldGroup,
  MetricStrip,
  SegmentedTabs,
  Select,
} from "../components";
import { navigate } from "../router";
import { useLoad, useTenor } from "../state";
import { Connect } from "../ui/Connect";
import { ActionStatus, Facts, Field, useAction } from "../ui/forms";
import {
  canExercise,
  fmtAmount,
  fmtDay,
  fmtExpiry,
  kindOf,
  pairKey,
  phaseOf,
  seriesName,
  sizeOf,
  strikeOf,
} from "../ui/format";
import { PayoffChart } from "../ui/PayoffChart";

type Act = "exercise" | "transfer" | "cancel" | "reclaim";
interface Row extends Holding {
  s: Series;
}

export function PortfolioPage() {
  const { session, client, d, series, token } = useTenor();
  const list = series.data ?? [];
  const held = useLoad(
    session && series.data ? () => holdings(client, d.tenor, session.address, list) : undefined,
    [session?.address, series.data],
    15_000,
  );
  const rows: Row[] = useMemo(
    () =>
      (held.data ?? []).flatMap((h) => {
        const s = list.find((x) => x.id === h.seriesId);
        return s ? [{ ...h, s }] : [];
      }),
    [held.data, list],
  );
  const [success, setSuccess] = useState("");
  const [pick, setPick] = useState<{ row: Row; act: Act }>();

  if (!session)
    return (
      <>
        <h1 data-page-title tabIndex={-1}>
          Portfolio
        </h1>
        <Connect />
      </>
    );

  return (
    <>
      <h1 data-page-title tabIndex={-1}>
        Portfolio
      </h1>
      {success && <p role="status">{success}</p>}
      <SettledFlows account={session.address} />
      {held.error && !held.data && (
        <p className="banner error" role="alert">
          {held.error}
        </p>
      )}
      {held.data && !rows.length ? (
        <EmptyState
          icon={<Briefcase size={28} aria-hidden="true" />}
          title="No positions yet"
          description="Buy options from the chain or write a series to open a position."
          action={
            <Button shape="control" onClick={() => navigate("/")}>
              Open the options chain
            </Button>
          }
        />
      ) : (
        rows.length > 0 && (
          <>
            <Exposure rows={rows} />
            <FieldGroup label="Positions">
              <DataTable
                caption="Positions"
                rows={rows}
                rowKey={(r) => r.seriesId}
                columns={[
                  {
                    key: "series",
                    header: "Series",
                    render: (r) => (
                      <button
                        type="button"
                        className="text-button left"
                        onClick={() => navigate(`/trade/${r.s.id}`)}
                      >
                        {seriesName(r.s, token)}
                      </button>
                    ),
                  },
                  { key: "exp", header: "Expiry", render: (r) => fmtExpiry(r.s.params.expiry) },
                  {
                    key: "long",
                    header: "Held",
                    align: "right",
                    render: (r) => formatUnits(r.long, 0),
                  },
                  {
                    key: "short",
                    header: "Written",
                    align: "right",
                    render: (r) => formatUnits(r.short, 0),
                  },
                  {
                    key: "locked",
                    header: "Your pool share",
                    align: "right",
                    render: (r) => {
                      if (!r.short) return <span className="muted">—</span>;
                      const share = poolShare(r.s.state, r.short);
                      const parts = [
                        share.underlying
                          ? fmtAmount(share.underlying, token(r.s.params.underlying))
                          : "",
                        share.strike ? fmtAmount(share.strike, token(r.s.params.strikeAsset)) : "",
                      ].filter(Boolean);
                      return parts.join(" + ") || "0";
                    },
                  },
                  { key: "phase", header: "Status", render: (r) => <PhaseBadge s={r.s} /> },
                  {
                    key: "act",
                    header: "Actions",
                    render: (r) => (
                      <RowActions
                        row={r}
                        onPick={(act) => {
                          setSuccess("");
                          setPick({ row: r, act });
                        }}
                      />
                    ),
                  },
                ]}
              />
            </FieldGroup>
            {pick && (
              <ActionPanel
                key={`${pick.row.seriesId}-${pick.act}`}
                row={pick.row}
                act={pick.act}
                onClose={() => setPick(undefined)}
                onDone={() => {
                  setSuccess(`${TITLES[pick.act]}: done.`);
                  setPick(undefined);
                  held.reload();
                }}
              />
            )}
          </>
        )
      )}
    </>
  );
}

function PhaseBadge({ s }: { s: Series }) {
  const p = phaseOf(s);
  if (p === "live")
    return <Badge tone="success">{s.params.exerciseStyle === 0 ? "Exercisable" : "Trading"}</Badge>;
  if (p === "exercise-window") return <Badge tone="warn">Exercise window</Badge>;
  if (p === "expired") return <Badge tone="neutral">Expired</Badge>;
  return <Badge tone="neutral">Finalized</Badge>;
}

function RowActions({ row, onPick }: { row: Row; onPick: (a: Act) => void }) {
  const { ctx, refreshAll } = useTenor();
  const fin = useAction();
  const p = phaseOf(row.s);
  const before = p === "live" || p === "exercise-window";
  return (
    <span className="row-actions">
      {row.long > 0n && canExercise(row.s) && (
        <Button variant="text" onClick={() => onPick("exercise")}>
          Exercise
        </Button>
      )}
      {row.long > 0n && before && (
        <Button variant="text" onClick={() => onPick("transfer")}>
          Transfer
        </Button>
      )}
      {row.long > 0n && row.short > 0n && before && (
        <Button variant="text" onClick={() => onPick("cancel")}>
          Close pair
        </Button>
      )}
      {row.short > 0n && !before && (
        <Button variant="text" onClick={() => onPick("reclaim")}>
          Reclaim
        </Button>
      )}
      {p === "expired" && (
        <Button
          variant="text"
          disabled={fin.busy}
          onClick={() =>
            void fin.run("Finalizing…", "Finalized.", async () => {
              await finalizeSeries(ctx!, row.s.id);
              refreshAll();
            })
          }
        >
          Finalize
        </Button>
      )}
      {fin.error && <span className="field-error">{fin.error}</span>}
    </span>
  );
}

const TITLES: Record<Act, string> = {
  exercise: "Exercise options",
  transfer: "Transfer options",
  cancel: "Close written options",
  reclaim: "Reclaim collateral",
};

function ActionPanel({
  row,
  act,
  onClose,
  onDone,
}: {
  row: Row;
  act: Act;
  onClose: () => void;
  onDone: () => void;
}) {
  const { ctx, session, token, refreshAll } = useTenor();
  const s = row.s;
  const max =
    act === "reclaim"
      ? row.short
      : act === "cancel"
        ? row.long < row.short
          ? row.long
          : row.short
        : row.long;
  const [qty, setQty] = useState(max.toString());
  const [recipient, setRecipient] = useState("");
  const action = useAction();
  let q: bigint | undefined;
  let error: string | undefined;
  try {
    q = parseUnits(qty, 0);
    if (q === 0n || q > max) error = `Enter 1 to ${formatUnits(max, 0)}.`;
  } catch (e) {
    error = (e as Error).message;
  }
  const addrError =
    act === "transfer" && !/^0x[0-9a-fA-F]{40}$/.test(recipient)
      ? "Enter the recipient’s 0x address."
      : undefined;
  const tok = (w: "underlying" | "strike") =>
    token(w === "underlying" ? s.params.underlying : s.params.strikeAsset);
  const ex = q && !error ? exerciseAmounts(s.params, q) : undefined;
  const share =
    q && !error && (act === "cancel" || act === "reclaim") ? poolShare(s.state, q) : undefined;

  const run = () =>
    action.run("Sign with your ML-DSA-87 key…", `${TITLES[act]}: done.`, async () => {
      const self = session!.address;
      if (act === "exercise")
        await authorized(ctx!, "exercise", Op.Exercise, {
          seriesId: s.id,
          quantity: q!,
          limit: ex!.paid,
          recipient: self,
        });
      else if (act === "transfer")
        await authorized(ctx!, "transferPosition", Op.Transfer, {
          seriesId: s.id,
          quantity: q!,
          recipient: recipient as Hex,
        });
      else if (act === "cancel")
        await authorized(ctx!, "cancel", Op.Cancel, {
          seriesId: s.id,
          quantity: q!,
          recipient: self,
        });
      else
        await authorized(ctx!, "reclaim", Op.Reclaim, {
          seriesId: s.id,
          quantity: q!,
          recipient: self,
        });
      onDone();
      refreshAll();
    });

  return (
    <FieldGroup label={`${TITLES[act]}: ${seriesName(s, token)}`}>
      <div className="surface-card pad form-grid">
        <Field
          label="Quantity"
          inputMode="numeric"
          value={qty}
          onChange={(e) => setQty(e.target.value)}
          suffix="options"
          error={error}
        />
        {act === "transfer" && (
          <Field
            label="Recipient address"
            value={recipient}
            onChange={(e) => setRecipient(e.target.value.trim())}
            error={recipient ? addrError : undefined}
          />
        )}
        {act === "exercise" && ex && (
          <Facts
            items={[
              ["You pay from your Tenor balance", fmtAmount(ex.paid, tok(ex.payToken))],
              ["You receive", fmtAmount(ex.received, tok(ex.receiveToken))],
              ["Signed limit", "The signature caps the payment at exactly this amount"],
            ]}
          />
        )}
        {share && (
          <Facts
            items={[
              [
                "Released to your free balance",
                [
                  share.underlying ? fmtAmount(share.underlying, tok("underlying")) : "",
                  share.strike ? fmtAmount(share.strike, tok("strike")) : "",
                ]
                  .filter(Boolean)
                  .join(" + ") || "Nothing",
              ],
              ...(act === "cancel"
                ? ([
                    [
                      "Burned",
                      `${formatUnits(q!, 0)} held + ${formatUnits(q!, 0)} written options`,
                    ],
                  ] as [string, string][])
                : []),
            ]}
          />
        )}
        <div className="actions">
          <Button
            shape="control"
            disabled={action.busy || !!error || !!addrError}
            onClick={() => void run()}
          >
            {act === "exercise"
              ? "Sign and exercise"
              : act === "transfer"
                ? "Sign and transfer"
                : act === "cancel"
                  ? "Sign and close"
                  : "Sign and reclaim"}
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

function SettledFlows({ account }: { account: Address }) {
  const { records, seriesById, token } = useTenor();
  const address = account.toLowerCase();
  const rows = new Map<Address, { asset: Address; paid: bigint; received: bigint }>();
  const premiums = new Map<string, Address>();
  for (const { event, args } of records.data ?? []) {
    if (event === "OrderPosted")
      premiums.set(str(args.orderHash), (args.order as { premiumToken: Address }).premiumToken);
  }
  const add = (asset: Address, kind: "paid" | "received", value: unknown) => {
    if (big(value) === 0n) return;
    const row = rows.get(asset) ?? { asset, paid: 0n, received: 0n };
    row[kind] += big(value);
    rows.set(asset, row);
  };
  for (const { event, args } of records.data ?? []) {
    const series = seriesById(str(args.seriesId));
    if (event === "OrderFilled") {
      const asset = (args.premiumToken as Address | undefined) ?? premiums.get(str(args.orderHash));
      if (!asset) continue;
      const maker = str(args.maker).toLowerCase();
      const taker = str(args.taker).toLowerCase();
      if (maker === address) add(asset, args.makerIsBuyer ? "paid" : "received", args.premium);
      if (taker === address) add(asset, args.makerIsBuyer ? "received" : "paid", args.premium);
    }
    if (series && event === "Exercised") {
      const call = series.params.optionType === 0;
      if (str(args.holder).toLowerCase() === address)
        add(call ? series.params.strikeAsset : series.params.underlying, "paid", args.paid);
      if (str(args.recipient).toLowerCase() === address)
        add(call ? series.params.underlying : series.params.strikeAsset, "received", args.received);
    }
  }
  if (rows.size === 0) return null;
  return (
    <FieldGroup label="Settled premiums and exercise cash flows">
      <DataTable
        caption="Settled premiums and exercise cash flows"
        rows={[...rows.values()]}
        rowKey={(row) => row.asset}
        columns={[
          { key: "asset", header: "Asset", render: (row) => token(row.asset).symbol },
          {
            key: "paid",
            header: "Paid",
            align: "right",
            render: (row) => fmtAmount(row.paid, token(row.asset)),
          },
          {
            key: "received",
            header: "Received",
            align: "right",
            render: (row) => fmtAmount(row.received, token(row.asset)),
          },
          {
            key: "net",
            header: "Net",
            align: "right",
            render: (row) => fmtAmount(row.received - row.paid, token(row.asset)),
          },
        ]}
      />
    </FieldGroup>
  );
}

function Exposure({ rows }: { rows: Row[] }) {
  const { token } = useTenor();
  const pairs = [...new Map(rows.map((r) => [pairKey(r.s), r.s])).values()];
  const [pair, setPair] = useState(pairKey(pairs[0]));
  const active = pairs.find((p) => pairKey(p) === pair) ?? pairs[0];
  const [scope, setScope] = useState<"all" | "live">("live");
  const inPair = rows.filter(
    (r) =>
      pairKey(r.s) === pairKey(active) &&
      (scope === "all" || phaseOf(r.s) === "live" || phaseOf(r.s) === "exercise-window"),
  );
  const u = token(active.params.underlying);
  const k = token(active.params.strikeAsset);

  const legs: Leg[] = inPair.flatMap((r) => {
    const base = {
      kind: kindOf(r.s),
      strike: strikeOf(r.s, token),
      size: sizeOf(r.s, token),
      premium: 0,
    };
    return [
      ...(r.long ? [{ ...base, side: "long" as const, quantity: Number(r.long) }] : []),
      ...(r.short ? [{ ...base, side: "short" as const, quantity: Number(r.short) }] : []),
    ];
  });

  let deliverU = 0n;
  let payK = 0n;
  let rightU = 0n;
  for (const r of inPair) {
    const net = r.short - r.long;
    const ex = exerciseAmounts(r.s.params, net > 0n ? net : -net);
    if (net > 0n) {
      if (kindOf(r.s) === "call") deliverU += ex.received;
      else payK += ex.received;
    } else if (net < 0n) rightU += r.s.params.contractSize * -net;
  }

  const byExpiry = new Map<number, bigint>();
  for (const r of rows)
    byExpiry.set(
      Number(r.s.params.expiry),
      (byExpiry.get(Number(r.s.params.expiry)) ?? 0n) + r.long + r.short,
    );
  const bars = [...byExpiry.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([e, v]) => ({ label: fmtDay(e), value: Number(v), displayValue: formatUnits(v, 0) }));

  return (
    <>
      <div className="toolbar">
        {pairs.length > 1 && (
          <Select
            label="Market"
            value={pairKey(active)}
            onChange={setPair}
            options={pairs.map((p) => ({
              value: pairKey(p),
              label: `${token(p.params.underlying).symbol} / ${token(p.params.strikeAsset).symbol}`,
            }))}
          />
        )}
        <SegmentedTabs
          label="Positions included"
          value={scope}
          onChange={setScope}
          options={[
            { value: "live", label: "Open series" },
            { value: "all", label: "Including expired" },
          ]}
        />
      </div>
      <MetricStrip
        items={[
          {
            label: `Rights held (${u.symbol})`,
            value: formatUnits(rightU, u.decimals),
            detail: "Underlying covered by net long options",
          },
          {
            label: `Max to deliver (${u.symbol})`,
            value: formatUnits(deliverU, u.decimals),
            detail: "If every net short call is exercised",
          },
          {
            label: `Max to pay out (${k.symbol})`,
            value: formatUnits(payK, k.decimals),
            detail: "If every net short put is exercised",
          },
          { label: "Positions", value: inPair.length.toLocaleString("en-US") },
        ]}
      />
      <div className="terminal-grid">
        <div className="col-8">
          {legs.length > 0 ? (
            <PayoffChart
              title={`Value at expiry, ${u.symbol}/${k.symbol} positions (premiums excluded)`}
              legs={legs}
              unit={k.symbol}
              spotUnit={`${k.symbol} per ${u.symbol}`}
            />
          ) : (
            <p className="surface-card pad muted">No open positions in this market.</p>
          )}
        </div>
        <div className="col-4">
          <BarChart
            title="Options by expiry"
            unit="options"
            data={bars}
            emptySummary={
              bars.length === 1
                ? `All ${bars[0].displayValue} options expire on ${bars[0].label}.`
                : undefined
            }
          />
        </div>
      </div>
    </>
  );
}
