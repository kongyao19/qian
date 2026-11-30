type DonutSlice = { id: string; share: number; color?: string; label: string };

export function DonutRing({ label, slices, activeId, onActivate, onSelect }: {
  label: string;
  slices: DonutSlice[];
  activeId: string | null;
  onActivate: (id: string | null) => void;
  onSelect: (id: string) => void;
}) {
  let offset = 0;

  return (
    <svg className="donut-ring" viewBox="0 0 120 120" aria-label={label}>
      <circle className="donut-track" cx="60" cy="60" r="45" />
      {slices.map(({ id, share, color, label }) => {
        const dashOffset = -offset;
        offset += share;
        return (
          <circle
            key={id}
            className={`donut-slice ${activeId === id ? "is-active" : ""}`}
            cx="60" cy="60" r="45" pathLength="100"
            stroke={color}
            strokeDasharray={`${share} ${100 - share}`}
            strokeDashoffset={dashOffset}
            aria-label={label}
            role="button"
            tabIndex={0}
            onMouseEnter={() => onActivate(id)}
            onMouseLeave={() => onActivate(null)}
            onFocus={() => onActivate(id)}
            onBlur={() => onActivate(null)}
            onClick={() => onSelect(id)}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                onSelect(id);
              }
            }}
          />
        );
      })}
    </svg>
  );
}
