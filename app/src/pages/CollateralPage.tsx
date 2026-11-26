import { useState } from "react";
import type { Hex } from "viem";
import { authorized, claimFaucet, deposit, faucetInfo } from "../chain/actions";
import { tokenBalances, type TokenBalances } from "../chain/client";
import { formatUnits, parseUnits } from "../chain/math";
import { Op, type Token } from "../chain/types";
import {
  Button,
  DataTable,
  Disclosure,
  FieldGroup,
  GroupedList,
  SegmentedTabs,
  Select,
} from "../components";
import { useLoad, useTenor } from "../state";
import { Connect } from "../ui/Connect";
import { ActionStatus, Field, useAction } from "../ui/forms";

export function CollateralPage() {
  const { session, d, client, series } = useTenor();
  const balances = useLoad(
    session
      ? () =>
          Promise.all(
            d.tokens.map(async (t) => ({
              t,
              b: await tokenBalances(client, d.tenor, t.address, session.address),
              faucet: await faucetInfo(client, t.address, session.address),
            })),
          )
      : undefined,
    [session?.address, d.tenor],
    10_000,
  );
  if (!session)
    return (
      <>
        <h1 data-page-title tabIndex={-1}>
          Collateral
        </h1>
        <Connect />
      </>
    );

  const locked = (t: Token) =>
    (series.data ?? []).reduce((sum, s) => {
      if (s.params.underlying.toLowerCase() === t.address.toLowerCase())
        return sum + s.state.poolUnderlying;
      if (s.params.strikeAsset.toLowerCase() === t.address.toLowerCase())
        return sum + s.state.poolStrike;
      return sum;
    }, 0n);

  return (
    <>
      <h1 data-page-title tabIndex={-1}>
        Collateral
      </h1>
      {balances.error && !balances.data && (
        <p className="banner error" role="alert">
          {balances.error}
        </p>
      )}
      <FieldGroup label="Balances">
        <DataTable
          caption="Token balances"
          rows={balances.data ?? []}
          rowKey={(r) => r.t.address}
          columns={[
            { key: "t", header: "Token", render: (r) => r.t.symbol },
            {
              key: "w",
              header: "In your wallet",
              align: "right",
              render: (r) => formatUnits(r.b.wallet, r.t.decimals),
            },
            {
              key: "f",
              header: "Free in Tenor",
              align: "right",
              render: (r) => formatUnits(r.b.free, r.t.decimals),
            },
            {
              key: "l",
              header: "Locked in all pools",
              align: "right",
              render: (r) => formatUnits(locked(r.t), r.t.decimals),
            },
            ...(balances.data?.some((r) => r.faucet)
              ? [
                  {
                    key: "faucet",
                    header: "Test tokens",
                    render: (r: { t: Token; faucet?: { amount: bigint; availableAt: number } }) => (
                      <FaucetButton t={r.t} info={r.faucet} onDone={balances.reload} />
                    ),
                  },
                ]
              : []),
          ]}
        />
      </FieldGroup>
      <p className="field-hint">
        Free balance pays premiums and exercise costs and backs new options. Collateral backing
        written options stays locked in each series pool until exercise, closing or reclaim after
        expiry.
      </p>
      <MoveFunds balances={balances.data} onDone={balances.reload} />
      <NonceReset />
    </>
  );
}

function FaucetButton({
  t,
  info,
  onDone,
}: {
  t: Token;
  info?: { amount: bigint; availableAt: number };
  onDone: () => void;
}) {
  const { ctx } = useTenor();
  const action = useAction();
  if (!info) return <span className="muted">—</span>;
  const wait = info.availableAt - Math.floor(Date.now() / 1000);
  if (wait > 0)
    return (
      <span className="muted">
        Again in {Math.ceil(wait / 3600)} h <ActionStatus action={action} />
      </span>
    );
  return (
    <span className="row-actions">
      <Button
        variant="text"
        disabled={action.busy}
        onClick={() =>
          void action.run(
            "Requesting…",
            `Received ${formatUnits(info.amount, t.decimals)} ${t.symbol}.`,
            async () => {
              await claimFaucet(ctx!, t.address);
              onDone();
            },
          )
        }
      >
        Get {formatUnits(info.amount, t.decimals)} {t.symbol}
      </Button>
      {action.error && <span className="field-error">{action.error}</span>}
    </span>
  );
}

function MoveFunds({
  balances,
  onDone,
}: {
  balances?: { t: Token; b: TokenBalances }[];
  onDone: () => void;
}) {
  const { d, ctx, session } = useTenor();
  const [mode, setMode] = useState<"deposit" | "withdraw">("deposit");
  const [tokenAddr, setTokenAddr] = useState<string>(d.tokens[0]?.address ?? "");
  const [amount, setAmount] = useState("");
  const [to, setTo] = useState("");
  const action = useAction();
  const row = balances?.find((r) => r.t.address === tokenAddr);
  const t = d.tokens.find((x) => x.address === tokenAddr);
  let units: bigint | undefined;
  let error: string | undefined;
  if (amount && t) {
    try {
      units = parseUnits(amount, t.decimals);
      const cap = mode === "deposit" ? row?.b.wallet : row?.b.free;
      if (units === 0n) error = "Enter an amount above zero.";
      else if (cap !== undefined && units > cap)
        error = `You have ${formatUnits(cap, t.decimals)} ${t.symbol} ${mode === "deposit" ? "in your wallet" : "free in Tenor"}.`;
    } catch (e) {
      error = (e as Error).message;
    }
  }
  const toError =
    mode === "withdraw" && to && !/^0x[0-9a-fA-F]{40}$/.test(to)
      ? "Enter a 0x address with 40 hex characters."
      : undefined;

  return (
    <FieldGroup label="Move funds">
      <div className="surface-card pad form-grid">
        <SegmentedTabs
          label="Direction"
          value={mode}
          onChange={(m) => {
            setMode(m);
            action.clear();
          }}
          options={[
            { value: "deposit", label: "Deposit" },
            { value: "withdraw", label: "Withdraw" },
          ]}
        />
        <div className="form-row">
          <Select
            label="Token"
            value={tokenAddr}
            onChange={setTokenAddr}
            options={d.tokens.map((x) => ({ value: x.address as string, label: x.symbol }))}
          />
          <Field
            label="Amount"
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            suffix={t?.symbol}
            error={error}
          />
        </div>
        {mode === "withdraw" && (
          <Field
            label="Send to (optional)"
            placeholder={session?.address}
            value={to}
            onChange={(e) => setTo(e.target.value.trim())}
            error={toError}
            hint="Leave empty to withdraw to your own wallet."
          />
        )}
        <p className="field-hint">
          {mode === "deposit"
            ? "Deposits need a token approval first if the allowance is too low; your wallet asks for both."
            : "Withdrawals are authorized with your ML-DSA-87 key; only free balance can leave."}
        </p>
        <div className="actions">
          <Button
            shape="control"
            disabled={!units || !!error || !!toError || action.busy}
            onClick={() =>
              void action.run(
                mode === "deposit"
                  ? "Confirm the approval and deposit in your wallet…"
                  : "Sign the withdrawal with your ML-DSA-87 key…",
                mode === "deposit" ? "Deposited." : "Withdrawn.",
                async () => {
                  if (mode === "deposit")
                    await deposit(ctx!, t!.address, units!, row?.b.allowance ?? 0n);
                  else
                    await authorized(ctx!, "withdraw", Op.Withdraw, {
                      asset: t!.address,
                      quantity: units!,
                      recipient: (to || session!.address) as Hex,
                    });
                  setAmount("");
                  onDone();
                },
              )
            }
          >
            {mode === "deposit" ? "Deposit" : "Sign and withdraw"}
          </Button>
        </div>
        <ActionStatus action={action} />
      </div>
    </FieldGroup>
  );
}

function NonceReset() {
  const { ctx, refreshAll } = useTenor();
  const action = useAction();
  return (
    <GroupedList>
      <Disclosure summary="Revoke every open order and unused signature">
        <div className="form-grid">
          <p>
            Raises your minimum nonce on chain. Every order and authorization you signed before now
            stops working, including orders other people could still fill.
          </p>
          <div className="actions">
            <Button
              variant="secondary"
              shape="control"
              disabled={action.busy}
              onClick={() =>
                void action.run(
                  "Sign with your ML-DSA-87 key…",
                  "All earlier orders and signatures are revoked.",
                  async () => {
                    await authorized(ctx!, "raiseMinNonce", Op.BumpNonce, {
                      quantity: BigInt(Date.now()) * 1_000_000n,
                    });
                    refreshAll();
                  },
                )
              }
            >
              Revoke all
            </Button>
          </div>
          <ActionStatus action={action} />
        </div>
      </Disclosure>
    </GroupedList>
  );
}
