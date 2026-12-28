import { useElementWidth } from "./use-element-width";

/** One point on a date-based line chart. */
export type LinePoint = {
  /** `YYYY-MM-DD`. */
  date: string;
  value: number;
};

const HEIGHT = 176;
const TOP = 14;
const BOTTOM = 26;
const RIGHT = 4;
const AXIS_GAP = 6;
const DOT_R = 3;
const MAX_DOTS = 30;
const FONT_SIZE = 12;

const timeOf = (date: string) => Date.parse(`${date}T00:00:00Z`);

/** "Nov 9"; `Nov 9, 2025` when `year` is set. */
const axisDate = (date: string, year: boolean) =>
  new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    ...(year ? { year: "numeric" } : {}),
    timeZone: "UTC",
  }).format(new Date(`${date}T00:00:00Z`));

/** Estimated width of a 12px label, so the plot can leave room for it. */
const labelWidth = (text: string) => Math.ceil(text.length * 6.8);

/**
 * A small hand-drawn line chart over dates (`role="img"` plus a "Show as
 * table" equivalent). It's sized to the element's real width instead of a
 * scaling viewBox, so 12px text and the dots are never distorted. Dots show
 * up to {@link MAX_DOTS} points, and always on the last one.
 */
export function LineChart({
  label,
  data,
  formatValue,
  valueHeader = "Value",
  className = "text-accent",
  invert = false,
}: {
  /** Accessible name, e.g. "Estimated 1RM for Squat". */
  label: string;
  /** Points, oldest first. Empty renders nothing. */
  data: LinePoint[];
  formatValue: (value: number) => string;
  /** Heading of the value column in the table equivalent. */
  valueHeader?: string;
  /** Text color class used for the line and dots, e.g. "text-lift". */
  className?: string;
  /**
   * Draw lower values higher, for measures where small is better (pace). The
   * axis labels follow; the table lists the same raw values.
   */
  invert?: boolean;
}) {
  const [ref, width] = useElementWidth();
  if (data.length === 0) return null;

  const values = data.map((p) => p.value);
  const min = Math.min(...values);
  const max = Math.max(...values);
  // Pad the domain so a flat series still draws, mid-height.
  const pad = max > min ? (max - min) * 0.12 : Math.max(Math.abs(min) * 0.1, 1);
  const lo = min - pad;
  const hi = max + pad;

  const first = data[0]!;
  const last = data[data.length - 1]!;
  const t0 = timeOf(first.date);
  const t1 = timeOf(last.date);

  const left =
    Math.max(labelWidth(formatValue(min)), labelWidth(formatValue(max))) +
    AXIS_GAP;
  const plotW = Math.max(width - left - RIGHT, 10);
  const plotH = HEIGHT - TOP - BOTTOM;

  const x = (date: string) =>
    t1 === t0
      ? left + plotW / 2
      : left + ((timeOf(date) - t0) / (t1 - t0)) * plotW;
  const y = (value: number) => {
    const up = (value - lo) / (hi - lo);
    return TOP + (invert ? up : 1 - up) * plotH;
  };

  const yearsDiffer = first.date.slice(0, 4) !== last.date.slice(0, 4);
  const summary =
    data.length === 1
      ? `${label}: 1 point on ${axisDate(first.date, true)}, ${formatValue(first.value)}.`
      : `${label}: ${data.length} points, ${axisDate(first.date, true)} to ${axisDate(last.date, true)}, ${formatValue(min)} to ${formatValue(max)}.`;
  const dots = data.length <= MAX_DOTS ? data : [last];
  const flat = min === max;

  return (
    <div ref={ref} className="flex flex-col gap-1">
      {width > 0 && (
        <svg
          role="img"
          aria-label={summary}
          viewBox={`0 0 ${width} ${HEIGHT}`}
          width={width}
          height={HEIGHT}
          className="block"
        >
          <g className="fill-fg-muted" fontSize={FONT_SIZE}>
            <text x={left - AXIS_GAP} y={y(max) + 4} textAnchor="end">
              {formatValue(max)}
            </text>
            {!flat && (
              <text x={left - AXIS_GAP} y={y(min) + 4} textAnchor="end">
                {formatValue(min)}
              </text>
            )}
            {data.length === 1 ? (
              <text x={x(first.date)} y={HEIGHT - 6} textAnchor="middle">
                {axisDate(first.date, yearsDiffer)}
              </text>
            ) : (
              <>
                <text x={left} y={HEIGHT - 6} textAnchor="start">
                  {axisDate(first.date, yearsDiffer)}
                </text>
                <text x={width - RIGHT} y={HEIGHT - 6} textAnchor="end">
                  {axisDate(last.date, yearsDiffer)}
                </text>
              </>
            )}
          </g>
          <line
            x1={left}
            x2={width - RIGHT}
            y1={TOP + plotH}
            y2={TOP + plotH}
            className="stroke-border"
          />
          <g className={className}>
            {data.length > 1 && (
              <polyline
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
                points={data.map((p) => `${x(p.date)},${y(p.value)}`).join(" ")}
              />
            )}
            {dots.map((p) => (
              <circle
                key={p.date}
                cx={x(p.date)}
                cy={y(p.value)}
                r={DOT_R}
                fill="currentColor"
              />
            ))}
          </g>
          {data.length === 1 && (
            <text
              x={Math.min(x(first.date) + DOT_R + 4, width - RIGHT)}
              y={y(first.value) + 4}
              fontSize={FONT_SIZE}
              className="fill-fg"
            >
              {formatValue(first.value)}
            </text>
          )}
        </svg>
      )}
      <details className="text-sm">
        <summary className="min-h-tap cursor-pointer content-center font-medium">
          Show as table
        </summary>
        <table
          aria-label={label}
          className="w-full border-collapse text-left tabular-nums"
        >
          <thead>
            <tr>
              <th scope="col" className="py-1 font-medium text-fg-muted">
                Date
              </th>
              <th scope="col" className="py-1 font-medium text-fg-muted">
                {valueHeader}
              </th>
            </tr>
          </thead>
          <tbody>
            {[...data].reverse().map((p) => (
              <tr key={p.date} className="border-t border-border">
                <td className="py-1 pr-2">{axisDate(p.date, true)}</td>
                <td className="py-1">{formatValue(p.value)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}
