import { useEffect, useId, useRef, useState } from "react";
import { Check, ChevronDown, Search } from "lucide-react";
import { Input } from "./ui";
import type { ComponentProps } from "react";

export function ThemedSelect({ id, options, value, onChange, disabled = false, placeholder = "Choose an option", "aria-label": ariaLabel }: {
  id?: string; options: ReadonlyArray<{ id: string; name: string }>; value: string; onChange: (value: string) => void;
  disabled?: boolean; placeholder?: string; "aria-label"?: string;
}) {
  const generatedId = useId();
  const inputId = id || generatedId;
  const root = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const selected = options.find((account) => account.id === value)?.name || "";
  const filtered = options.filter((account) => account.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const activeIndex = Math.min(active, Math.max(0, filtered.length - 1));
  const expanded = open && !disabled;
  useEffect(() => {
    if (expanded) root.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: "nearest" });
  }, [expanded, activeIndex, query]);
  function show() { if (!open && !disabled) { setQuery(""); setActive(0); setOpen(true); } }
  function choose(accountId: string) { onChange(accountId); setOpen(false); }
  return <div className="category-picker min-w-0" ref={root} onBlur={(event) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOpen(false);
  }}>
    <div className="category-input-wrap"><Search size={15} /><Input id={inputId} aria-label={ariaLabel} role="combobox"
      aria-autocomplete="list" aria-expanded={expanded} aria-controls={`${inputId}-list`}
      aria-activedescendant={expanded && filtered[activeIndex] ? `${inputId}-option-${activeIndex}` : undefined}
      disabled={disabled} value={expanded ? query : selected} placeholder={placeholder} onFocus={show} onClick={show}
      onChange={(event) => { setQuery(event.target.value); setActive(0); setOpen(true); }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && expanded) { event.preventDefault(); event.stopPropagation(); setOpen(false); }
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          if (!expanded) show();
          else setActive(Math.max(0, Math.min(filtered.length - 1, activeIndex + (event.key === "ArrowDown" ? 1 : -1))));
        }
        if (event.key === "Enter" && expanded) { event.preventDefault(); if (filtered[activeIndex]) choose(filtered[activeIndex].id); }
      }} /><ChevronDown size={15} /></div>
    {expanded && <div className="category-popover"><div className="category-options" tabIndex={-1} id={`${inputId}-list`} role="listbox" aria-label={ariaLabel || "Options"}>
      {filtered.length ? filtered.map((account, index) => <button type="button" tabIndex={-1} role="option" id={`${inputId}-option-${index}`}
        aria-selected={account.id === value} data-active={index === activeIndex} className={index === activeIndex ? "active" : ""} key={account.id}
        onMouseDown={(event) => event.preventDefault()} onMouseEnter={() => setActive(index)} onClick={() => choose(account.id)}>
        <span>{account.name}</span>{account.id === value && <Check size={15} />}
      </button>) : <p className="category-empty">No matching options</p>}
    </div></div>}
  </div>;
}

export function AccountPicker({ accounts, emptyLabel, placeholder = "Choose an account", ...props }: Omit<ComponentProps<typeof ThemedSelect>, "options"> & {
  accounts: ReadonlyArray<{ id: string; name: string }>; emptyLabel?: string;
}) {
  return <ThemedSelect {...props} placeholder={placeholder} options={emptyLabel ? [{ id: "", name: emptyLabel }, ...accounts] : accounts} />;
}
