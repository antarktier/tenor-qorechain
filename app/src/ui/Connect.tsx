import { useState } from "react";
import { Badge, Button, Select } from "../components";
import { DEV_ACCOUNTS } from "../chain/wallet";
import { useTenor } from "../state";
import { ActionStatus, useAction } from "./forms";
import { shortHex } from "./format";

export function Connect({ compact = false }: { compact?: boolean }) {
  const { d, connect } = useTenor();
  const [dev, setDev] = useState("0");
  const action = useAction();
  const local = d.network === "local";
  return (
    <div className={compact ? "connect compact" : "connect surface-card pad"}>
      {!compact && (
        <p className="muted">
          {local
            ? "Local devnet: development accounts sign with the test precompile, not real ML-DSA-87."
            : "Connect QoreX. Every trade, exercise and withdrawal is authorized with your ML-DSA-87 key."}
        </p>
      )}
      {local && (
        <Select
          label="Account"
          hideLabel={compact}
          value={dev}
          onChange={setDev}
          options={Array.from({ length: DEV_ACCOUNTS }, (_, i) => ({
            value: String(i),
            label: `Development account ${i + 1}`,
          }))}
        />
      )}
      <Button
        shape="control"
        size={compact ? "compact" : "default"}
        disabled={action.busy}
        onClick={() => void action.run("Connecting…", "Connected.", () => connect(Number(dev)))}
      >
        {local ? "Use account" : "Connect QoreX"}
      </Button>
      {action.error && <ActionStatus action={action} />}
    </div>
  );
}

export function SessionSummary() {
  const { session, key, d, disconnect } = useTenor();
  if (!session) return <Connect compact />;
  const proven = key?.registered && key.possessionProven && key.algorithmId === 1;
  return (
    <div className="session">
      <span className="mono" title={session.address}>
        {shortHex(session.address)}
      </span>
      <Badge tone={proven ? "success" : "warn"}>
        {proven
          ? d.network === "local"
            ? "Test key registered"
            : "ML-DSA-87 key proven"
          : "No proven PQC key"}
      </Badge>
      <Button variant="text" onClick={disconnect}>
        Disconnect
      </Button>
    </div>
  );
}
