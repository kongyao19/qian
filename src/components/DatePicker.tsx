import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { todayIso } from "../lib/utils";
import { MonthPicker } from "./prosperity";

function isoDate(date: Date) {
  return `${String(date.getFullYear()).padStart(4, "0")}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function calendarDays(month: string) {
  const first = new Date(`${month}-01T12:00:00`);
  const offset = (first.getDay() + 6) % 7;
  return Array.from({ length: 42 }, (_, index) => {
    const day = new Date(first);
    day.setDate(1 - offset + index);
    return isoDate(day);
  });
}

export function DatePicker({ id, value, onChange, disabled = false, "aria-label": label = "Date" }: {
  id?: string; value: string; onChange: (value: string) => void; disabled?: boolean; "aria-label"?: string;
}) {
  const generatedId = useId();
  const popupId = `${id || generatedId}-calendar`;
  const trigger = useRef<HTMLButtonElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const focusDay = useRef(false);
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState((value || todayIso()).slice(0, 7));
  const [active, setActive] = useState(value || todayIso());
  useLayoutEffect(() => {
    const calendar = popup.current;
    const button = trigger.current;
    const dialog = button?.closest<HTMLElement>(".dialog-content");
    if (!open || !calendar || !button || !dialog) return;
    function position() {
      const bounds = dialog!.getBoundingClientRect();
      const anchor = button!.getBoundingClientRect();
      const width = Math.min(300, dialog!.clientWidth - 16);
      calendar!.style.width = `${width}px`;
      calendar!.style.maxHeight = `${dialog!.clientHeight - 16}px`;
      const height = calendar!.offsetHeight;
      const below = anchor.bottom - bounds.top - dialog!.clientTop + 8;
      const above = anchor.top - bounds.top - dialog!.clientTop - height - 8;
      calendar!.style.left = `${Math.max(8, Math.min(anchor.left - bounds.left - dialog!.clientLeft, dialog!.clientWidth - width - 8))}px`;
      calendar!.style.top = `${Math.max(8, Math.min(below + height <= dialog!.clientHeight - 8 ? below : above, dialog!.clientHeight - height - 8))}px`;
    }
    position();
    const observer = new ResizeObserver(position);
    observer.observe(dialog); observer.observe(calendar);
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    return () => { observer.disconnect(); window.removeEventListener("resize", position); window.removeEventListener("scroll", position, true); };
  }, [open]);
  useEffect(() => {
    if (open && focusDay.current) { grid.current?.querySelector<HTMLButtonElement>(`[data-date="${active}"]`)?.focus({ preventScroll: true }); focusDay.current = false; }
  }, [open, active, month]);
  function close(restoreFocus = true) { setOpen(false); if (restoreFocus) trigger.current?.focus(); }
  function choose(date: string) { onChange(date); close(); }
  function changeMonth(next: string) { setMonth(next); setActive(`${next}-01`); }
  function shiftMonth(delta: number) {
    const date = new Date(`${month}-01T12:00:00`);
    date.setMonth(date.getMonth() + delta);
    changeMonth(isoDate(date).slice(0, 7));
  }
  return <div className="date-picker" onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) close(false); }}
    onKeyDown={(event) => { if (event.key === "Escape" && open && !event.defaultPrevented) { event.preventDefault(); event.stopPropagation(); close(); } }}>
    <button ref={trigger} id={id} type="button" disabled={disabled} className="field date-trigger" aria-label={label}
      aria-haspopup="dialog" aria-expanded={open} aria-controls={popupId} onClick={() => {
        if (open) close();
        else { const date = value || todayIso(); setMonth(date.slice(0, 7)); setActive(date); focusDay.current = true; setOpen(true); }
      }}><span>{value ? value.split("-").reverse().join("/") : "dd/mm/yyyy"}</span><CalendarDays size={16} /></button>
    {open && <div ref={popup} id={popupId} className="month-popover date-popover" role="dialog" aria-label={`Choose ${label.toLowerCase()}`}>
      <div className="date-navigation"><button type="button" aria-label="Previous month" disabled={month <= "1900-01"} onClick={() => shiftMonth(-1)}><ChevronLeft size={17} /></button>
        <MonthPicker value={month} onChange={changeMonth} label="Calendar month" />
        <button type="button" aria-label="Next month" disabled={month >= "2100-12"} onClick={() => shiftMonth(1)}><ChevronRight size={17} /></button></div>
      <div className="date-weekdays" aria-hidden="true">{["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"].map((day) => <span key={day}>{day}</span>)}</div>
      <div className="date-grid" ref={grid} aria-label="Days">
        {calendarDays(month).map((date) => <button key={date} type="button" data-date={date} tabIndex={date === active ? 0 : -1}
          disabled={date < "1900-01-01" || date > "2100-12-31"} aria-label={new Date(`${date}T12:00:00`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}
          aria-pressed={date === value} aria-current={date === todayIso() ? "date" : undefined}
          className={`${date === value ? "active" : ""} ${date.slice(0, 7) !== month ? "outside-month" : ""}`}
          onClick={() => choose(date)} onKeyDown={(event) => {
            const delta = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key];
            if (delta === undefined) return;
            event.preventDefault();
            const next = new Date(`${date}T12:00:00`); next.setDate(next.getDate() + delta);
            const nextDate = isoDate(next);
            if (nextDate < "1900-01-01" || nextDate > "2100-12-31") return;
            focusDay.current = true; setActive(nextDate); setMonth(nextDate.slice(0, 7));
          }}>{Number(date.slice(8))}</button>)}
      </div>
      <div className="date-actions"><button type="button" onClick={() => choose("")}>Clear</button><button type="button" onClick={() => choose(todayIso())}>Today</button></div>
    </div>}
  </div>;
}
