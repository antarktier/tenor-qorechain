import { BookOpenCheck, Briefcase, FilePlus2, Landmark, Table2 } from "lucide-react";
import { AppShell, Badge, SegmentedTabs, type NavItem } from "./components";
import type { Deployment } from "./chain/types";
import { ChainPage } from "./pages/ChainPage";
import { CollateralPage } from "./pages/CollateralPage";
import { IssuePage } from "./pages/IssuePage";
import { PortfolioPage } from "./pages/PortfolioPage";
import { RecordsPage } from "./pages/RecordsPage";
import { TradePage } from "./pages/TradePage";
import { navigate, usePath } from "./router";
import { DeploymentGate, TenorProvider, useTenor } from "./state";
import { SessionSummary } from "./ui/Connect";

type Route = "chain" | "issue" | "portfolio" | "collateral" | "records";

const NAV: NavItem<Route>[] = [
  { id: "chain", label: "Options chain", icon: <Table2 size={18} aria-hidden="true" /> },
  { id: "issue", label: "Issue", icon: <FilePlus2 size={18} aria-hidden="true" /> },
  { id: "portfolio", label: "Portfolio", icon: <Briefcase size={18} aria-hidden="true" /> },
  { id: "collateral", label: "Collateral", icon: <Landmark size={18} aria-hidden="true" /> },
  { id: "records", label: "Records", icon: <BookOpenCheck size={18} aria-hidden="true" /> },
];
const PATHS: Record<Route, string> = {
  chain: "/",
  issue: "/issue",
  portfolio: "/portfolio",
  collateral: "/collateral",
  records: "/records",
};

export function routeOf(path: string): { route: Route; seriesId?: string } {
  const trade = path.match(/^\/trade\/(0x[0-9a-fA-F]{64})\/?$/);
  if (trade) return { route: "chain", seriesId: trade[1] };
  const hit = (Object.entries(PATHS) as [Route, string][]).find(
    ([, p]) => p !== "/" && path.startsWith(p),
  );
  return { route: hit?.[0] ?? "chain" };
}

function Mark() {
  return (
    <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true" className="brand-mark">
      <rect x="2" y="2" width="18" height="18" rx="5" fill="var(--accent)" />
      <path
        d="M6.5 7.5h9M11 7.5v8"
        stroke="var(--on-accent)"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
    </svg>
  );
}

function Shell() {
  const path = usePath();
  const { route, seriesId } = routeOf(path);
  const { deployments, d, setNetwork } = useTenor();
  const topBar = (
    <>
      {deployments.length > 1 ? (
        <SegmentedTabs
          label="Deployment"
          value={d.tenor}
          onChange={(n) => setNetwork(n)}
          options={deployments.map((x) => ({
            value: x.tenor,
            label:
              x.network === "local"
                ? "Local devnet"
                : x.version === 2
                  ? "Diana testnet"
                  : "Diana v1",
          }))}
        />
      ) : (
        <Badge tone={d.network === "diana" ? "info" : "warn"}>
          {d.network === "diana" ? "QoreChain Diana testnet" : "Local devnet · test signatures"}
        </Badge>
      )}
      <SessionSummary />
    </>
  );
  return (
    <AppShell<Route>
      brandName="Tenor"
      brandMark={<Mark />}
      nav={NAV}
      active={route}
      onNavigate={(r) => navigate(PATHS[r])}
      topBar={topBar}
      wide
    >
      {seriesId ? (
        <TradePage id={seriesId} />
      ) : route === "chain" ? (
        <>
          <h1 data-page-title tabIndex={-1}>
            Options chain
          </h1>
          <ChainPage />
        </>
      ) : route === "issue" ? (
        <IssuePage />
      ) : route === "portfolio" ? (
        <PortfolioPage />
      ) : route === "collateral" ? (
        <CollateralPage />
      ) : (
        <RecordsPage />
      )}
    </AppShell>
  );
}

export function App({ deployments }: { deployments?: Deployment[] }) {
  if (deployments)
    return (
      <TenorProvider deployments={deployments}>
        <Shell />
      </TenorProvider>
    );
  return (
    <DeploymentGate>
      {(loaded) => (
        <TenorProvider deployments={loaded}>
          <Shell />
        </TenorProvider>
      )}
    </DeploymentGate>
  );
}
