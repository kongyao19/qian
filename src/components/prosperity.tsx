import { useEffect, useRef, useState } from "react";
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, ShoppingCart } from "lucide-react";
import { monthLabel } from "../lib/utils";

export function BrandMark({ large = false }: { large?: boolean }) {
  return <img className={`brand-mark${large ? " large" : ""}`} src="/caishen.svg" alt="" width={large ? 64 : 44} height={large ? 64 : 44} />;
}

export function YuanbaoIcon({ className, size = 48 }: { className?: string; size?: number }) {
  return (
    <svg
      viewBox="0 0 64 42"
      width={size}
      height={(size * 42) / 64}
      className={className}
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="ybGold" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#fff6c7" />
          <stop offset="45%" stopColor="#f7d057" />
          <stop offset="85%" stopColor="#d89617" />
          <stop offset="100%" stopColor="#9a5e07" />
        </linearGradient>
        <linearGradient id="ybTop" x1="20%" y1="0%" x2="80%" y2="100%">
          <stop offset="0%" stopColor="#fffdf0" />
          <stop offset="50%" stopColor="#fae078" />
          <stop offset="100%" stopColor="#c98a12" />
        </linearGradient>
      </defs>
      {/* Center mound / golden ingot peak */}
      <ellipse cx="32" cy="17" rx="14" ry="9" fill="url(#ybTop)" stroke="#b87a0e" strokeWidth="1" />
      <ellipse cx="32" cy="16" rx="9" ry="5.5" fill="#fce588" opacity="0.8" />
      {/* Outer boat-shaped base */}
      <path
        d="M6 15 C13 23, 20 38, 32 38 C44 38, 51 23, 58 15 C62 10, 56 6, 49 10 C44 13, 39 15, 32 15 C25 15, 20 13, 15 10 C8 6, 2 10, 6 15 Z"
        fill="url(#ybGold)"
        stroke="#8f5703"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      {/* Subtle rim shine */}
      <path
        d="M11 13 C17 17, 24 18, 32 18 C40 18, 47 17, 53 13"
        stroke="#ffffff"
        strokeWidth="1.2"
        strokeLinecap="round"
        opacity="0.6"
      />
    </svg>
  );
}

export function CoinIcon({ className, size = 44 }: { className?: string; size?: number }) {
  return (
    <svg
      viewBox="0 0 48 48"
      width={size}
      height={size}
      className={className}
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <defs>
        <radialGradient id="coinGrad" cx="38%" cy="32%" r="65%">
          <stop offset="0%" stopColor="#fff7d1" />
          <stop offset="45%" stopColor="#f6ca47" />
          <stop offset="85%" stopColor="#c88b15" />
          <stop offset="100%" stopColor="#875306" />
        </radialGradient>
      </defs>
      {/* Outer Coin Rim */}
      <circle cx="24" cy="24" r="21" fill="url(#coinGrad)" stroke="#875306" strokeWidth="1.5" />
      {/* Inner Raised Ring */}
      <circle cx="24" cy="24" r="16.5" fill="none" stroke="#fae792" strokeWidth="1.2" opacity="0.85" />
      {/* Square Center Hole */}
      <rect
        x="17"
        y="17"
        width="14"
        height="14"
        rx="1"
        fill="#8a1422"
        stroke="#875306"
        strokeWidth="1.2"
      />
      {/* Inner square rim highlight */}
      <rect
        x="18"
        y="18"
        width="12"
        height="12"
        fill="none"
        stroke="#f7d057"
        strokeWidth="0.8"
        opacity="0.75"
      />
    </svg>
  );
}

export function LiquidCashIcon({ size = 24 }: { size?: number }) {
  return (
    <svg viewBox="0 0 32 32" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 6.5A2.5 2.5 0 0 1 8.5 4h19A2.5 2.5 0 0 1 30 6.5v13a2.5 2.5 0 0 1-2.5 2.5" />
      <rect x="2" y="9" width="24" height="18" rx="2.5" fill="currentColor" fillOpacity=".1" />
      <path d="M16.5 13.5h-4a2.25 2.25 0 0 0 0 4.5h3a2.25 2.25 0 0 1 0 4.5h-4M14 11.5v13" />
      <path d="M6 18h1M21 18h1" />
    </svg>
  );
}

export function InvestmentIcon({ size = 24 }: { size?: number }) {
  return (
    <svg viewBox="0 0 32 32" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m4 15 8-7 6 4L28 4M21 4h7v7" />
      <rect x="5" y="21" width="4" height="7" rx=".7" fill="currentColor" fillOpacity=".12" />
      <rect x="14" y="18" width="4" height="10" rx=".7" fill="currentColor" fillOpacity=".12" />
      <rect x="23" y="15" width="4" height="13" rx=".7" fill="currentColor" fillOpacity=".12" />
    </svg>
  );
}

export function FortuneIcon({ kind }: { kind: "income" | "expense" | "net" | "family" }) {
  if (kind === "expense") return <ShoppingCart width="28" height="28" strokeWidth="1.7" aria-hidden="true" />;
  if (kind === "family") return <svg viewBox="0 0 32 32" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="m3 13 13-10 13 10M6 13v15h20V13" fill="currentColor" fillOpacity=".12" />
    <circle cx="12" cy="14" r="2.5" /><circle cx="21" cy="15" r="2" />
    <path d="M8 25v-3a4 4 0 0 1 8 0v3M18 20a3.5 3.5 0 0 1 6 2.5V25" />
  </svg>;
  return <svg viewBox="0 0 32 32" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {kind === "income" ? <><path d="M4 14c3 2 6 3 12 3s9-1 12-3l-4 11H8L4 14Z" fill="currentColor" fillOpacity=".18" /><path d="M10 16c0-8 12-8 12 0M8 25h16M12 21h8M6 5v5M3.5 7.5h5M25 5v4M23 7h4" /></> : <><path d="m16 4 6 7-6 7-6-7 6-7Z" fill="currentColor" fillOpacity=".2" /><path d="M4 18c4 2 20 2 24 0l-5 9H9l-5-9ZM12 27h8M6 6v4M4 8h4M26 10v4M24 12h4" /></>}
  </svg>;
}

// Only the popover's displayed year is local UI state. Selection stays owned by the caller.
export function MonthPicker({ value, onChange, label }: { value: string; onChange: (month: string) => void; label: string }) {
  const trigger = useRef<HTMLButtonElement>(null);
  const yearMenu = useRef<HTMLDivElement>(null);
  const selectedYear = () => {
    const parsed = Number(value.slice(0, 4));
    return Number.isInteger(parsed) && parsed >= 1900 && parsed <= 2100 ? parsed : Math.min(2100, Math.max(1900, new Date().getFullYear()));
  };
  const [open, setOpen] = useState(false);
  const [year, setYear] = useState(selectedYear);
  const [yearMenuOpen, setYearMenuOpen] = useState(false);
  useEffect(() => {
    if (!yearMenuOpen) return;
    const menu = yearMenu.current;
    const activeYear = menu?.querySelector<HTMLElement>(".active");
    if (menu && activeYear) menu.scrollTop = activeYear.offsetTop - menu.clientHeight / 2 + activeYear.offsetHeight / 2;
  }, [yearMenuOpen]);
  function close({ restoreFocus = true } = {}) { setOpen(false); setYearMenuOpen(false); if (restoreFocus) trigger.current?.focus(); }
  function toggle() {
    if (!open) { setYear(selectedYear()); setYearMenuOpen(false); }
    setOpen((current) => !current);
  }
  return <div className={`month-picker${open ? " open" : ""}`} onKeyDown={(event) => { if (event.key === "Escape" && open) { event.preventDefault(); close(); } }} onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) close({ restoreFocus: false }); }}>
    <button ref={trigger} type="button" className="month-picker-trigger" aria-haspopup="dialog" aria-expanded={open} aria-label={`${label}: ${monthLabel(value)}`} onClick={toggle}><CalendarDays size={17} /><span>{monthLabel(value)}</span><ChevronDown size={15} /></button>
    {open && <div className="month-popover" role="dialog" aria-label={`Choose ${label.toLowerCase()}`}>
      <div className="month-year"><button type="button" aria-label="Previous year" disabled={year <= 1900} onClick={() => { setYearMenuOpen(false); setYear((current) => Math.max(1900, current - 1)); }}><ChevronLeft size={17} /></button><button type="button" className="year-picker-button" aria-haspopup="listbox" aria-expanded={yearMenuOpen} onClick={() => setYearMenuOpen((current) => !current)}>{year}</button><button type="button" aria-label="Next year" disabled={year >= 2100} onClick={() => { setYearMenuOpen(false); setYear((current) => Math.min(2100, current + 1)); }}><ChevronRight size={17} /></button></div>
      {yearMenuOpen && <div className="year-menu"><div ref={yearMenu} className="year-menu-scroll" role="listbox" aria-label="Choose year">{Array.from({ length: 201 }, (_, index) => 1900 + index).map((optionYear) => <button type="button" role="option" aria-selected={optionYear === year} className={optionYear === year ? "active" : ""} key={optionYear} onClick={() => { setYear(optionYear); setYearMenuOpen(false); }}>{optionYear}</button>)}</div></div>}
      <div className="month-grid">{Array.from({ length: 12 }, (_, index) => {
        const month = `${String(year).padStart(4, "0")}-${String(index + 1).padStart(2, "0")}`;
        return <button type="button" key={month} aria-pressed={value === month} aria-label={monthLabel(month)} className={value === month ? "active" : ""} onClick={() => { onChange(month); close(); }}>{new Intl.DateTimeFormat(undefined, { month: "short" }).format(new Date(`${month}-01T12:00:00`))}</button>;
      })}</div>
    </div>}
  </div>;
}

export function ProsperitySeal({ text = "招財", className }: { text?: string; className?: string }) {
  return (
    <span
      className={`inline-flex items-center justify-center rounded border border-[#e5a93c]/60 bg-gradient-to-br from-[#fff2cb] to-[#f5cb68] px-1.5 py-0.5 text-[9px] font-black tracking-widest text-[#7a4805] shadow-[0_1px_4px_rgba(218,165,32,0.25)] select-none ${className || ""}`}
      title="兴旺发 · 吉祥如意"
    >
      {text}
    </span>
  );
}

export function ProsperityWatermark({ className }: { className?: string }) {
  return (
    <div
      className={`pointer-events-none absolute right-0 top-0 overflow-hidden select-none opacity-[0.035] ${className || ""}`}
      aria-hidden="true"
    >
      <span className="font-extrabold text-[320px] leading-none text-gold-600 block transform translate-x-1/4 -translate-y-1/4">
        財
      </span>
    </div>
  );
}
