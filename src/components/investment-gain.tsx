import { formatMoney } from "../lib/utils";

export function gainTone(amount: number | null): string {
  return amount === null || amount === 0 ? "" : amount < 0 ? "negative" : "positive";
}

const investmentReturnFormat = new Intl.NumberFormat(undefined, {
  style: "percent",
  signDisplay: "exceptZero",
  useGrouping: false,
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function InvestmentReturn({ rate, className = "" }: { rate: number | null; className?: string }) {
  return (
    <span className={`investment-gain-rate ${className}`} title={rate === null ? "Unrealized return unavailable" : "Unrealized return on money invested"}>
      {rate === null ? "—" : investmentReturnFormat.format(rate)}
    </span>
  );
}

export function UnrealizedGain({ amount, rate, currency }: { amount: number | null; rate: number | null; currency: string }) {
  return (
    <strong className={`money ${gainTone(amount)}`}>
      {amount === null ? "MYR unavailable" : `${amount > 0 ? "+" : ""}${formatMoney(amount, currency)}`}
      <InvestmentReturn rate={rate} />
    </strong>
  );
}
