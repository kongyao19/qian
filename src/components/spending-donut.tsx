import { useState, type KeyboardEvent } from "react";
import { formatMoney } from "../lib/utils";

export type SpendingCategoryDatum = {
  category: string;
  amount: number;
  transactionCount: number;
  colorKey: string;
};

// Muted, warm colours that complement the cream-and-gold UI. Alternate warm
// and cool tones so neighbouring slices remain easy to tell apart.
const spendingPalette = [
  "#C99A38", // honey gold
  "#548B80", // eucalyptus teal
  "#CB8065", // terracotta
  "#6C8FAC", // dusty blue
  "#98A16C", // sage
  "#B87588", // dusty rose
  "#9583AC", // muted lavender
  "#54717F", // slate blue
  "#8B653F", // walnut
  "#B5B984", // pale olive
  "#8F4F66", // mulberry
  "#80B5AB", // sea glass
  "#E0B77C", // sand
  "#666B98", // muted indigo
  "#A85D3A", // burnt sienna
];

export function stableCategoryColor(key: string): string {
  let hash = 2166136261;
  for (let index = 0; index < key.length; index += 1) {
    hash ^= key.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  const unsigned = hash >>> 0;
  return spendingPalette[unsigned % spendingPalette.length];
}

export function spendingChartColors(items: SpendingCategoryDatum[]): Map<string, string> {
  const colors = new Map(items.map((item) => [item.category, stableCategoryColor(item.colorKey)]));
  const slices = items.filter((item) => item.amount > 0);
  slices.forEach((item, index) => {
    let paletteIndex = index % spendingPalette.length;
    // The last slice also borders the first slice on the ring.
    if (index > 0 && index === slices.length - 1 && paletteIndex === 0) {
      paletteIndex = 2;
    }
    colors.set(item.category, spendingPalette[paletteIndex]);
  });
  return colors;
}

export function categoryPercentage(amount: number, total: number): number {
  if (!Number.isFinite(amount) || !Number.isFinite(total) || total <= 0) return 0;
  return amount / total * 100;
}

function formatPercentage(value: number): string {
  if (!Number.isFinite(value)) return "0%";
  if (value > 0 && value < 0.1) return "<0.1%";
  return `${new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(value)}%`;
}

export function SpendingDonut({ items, total, currency, onSelect }: {
  items: SpendingCategoryDatum[];
  total: number;
  currency: string;
  onSelect: (category: string) => void;
}) {
  const [activeCategory, setActiveCategory] = useState<string | null>(null);
  const positiveTotal = items.reduce((sum, item) => sum + Math.max(0, item.amount), 0);
  const chartItems = items.filter((item) => item.amount > 0);
  const colors = spendingChartColors(items);
  const active = items.find((item) => item.category === activeCategory) ?? null;
  let offset = 0;

  const activateWithKeyboard = (event: KeyboardEvent<SVGCircleElement>, category: string) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onSelect(category);
    }
  };

  if (!chartItems.length || positiveTotal <= 0) {
    return (
      <div className="spending-empty" role="status">
        <div className="spending-empty-ring" aria-hidden="true" />
        <div><h3>No net spending this month</h3><p>Expenses for this month will appear here after reimbursements are applied.</p></div>
      </div>
    );
  }

  return (
    <div className="spending-visualization">
      <div className="donut-area">
        <svg className="spending-donut" viewBox="0 0 120 120" aria-label="Spending by category chart">
          <circle className="donut-track" cx="60" cy="60" r="45" pathLength="100" />
          {chartItems.map((item) => {
            const share = item.amount / positiveTotal * 100;
            const dashOffset = -offset;
            offset += share;
            const percentage = categoryPercentage(item.amount, total);
            const label = `${item.category}: ${formatMoney(item.amount, currency)}, ${formatPercentage(percentage)}, ${item.transactionCount} expense transaction${item.transactionCount === 1 ? "" : "s"}`;
            return (
              <circle
                key={item.category}
                className={`donut-slice ${activeCategory === item.category ? "is-active" : ""}`}
                cx="60" cy="60" r="45" pathLength="100"
                stroke={colors.get(item.category)}
                strokeDasharray={`${share} ${100 - share}`}
                strokeDashoffset={dashOffset}
                aria-label={label}
                role="button"
                tabIndex={0}
                onMouseEnter={() => setActiveCategory(item.category)}
                onMouseLeave={() => setActiveCategory(null)}
                onFocus={() => setActiveCategory(item.category)}
                onBlur={() => setActiveCategory(null)}
                onClick={() => onSelect(item.category)}
                onKeyDown={(event) => activateWithKeyboard(event, item.category)}
              />
            );
          })}
        </svg>
        <div className="donut-center" aria-live="polite" role={active ? "tooltip" : undefined}>
          {active ? <>
            <span className="donut-active-name">{active.category}</span>
            <strong className="money">{formatMoney(active.amount, currency)}</strong>
            <small>{formatPercentage(categoryPercentage(active.amount, total))} · {active.transactionCount} transaction{active.transactionCount === 1 ? "" : "s"}</small>
          </> : <>
            <span>Total spending</span>
            <strong className="money">{formatMoney(total, currency)}</strong>
          </>}
        </div>
      </div>

      <div className="spending-legend" aria-label="Spending categories">
        {items.map((item) => {
          const percentage = categoryPercentage(item.amount, total);
          const color = colors.get(item.category);
          return (
            <button
              type="button"
              key={item.category}
              className={`spending-legend-item ${activeCategory === item.category ? "is-active" : ""}`}
              aria-pressed={activeCategory === item.category}
              onMouseEnter={() => setActiveCategory(item.category)}
              onMouseLeave={() => setActiveCategory(null)}
              onFocus={() => setActiveCategory(item.category)}
              onBlur={() => setActiveCategory(null)}
              onClick={() => onSelect(item.category)}
            >
              <i style={{ backgroundColor: color }} aria-hidden="true" />
              <span className="legend-category" title={item.category}>{item.category}</span>
              <span className="legend-value"><strong className="money">{formatMoney(item.amount, currency)}</strong><small>{formatPercentage(percentage)}</small></span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
