import { useId, useMemo, useState, type KeyboardEvent, type PointerEvent } from "react";
import { breakevens, extremes, portfolioPayoff, spotGrid, type Leg } from "../chain/analytics";
import { fmtNumber, fmtSigned } from "./format";

/**
 * Profit and loss at expiry against the underlying's price. The x-axis is a scenario the user
 * explores (no oracle is involved); the curve is exact for physical settlement at the strike.
 * Pointer and arrow keys move a readout; the summary below the chart repeats the key numbers.
 */
export function PayoffChart({
  title,
  legs,
  unit,
  spotUnit,
}: {
  title: string;
  legs: Leg[];
  unit: string;
  spotUnit: string;
}) {
  const titleId = useId();
  const grid = useMemo(() => spotGrid(legs), [legs]);
  const values = useMemo(() => grid.map((s) => portfolioPayoff(legs, s)), [grid, legs]);
  const [cursor, setCursor] = useState<number | null>(null);
  if (!legs.length || grid.length < 2) return null;

  const width = 640;
  const height = 240;
  const left = 76;
  const right = 624;
  const top = 14;
  const bottom = 200;
  const lo = Math.min(0, ...values);
  const hi = Math.max(0, ...values);
  const pad = (hi - lo || 1) * 0.08;
  const yMin = lo - pad;
  const yMax = hi + pad;
  const x = (i: number) => left + (i / (grid.length - 1)) * (right - left);
  const xs = (s: number) => left + ((s - grid[0]) / (grid.at(-1)! - grid[0])) * (right - left);
  const y = (v: number) => bottom - ((v - yMin) / (yMax - yMin)) * (bottom - top);
  const path = values
    .map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`)
    .join(" ");
  const zeroY = y(0);
  const profit = `${path} L${right},${zeroY} L${left},${zeroY} Z`;
  const strikes = [...new Set(legs.map((l) => l.strike))];
  const bes = breakevens(legs);
  const { max, min } = extremes(legs);
  const ticks = [yMin + pad, 0, yMax - pad].filter((v, i, a) => a.indexOf(v) === i);
  const xTicks = [0, Math.floor((grid.length - 1) / 2), grid.length - 1];
  const active = cursor ?? null;

  const move = (e: PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - box.left) / box.width) * width;
    const i = Math.round(((px - left) / (right - left)) * (grid.length - 1));
    setCursor(Math.max(0, Math.min(grid.length - 1, i)));
  };
  const key = (e: KeyboardEvent<SVGSVGElement>) => {
    const step = e.shiftKey ? 10 : 1;
    if (e.key === "ArrowRight")
      setCursor((c) => Math.min(grid.length - 1, (c ?? Math.floor(grid.length / 2)) + step));
    else if (e.key === "ArrowLeft")
      setCursor((c) => Math.max(0, (c ?? Math.floor(grid.length / 2)) - step));
    else if (e.key === "Escape") setCursor(null);
    else return;
    e.preventDefault();
  };

  return (
    <section className="section-group" aria-labelledby={titleId}>
      <div className="chart-head">
        <h2 id={titleId} className="group-label">
          {title}
        </h2>
        <div className="chart-legend" aria-live="polite">
          {active === null ? (
            <span className="muted">Point or use arrow keys to read a price</span>
          ) : (
            <span>
              At {fmtNumber(grid[active], 2)} {spotUnit}:{" "}
              <b className={values[active] >= 0 ? "gain" : "loss"}>{fmtSigned(values[active])}</b>{" "}
              {unit}
            </span>
          )}
        </div>
      </div>
      <div className="surface-card chart-card">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="chart-svg payoff"
          role="img"
          aria-label={`${title}. Profit or loss in ${unit} against the underlying price in ${spotUnit}.`}
          tabIndex={0}
          onPointerMove={move}
          onPointerLeave={() => setCursor(null)}
          onKeyDown={key}
        >
          <clipPath id={`${titleId}-above`}>
            <rect x={left} y={top} width={right - left} height={Math.max(0, zeroY - top)} />
          </clipPath>
          <clipPath id={`${titleId}-below`}>
            <rect x={left} y={zeroY} width={right - left} height={Math.max(0, bottom - zeroY)} />
          </clipPath>
          {ticks.map((v) => (
            <g key={v}>
              <line
                x1={left}
                x2={right}
                y1={y(v)}
                y2={y(v)}
                className={v === 0 ? "chart-zero" : "chart-grid"}
              />
              <text x={left - 8} y={y(v) + 4} textAnchor="end" className="chart-tick">
                {fmtSigned(v, 1)}
              </text>
            </g>
          ))}
          <path d={profit} className="payoff-gain" clipPath={`url(#${titleId}-above)`} />
          <path d={profit} className="payoff-loss" clipPath={`url(#${titleId}-below)`} />
          {strikes.map((k) => (
            <g key={k}>
              <line x1={xs(k)} x2={xs(k)} y1={top} y2={bottom} className="chart-strike" />
              <text x={xs(k)} y={top + 10} textAnchor="middle" className="chart-tick">
                K {fmtNumber(k, 2)}
              </text>
            </g>
          ))}
          <path
            d={path}
            fill="none"
            stroke="var(--accent)"
            strokeWidth="2.25"
            strokeLinejoin="round"
          />
          {bes
            .filter((b) => b >= grid[0] && b <= grid.at(-1)!)
            .map((b) => (
              <circle key={b} cx={xs(b)} cy={zeroY} r="4" className="chart-breakeven" />
            ))}
          {xTicks.map((i) => (
            <text
              key={i}
              x={x(i)}
              y={height - 14}
              textAnchor={i === 0 ? "start" : i === grid.length - 1 ? "end" : "middle"}
              className="chart-tick"
            >
              {fmtNumber(grid[i], 2)}
            </text>
          ))}
          <text x={(left + right) / 2} y={height - 1} textAnchor="middle" className="chart-tick">
            Underlying price at expiry ({spotUnit})
          </text>
          {active !== null && (
            <g pointerEvents="none">
              <line x1={x(active)} x2={x(active)} y1={top} y2={bottom} className="chart-cursor" />
              <circle cx={x(active)} cy={y(values[active])} r="4.5" fill="var(--accent)" />
            </g>
          )}
        </svg>
      </div>
      <dl className="facts">
        <div>
          <dt>Breakeven</dt>
          <dd>
            {bes.length
              ? bes.map((b) => `${fmtNumber(b, 2)} ${spotUnit}`).join(", ")
              : "None in range"}
          </dd>
        </div>
        <div>
          <dt>Maximum gain</dt>
          <dd>{Number.isFinite(max) ? `${fmtSigned(max)} ${unit}` : "Unlimited"}</dd>
        </div>
        <div>
          <dt>Maximum loss</dt>
          <dd>{Number.isFinite(min) ? `${fmtSigned(min)} ${unit}` : "Unlimited"}</dd>
        </div>
      </dl>
    </section>
  );
}
