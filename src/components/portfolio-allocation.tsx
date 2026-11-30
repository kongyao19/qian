import { useMemo, useState } from "react";
import { formatMoney } from "../lib/utils";
import { DonutRing } from "./donut-ring";
import { categoryPercentage, formatPercentage } from "./spending-donut";
import { Card } from "./ui";

type Holding = { id: string; name: string; color: string; currentValue: number | null };

export function PortfolioAllocation({ holdings, currency, onOpenAccount }: {
  holdings: Holding[];
  currency: string;
  onOpenAccount: (id: string) => void;
}) {
  const [activeId, setActiveId] = useState<string | null>(null);
  const ordered = useMemo(
    () => [...holdings].sort((a, b) => (b.currentValue ?? -Infinity) - (a.currentValue ?? -Infinity)),
    [holdings],
  );
  const positive = ordered.filter((item) => (item.currentValue ?? 0) > 0);
  const total = positive.reduce((sum, item) => sum + (item.currentValue ?? 0), 0);
  const excluded = holdings.some(({ currentValue }) => currentValue === null || currentValue < 0);
  const slices = positive.map(({ id, name, color, currentValue }) => {
    const value = currentValue ?? 0;
    const share = categoryPercentage(value, total);
    return { id, share, color, label: `${name}: ${formatMoney(value, currency)}, ${formatPercentage(share)}` };
  });
  const active = holdings.find(({ id }) => id === activeId);
  const centerValue = active ? active.currentValue : total || null;

  return (
    <Card className="portfolio-allocation">
      <div className="panel-header"><h2>Portfolio allocation</h2></div>
      <div className="portfolio-chart">
        <div className="donut-area">
          <DonutRing
            label="Portfolio allocation chart"
            slices={slices}
            activeId={activeId}
            onActivate={setActiveId}
            onSelect={onOpenAccount}
          />
          <div className="donut-center" aria-live="polite" role={active ? "tooltip" : undefined}>
            <span className={active ? "donut-active-name" : undefined}>
              {active?.name ?? (total === 0 ? "No positive value" : excluded ? "Value shown" : "Portfolio value")}
            </span>
            {centerValue !== null && <strong className="money">{formatMoney(centerValue, currency)}</strong>}
            {active && <small>{allocationLabel(active.currentValue, total)}</small>}
          </div>
        </div>
        <ul className="portfolio-legend" aria-label="Allocation by investment account">
          {ordered.map(({ id, name, color, currentValue }) => (
            <li key={id}>
              <button
                type="button"
                className={activeId === id ? "is-active" : undefined}
                onMouseEnter={() => setActiveId(id)}
                onMouseLeave={() => setActiveId(null)}
                onFocus={() => setActiveId(id)}
                onBlur={() => setActiveId(null)}
                onClick={() => onOpenAccount(id)}
              >
                <span className="portfolio-swatch" style={{ backgroundColor: color }} aria-hidden="true" />
                <span className="legend-category line-clamp-2" title={name}>{name}</span>
                <strong className="money">{allocationLabel(currentValue, total)}</strong>
              </button>
            </li>
          ))}
        </ul>
      </div>
      {excluded && <p className="portfolio-note">Shares use available, positive MYR values.</p>}
    </Card>
  );
}

function allocationLabel(value: number | null, total: number): string {
  if (value === null) return "MYR unavailable";
  if (value < 0) return "Negative value";
  return formatPercentage(categoryPercentage(value, total));
}
