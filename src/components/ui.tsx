import * as DialogPrimitive from "@radix-ui/react-dialog";
import { AlertCircle, Eye, EyeOff, X } from "lucide-react";
import { forwardRef, useEffect, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type KeyboardEvent, type ReactNode, type TextareaHTMLAttributes } from "react";
import { cn } from "../lib/utils";

export function Button({ className, variant = "primary", size = "md", ...props }: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "sm" | "md" | "icon";
}) {
  const variants = { primary: "button-primary", secondary: "button-secondary", ghost: "button-ghost", danger: "button-danger" };
  const sizes = { md: "button-md", sm: "button-sm", icon: "button-icon" };
  return <button className={cn("button", variants[variant], sizes[size], className)} {...props} />;
}

export function Card({ children, className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("card", className)} {...props}>{children}</div>;
}

export function Label({ children, className, ...props }: React.LabelHTMLAttributes<HTMLLabelElement>) {
  return <label className={cn("label", className)} {...props}>{children}</label>;
}

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input(
  { className, ...props },
  ref,
) {
  return <input ref={ref} className={cn("field", className)} {...props} autoComplete="off" />;
});

type MoneyInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "type"> & {
  value: string;
  onValueChange: (value: string) => void;
  allowNegative?: boolean;
  onRejectedPaste?: (message: string) => void;
};

export function moneyText(minor: number) {
  const sign = minor < 0 ? "-" : "";
  const absolute = Math.abs(minor);
  return `${sign}${Math.floor(absolute / 100)}.${String(absolute % 100).padStart(2, "0")}`;
}

export function minorFromText(value: string): number | null {
  if (!/^-?\d+\.\d{2}$/.test(value)) return null;
  const negative = value.startsWith("-");
  const [whole, decimal] = value.replace("-", "").split(".");
  const result = Number(whole) * 100 + Number(decimal);
  return Number.isSafeInteger(result) ? (negative ? -result : result) : null;
}

export function applyMoneyKey(value: string, key: string, hasSelection = false, allowNegative = false): string {
  if (/^\d$/.test(key)) {
    const current = hasSelection ? 0 : (minorFromText(value) ?? 0);
    const sign = current < 0 ? -1 : 1;
    const next = (Math.abs(current) * 10 + Number(key)) * sign;
    return Number.isSafeInteger(next) ? moneyText(next) : value;
  }
  if (key === "Backspace") {
    if (hasSelection || value === "0.00" || value === "-0.00") return "";
    return moneyText(Math.trunc((minorFromText(value) ?? 0) / 10));
  }
  if (key === "Delete") return "";
  if (key === "-" && allowNegative && value) return value.startsWith("-") ? value.slice(1) : `-${value}`;
  return value;
}

export function parseMoneyPaste(pastedValue: string, allowNegative = false): string | null {
  const pasted = pastedValue.trim();
  const pattern = allowNegative ? /^-?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/ : /^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/;
  if (!pattern.test(pasted)) return null;
  const negative = pasted.startsWith("-");
  const normalized = pasted.replace(/[-,]/g, "");
  const [whole, decimal = ""] = normalized.split(".");
  const minor = (Number(whole) * 100 + Number(decimal.padEnd(2, "0"))) * (negative ? -1 : 1);
  return Number.isSafeInteger(minor) ? moneyText(minor) : null;
}

export const MoneyInput = forwardRef<HTMLInputElement, MoneyInputProps>(function MoneyInput(
  { className, value, onValueChange, allowNegative = false, onRejectedPaste, onFocus, onKeyDown, ...props }, ref,
) {
  function keyDown(event: KeyboardEvent<HTMLInputElement>) {
    onKeyDown?.(event);
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
    const input = event.currentTarget;
    const hasSelection = input.selectionStart !== input.selectionEnd;
    if (/^\d$/.test(event.key)) {
      event.preventDefault();
      onValueChange(applyMoneyKey(value, event.key, hasSelection, allowNegative));
      return;
    }
    if (event.key === "Backspace") {
      event.preventDefault();
      onValueChange(applyMoneyKey(value, event.key, hasSelection, allowNegative));
      return;
    }
    if (event.key === "Delete") { event.preventDefault(); onValueChange(applyMoneyKey(value, event.key, hasSelection, allowNegative)); return; }
    if (event.key === "-" && allowNegative) {
      event.preventDefault();
      if (value) onValueChange(applyMoneyKey(value, event.key, hasSelection, allowNegative));
      return;
    }
    if (event.key === "." || event.key === "," || event.key === "+") event.preventDefault();
  }

  return <input {...props} ref={ref} className={cn("field money", className)} value={value} inputMode="decimal" autoComplete="off"
    onFocus={(event) => { onFocus?.(event); if (!event.defaultPrevented && value) event.currentTarget.select(); }}
    onKeyDown={keyDown}
    onChange={(event) => {
      const next = event.target.value.trim();
      if (!next) return onValueChange("");
      const match = next.match(allowNegative ? /^-?(\d+)(?:\.(\d{0,2}))?$/ : /^(\d+)(?:\.(\d{0,2}))?$/);
      if (!match) return;
      const negative = next.startsWith("-");
      const whole = match[1]; const decimal = (match[2] || "").padEnd(2, "0");
      const minor = (Number(whole) * 100 + Number(decimal)) * (negative ? -1 : 1);
      if (Number.isSafeInteger(minor)) onValueChange(moneyText(minor));
    }}
    onPaste={(event) => {
      event.preventDefault();
      const parsed = parseMoneyPaste(event.clipboardData.getData("text"), allowNegative);
      if (parsed === null) return onRejectedPaste?.("Paste a number with no more than two decimal places, such as 12.34.");
      onValueChange(parsed);
    }} />;
});


export function Textarea({ className, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={cn("field min-h-20 resize-none", className)} {...props} autoComplete="off" />;
}

export function PasswordInput(props: Omit<InputHTMLAttributes<HTMLInputElement>, "type">) {
  const [visible, setVisible] = useState(false);
  const [focused, setFocused] = useState(false);
  const showToggle = focused && !props.disabled && !!String(props.value ?? "").length;
  useEffect(() => { if (!props.value || props.disabled) setVisible(false); }, [props.value, props.disabled]);
  return <div className="password-field" onFocus={() => setFocused(true)} onBlur={(event) => {
    if (!event.currentTarget.contains(event.relatedTarget)) { setFocused(false); setVisible(false); }
  }}><Input {...props} type={visible ? "text" : "password"} />
    <button type="button" tabIndex={-1} disabled={!showToggle} aria-hidden={!showToggle} style={{ visibility: showToggle ? "visible" : "hidden" }} aria-label={visible ? "Hide password" : "Show password"} aria-controls={props.id} aria-pressed={visible}
      onMouseDown={(event) => event.preventDefault()} onClick={() => setVisible((value) => !value)}><EyeOff size={17} style={{ display: visible ? undefined : "none" }} /><Eye size={17} style={{ display: visible ? "none" : undefined }} /></button>
  </div>;
}

export function Field({ label, htmlFor, error, hint, children }: {
  label: string; htmlFor: string; error?: string; hint?: string; children: ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {error ? <p className="field-error" role="alert">{error}</p> : hint ? <p className="field-hint">{hint}</p> : null}
    </div>
  );
}

function handleDialogTab(event: KeyboardEvent<HTMLDivElement>) {
  if (event.key !== "Tab" || event.altKey || event.ctrlKey || event.metaKey || event.defaultPrevented) return;
  const dialog = event.currentTarget;
  const target = event.target as HTMLElement;
  // Portalled child dialogs own their own focus order.
  if (target.closest(".dialog-content") !== dialog) return;
  const controls = Array.from(dialog.querySelectorAll<HTMLElement>("input, textarea, select, button, a[href], [tabindex]"))
    .filter((element) => element.tabIndex >= 0 && !element.matches(":disabled") && element.getClientRects().length > 0
      && getComputedStyle(element).visibility !== "hidden" && !element.closest(".category-popover, .date-popover"));
  if (!controls.length) { event.preventDefault(); return; }
  // An open picker is one form control; its arrows and options use their own keyboard navigation.
  const anchor = target.closest(".date-picker")?.querySelector<HTMLElement>(".date-trigger")
    || target.closest(".category-picker")?.querySelector<HTMLElement>('[role="combobox"]') || target;
  const index = controls.indexOf(anchor);
  const next = index < 0 ? (event.shiftKey ? controls.length - 1 : 0)
    : (index + (event.shiftKey ? -1 : 1) + controls.length) % controls.length;
  event.preventDefault();
  event.stopPropagation();
  // Move focus before blur-driven updates can remove a reveal button or picker option.
  controls[next].focus();
}

export function Dialog({ open, onOpenChange, title, description, children, footer, error, width = "md" }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children?: ReactNode;
  footer?: ReactNode;
  error?: ReactNode;
  width?: "sm" | "md" | "lg";
}) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="dialog-overlay" />
        <DialogPrimitive.Content onKeyDownCapture={handleDialogTab} className={cn("dialog-content", width === "sm" && "max-w-md", width === "lg" && "max-w-2xl")}>
          <div className="dialog-header">
            <div>
              <DialogPrimitive.Title className="dialog-title">{title}</DialogPrimitive.Title>
              {description && <DialogPrimitive.Description className="dialog-description">{description}</DialogPrimitive.Description>}
            </div>
            <DialogPrimitive.Close asChild>
              <Button variant="ghost" size="icon" aria-label="Close dialog"><X size={18} /></Button>
            </DialogPrimitive.Close>
          </div>
          {children && <div className="dialog-body">{children}</div>}
          {error && <div className="dialog-alert" role="alert" aria-live="assertive"><AlertCircle size={17} /><span>{error}</span></div>}
          {footer && <div className="dialog-footer">{footer}</div>}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

export function Segmented<T extends string>({ value, onChange, options, ariaLabel }: {
  value: T;
  onChange: (value: T) => void;
  options: Array<{ value: T; label: string }>;
  ariaLabel: string;
}) {
  return (
    <div className="segmented" style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }} role="radiogroup" aria-label={ariaLabel}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          className={cn("segment", value === option.value && "segment-active")}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function Spinner({ label = "Loading" }: { label?: string }) {
  return <span className="spinner" role="status" aria-label={label} />;
}
