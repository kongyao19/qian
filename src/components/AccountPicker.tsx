import { useEffect, useId, useRef, useState } from "react";
import { Check, ChevronDown, Plus, Search } from "lucide-react";
import { Input } from "./ui";
import type { ComponentProps } from "react";

type ThemedSelectProps = {
  id?: string; options: ReadonlyArray<{ id: string; name: string }>;
  disabled?: boolean; placeholder?: string; "aria-label"?: string;
} & (
  | { multiple?: false; value: string; onChange: (value: string) => void; onCreate?: (name: string) => void }
  | { multiple: true; value: string[]; onChange: (value: string[]) => void; onCreate?: never }
);

export function ThemedSelect(props: ThemedSelectProps) {
  const { id, options, disabled = false, placeholder = "Choose an option", "aria-label": ariaLabel } = props;
  const generatedId = useId();
  const inputId = id || generatedId;
  const root = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  function isSelected(id: string) {
    return props.multiple ? id ? props.value.includes(id) : props.value.length === 0 : props.value === id;
  }
  const selected = options.filter((option) => isSelected(option.id)).map((option) => option.name).join(", ");
  const name = query.trim();
  const search = name.toLocaleLowerCase();
  const filtered = options.filter((account) => account.name.toLocaleLowerCase().includes(search));
  const canCreate = !!props.onCreate && !!name && !options.some((option) => option.name.toLocaleLowerCase() === search);
  const lastIndex = Math.max(0, filtered.length + Number(canCreate) - 1);
  const activeIndex = Math.min(active, lastIndex);
  const createId = `${inputId}-create`;
  const expanded = open && !disabled;
  useEffect(() => {
    if (expanded) root.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: "nearest" });
  }, [expanded, activeIndex, query]);
  function show() { if (!open && !disabled) { setQuery(""); setActive(0); setOpen(true); } }
  function choose(id: string) {
    if (props.multiple) props.onChange(!id ? [] : props.value.includes(id) ? props.value.filter((value) => value !== id) : [...props.value, id]);
    else { props.onChange(id); setOpen(false); }
  }
  function create() {
    if (!canCreate) return;
    setOpen(false);
    props.onCreate?.(name);
  }
  return <div className="category-picker min-w-0" ref={root} onBlur={(event) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOpen(false);
  }}>
    <div className="category-input-wrap"><Search size={15} /><Input id={inputId} aria-label={ariaLabel} role="combobox"
      aria-autocomplete="list" aria-expanded={expanded} aria-controls={`${inputId}-list`}
      aria-activedescendant={expanded ? filtered[activeIndex] ? `${inputId}-option-${activeIndex}` : canCreate ? createId : undefined : undefined}
      disabled={disabled} title={selected} value={expanded ? query : selected} placeholder={placeholder} onFocus={show} onClick={show}
      onChange={(event) => { setQuery(event.target.value); setActive(0); setOpen(true); }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && expanded) { event.preventDefault(); event.stopPropagation(); setOpen(false); }
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          if (!expanded) show();
          else setActive(Math.max(0, Math.min(lastIndex, activeIndex + (event.key === "ArrowDown" ? 1 : -1))));
        }
        if (event.key === "Enter" && expanded) {
          event.preventDefault();
          if (filtered[activeIndex]) choose(filtered[activeIndex].id);
          else create();
        }
      }} /><ChevronDown size={15} /></div>
    {expanded && <div className="category-popover"><div className="category-options" tabIndex={-1} id={`${inputId}-list`} role="listbox" aria-multiselectable={props.multiple || undefined} aria-label={ariaLabel || "Options"}>
      {filtered.length ? filtered.map((account, index) => <button type="button" tabIndex={-1} role="option" id={`${inputId}-option-${index}`}
        aria-selected={isSelected(account.id)} data-active={index === activeIndex} className={index === activeIndex ? "active" : ""} key={account.id}
        onMouseDown={(event) => event.preventDefault()} onMouseEnter={() => setActive(index)} onClick={() => choose(account.id)}>
        <span>{account.name}</span>{isSelected(account.id) && <Check size={15} />}
      </button>) : !canCreate && <p className="category-empty">No matching options</p>}
      {canCreate && <button type="button" tabIndex={-1} role="option" id={createId} aria-selected={false}
        data-active={activeIndex === filtered.length} className={`create-category${activeIndex === filtered.length ? " active" : ""}`}
        onMouseDown={(event) => event.preventDefault()} onMouseEnter={() => setActive(filtered.length)} onClick={create}>
        <Plus size={15} /><span>Create “{name}”</span>
      </button>}
    </div></div>}
  </div>;
}

export function AccountPicker({ accounts, emptyLabel, placeholder = "Choose an account", ...props }: Omit<Extract<ComponentProps<typeof ThemedSelect>, { multiple?: false }>, "options"> & {
  accounts: ReadonlyArray<{ id: string; name: string }>; emptyLabel?: string;
}) {
  return <ThemedSelect {...props} placeholder={placeholder} options={emptyLabel ? [{ id: "", name: emptyLabel }, ...accounts] : accounts} />;
}
