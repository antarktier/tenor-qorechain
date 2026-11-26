import { useMemo, useState } from "react";
import type { Hex } from "viem";
import { authorized, createSeries } from "../chain/actions";
import { collateralFor, formatUnits, parseUnits, strikeToWad } from "../chain/math";
import { tokenBalances } from "../chain/client";
import { seriesIdOf } from "../chain/encode";
import { Op, type SeriesParams } from "../chain/types";
import { Button, FieldGroup, FilterChips, SegmentedTabs, Select } from "../components";
import { navigate } from "../router";
import { useLoad, useTenor } from "../state";
import { ActionStatus, Facts, Field, useAction } from "../ui/forms";
import { fmtAmount, fmtExpiry, phaseOf, seriesName } from "../ui/format";
import { Connect } from "../ui/Connect";

const TENORS = [
  { value: "1", label: "1 day" },
  { value: "7", label: "1 week" },
  { value: "30", label: "1 month" },
  { value: "90", label: "3 months" },
  { value: "custom", label: "Custom" },
];

/** Expiries land on 08:00 UTC so equal choices made on different days still share a series. */
export function expiryAfter(days: number, now = Date.now()): number {
  const target = new Date(now + days * 86400_000);
  target.setUTCHours(8, 0, 0, 0);
  if (target.getTime() <= now + 3600_000) target.setUTCDate(target.getUTCDate() + 1);
  return Math.floor(target.getTime() / 1000);
}

export function IssuePage() {
  return (
    <>
      <h1 data-page-title tabIndex={-1}>
        Issue options
      </h1>
      <div className="terminal-grid">
        <div className="col-6 stack">
          <CreateSeries />
        </div>
        <div className="col-6 stack">
          <WriteOptions />
        </div>
      </div>
    </>
  );
}

function CreateSeries() {
  const { d, ctx, seriesById, refreshAll } = useTenor();
  const tokens = d.tokens;
  const [underlying, setUnderlying] = useState<string>(tokens[0]?.address ?? "");
  const [strikeAsset, setStrikeAsset] = useState<string>(
    tokens[1]?.address ?? tokens[0]?.address ?? "",
  );
  const [strike, setStrike] = useState("");
  const [size, setSize] = useState("1");
  const [tenor, setTenor] = useState("30");
  const [customDays, setCustomDays] = useState("14");
  const [kind, setKind] = useState<"0" | "1">("0");
  const [style, setStyle] = useState<"0" | "1">("0");
  const action = useAction();
  const uTok = tokens.find((t) => t.address === underlying);
  const kTok = tokens.find((t) => t.address === strikeAsset);

  const built = useMemo((): { params: SeriesParams; id: Hex } | { error: string } => {
    if (!uTok || !kTok) return { error: "Choose both assets." };
    if (uTok.address === kTok.address)
      return { error: "The underlying and strike asset must differ." };
    try {
      const days = tenor === "custom" ? Number(customDays) : Number(tenor);
      if (!(days >= 1 && days <= 730)) return { error: "Expiry must be 1 to 730 days away." };
      const params: SeriesParams = {
        underlying: uTok.address,
        strikeAsset: kTok.address,
        strikePrice: strikeToWad(strike, uTok.decimals, kTok.decimals),
        contractSize: parseUnits(size, uTok.decimals),
        expiry: BigInt(expiryAfter(days)),
        optionType: Number(kind) as 0 | 1,
        exerciseStyle: Number(style) as 0 | 1,
      };
      if (params.strikePrice === 0n || params.contractSize === 0n)
        return { error: "Strike and contract size must be above zero." };
      if ((params.contractSize * params.strikePrice) / 10n ** 18n === 0n)
        return { error: "One option must be worth at least one base unit of the strike asset." };
      return { params, id: seriesIdOf(params) };
    } catch (e) {
      return { error: (e as Error).message };
    }
  }, [uTok, kTok, strike, size, tenor, customDays, kind, style]);

  const existing = "id" in built ? seriesById(built.id) : undefined;
  const tokenOptions = tokens.map((t) => ({ value: t.address as string, label: t.symbol }));

  return (
    <FieldGroup label="Create a series">
      <div className="surface-card pad form-grid">
        <div className="form-row">
          <Select
            label="Underlying"
            value={underlying}
            onChange={setUnderlying}
            options={tokenOptions}
          />
          <Select
            label="Strike asset"
            value={strikeAsset}
            onChange={setStrikeAsset}
            options={tokenOptions}
          />
        </div>
        <SegmentedTabs
          label="Option type"
          value={kind}
          onChange={setKind}
          options={[
            { value: "0", label: "Call: right to buy" },
            { value: "1", label: "Put: right to sell" },
          ]}
        />
        <div className="form-row">
          <Field
            label={`Strike price (${kTok?.symbol ?? ""} per ${uTok?.symbol ?? ""})`}
            inputMode="decimal"
            value={strike}
            onChange={(e) => setStrike(e.target.value)}
            suffix={kTok?.symbol}
          />
          <Field
            label="Contract size (per option)"
            inputMode="decimal"
            value={size}
            onChange={(e) => setSize(e.target.value)}
            suffix={uTok?.symbol}
          />
        </div>
        <FilterChips label="Expiry" value={tenor} onChange={setTenor} options={TENORS} />
        {tenor === "custom" && (
          <Field
            label="Days until expiry"
            inputMode="numeric"
            value={customDays}
            onChange={(e) => setCustomDays(e.target.value)}
            suffix="days"
            hint="1 to 730 days. Expiry is set to 08:00 UTC."
          />
        )}
        <SegmentedTabs
          label="Exercise style"
          value={style}
          onChange={setStyle}
          options={[
            { value: "0", label: "American: any time" },
            { value: "1", label: "European: final hour" },
          ]}
        />
        {"id" in built ? (
          <Facts
            items={[
              ["Expires", fmtExpiry(built.params.expiry)],
              ["Series id", <span className="mono wrap">{built.id}</span>],
              [
                "Status",
                existing
                  ? "Already exists. Identical terms always share one series."
                  : "New series",
              ],
            ]}
          />
        ) : (
          strike && <p className="field-error">{built.error}</p>
        )}
        <div className="actions">
          {existing ? (
            <Button shape="control" onClick={() => navigate(`/trade/${existing.id}`)}>
              Open this series
            </Button>
          ) : (
            <Button
              shape="control"
              disabled={!ctx || action.busy || !("id" in built)}
              onClick={() =>
                void action.run(
                  "Creating the series…",
                  "Series created. You can now write and trade it.",
                  async () => {
                    if (!("id" in built)) return;
                    await createSeries(ctx!, built.params);
                    refreshAll();
                  },
                )
              }
            >
              Create series
            </Button>
          )}
          {!ctx && <span className="muted">Connect a wallet first.</span>}
        </div>
        <ActionStatus action={action} />
      </div>
    </FieldGroup>
  );
}

function WriteOptions() {
  const { series, ctx, session, token, d, client, refreshAll } = useTenor();
  const live = (series.data ?? []).filter(
    (s) => phaseOf(s) === "live" || phaseOf(s) === "exercise-window",
  );
  const [id, setId] = useState("");
  const s = live.find((x) => x.id === id) ?? live[0];
  const [qty, setQty] = useState("1");
  const [recipient, setRecipient] = useState("");
  const action = useAction();
  const need = useMemo(() => {
    if (!s) return undefined;
    try {
      const q = parseUnits(qty, 0);
      return q > 0n ? { q, ...collateralFor(s.params, q) } : undefined;
    } catch {
      return undefined;
    }
  }, [s, qty]);
  const cTok =
    s && need
      ? token(need.token === "underlying" ? s.params.underlying : s.params.strikeAsset)
      : undefined;
  const bal = useLoad(
    session && cTok
      ? () => tokenBalances(client, d.tenor, cTok.address, session.address)
      : undefined,
    [session?.address, cTok?.address],
    10_000,
  );
  const short = need && bal.data ? bal.data.free < need.amount : false;
  const recipientError =
    recipient && !/^0x[0-9a-fA-F]{40}$/.test(recipient)
      ? "Enter a 0x address with 40 hex characters."
      : undefined;

  if (!session) return <Connect />;
  if (!live.length)
    return (
      <p className="surface-card pad muted">Create a series first; writing needs a live series.</p>
    );

  return (
    <FieldGroup label="Write options">
      <div className="surface-card pad form-grid">
        <Select
          label="Series"
          value={s?.id ?? ""}
          onChange={setId}
          options={live.map((x) => ({
            value: x.id,
            label: `${seriesName(x, token)} · ${fmtExpiry(x.params.expiry)}`,
          }))}
        />
        <Field
          label="Quantity"
          inputMode="numeric"
          value={qty}
          onChange={(e) => setQty(e.target.value)}
          suffix="options"
        />
        <Field
          label="Send the options to (optional)"
          placeholder={session.address}
          value={recipient}
          onChange={(e) => setRecipient(e.target.value.trim())}
          error={recipientError}
          hint="Leave empty to keep them. You keep the writer obligation either way."
        />
        {need && cTok && (
          <Facts
            items={[
              ["Collateral locked", fmtAmount(need.amount, cTok)],
              ["Free in Tenor", bal.data ? fmtAmount(bal.data.free, cTok) : "—"],
            ]}
          />
        )}
        {short && (
          <p className="field-error">
            Not enough free {cTok?.symbol}. Deposit at least{" "}
            {need && bal.data ? formatUnits(need.amount - bal.data.free, cTok!.decimals) : ""}{" "}
            {cTok?.symbol} under Collateral.
          </p>
        )}
        <div className="actions">
          <Button
            shape="control"
            disabled={action.busy || !need || short || !!recipientError}
            onClick={() =>
              void action.run(
                "Sign with your ML-DSA-87 key…",
                "Written. Collateral is locked until exercise, cancellation or reclaim.",
                async () => {
                  await authorized(ctx!, "write", Op.Write, {
                    seriesId: s!.id,
                    quantity: need!.q,
                    recipient: (recipient || session.address) as Hex,
                  });
                  bal.reload();
                  refreshAll();
                },
              )
            }
          >
            Lock collateral and write
          </Button>
          {short && (
            <Button variant="secondary" shape="control" onClick={() => navigate("/collateral")}>
              Deposit collateral
            </Button>
          )}
        </div>
        <ActionStatus action={action} />
      </div>
    </FieldGroup>
  );
}
