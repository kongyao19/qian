import { useState } from "react";
import { Plus } from "lucide-react";
import { formatMoney } from "../lib/utils";
import { DonutRing } from "./donut-ring";
import { UnrealizedGain } from "./investment-gain";
import { categoryPercentage, donutSliceColor, formatPercentage } from "./spending-donut";
import { Button, Card } from "./ui";

type Holding = { id: string; name: string; balance: number; invested: number; unrealized: number };

export function InvestmentHoldings({ holdings, currency, onAddHolding, onUpdateValue }: {
  holdings: Holding[]; currency: string; onAddHolding: () => void; onUpdateValue: (holdingId: string) => void;
}) {
  const [activeId, setActiveId] = useState<string | null>(null);
  const ordered = [...holdings].sort((a, b) => b.balance - a.balance);
  const positive = ordered.filter((holding) => holding.balance > 0);
  const total = positive.reduce((sum, holding) => sum + holding.balance, 0);
  const hasNegativeBalance = holdings.some((holding) => holding.balance < 0);
  const active = ordered.find((holding) => holding.id === activeId);
  const money = (amount: number) => formatMoney(amount, currency);
  const colors = new Map(positive.map(({ id }, index) => [id, donutSliceColor(index, positive.length)]));

  return (
    <section className="investment-holdings" aria-labelledby="account-holdings-heading">
      <div className="investment-grid">
        <Card className="investment-overview">
          <div className="panel-header">
            <h2 id="account-holdings-heading">Holdings</h2>
            <Button type="button" className="panel-add" size="icon" aria-label="Add holding" title="Add holding" onClick={onAddHolding}><Plus size={17} /></Button>
          </div>
          {holdings.length === 0 && <p className="field-hint">No holdings yet.</p>}
          <div className="investment-account-list">
            {ordered.map(({ id, name, balance, invested, unrealized }) => (
              <button
                type="button" className={`investment-account-row${activeId === id ? " is-active" : ""}`} key={id}
                onMouseEnter={() => setActiveId(id)} onMouseLeave={() => setActiveId(null)}
                onFocus={() => setActiveId(id)} onBlur={() => setActiveId(null)}
                onClick={() => onUpdateValue(id)}
              >
                <span>
                  <strong className="holding-row-name" title={name}>
                    <i className="portfolio-swatch" style={{ backgroundColor: colors.get(id) }} aria-hidden="true" />
                    {name}
                  </strong>
                  <small>{money(invested)} invested</small>
                </span>
                <strong className="money">{money(balance)}</strong>
                <UnrealizedGain amount={unrealized} rate={invested > 0 ? unrealized / invested : null} currency={currency} />
              </button>
            ))}
          </div>
        </Card>
        <Card className="portfolio-allocation holding-chart">
          <div className="panel-header"><h2>Holding allocation</h2></div>
          <div className="portfolio-chart">
            <div className="donut-area">
              <DonutRing
                label="Holding allocation chart" activeId={activeId} onActivate={setActiveId} onSelect={onUpdateValue}
                slices={positive.map(({ id, name, balance }) => {
                  const share = categoryPercentage(balance, total);
                  return { id, share, color: colors.get(id), label: `${name}: ${money(balance)}, ${formatPercentage(share)}` };
                })}
              />
              <div className="donut-center" aria-live="polite">
                <span className={active ? "donut-active-name" : undefined}>{active?.name ?? (hasNegativeBalance ? "Value shown" : "Holdings value")}</span>
                <strong className="money">{money(active?.balance ?? total)}</strong>
                {active && active.balance >= 0 && <small>{formatPercentage(categoryPercentage(active.balance, total))}</small>}
              </div>
            </div>
          </div>
          {hasNegativeBalance && <p className="portfolio-note">Shares use positive holding values.</p>}
        </Card>
      </div>
    </section>
  );
}
