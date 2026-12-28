import { useElementWidth } from "./use-element-width";

/** One column: what's under it and how tall it is. */
export type Column = {
  label: string;
  value: number;
};

const HEIGHT = 196;
const TOP = 18;
const BOTTOM = 52;
const LEFT = 30;
const RIGHT = 4;
const MAX_BAR = 44;
const FONT_SIZE = 12;

/**
 * A small hand-drawn column chart (`role="img"` plus a "Show as table"
 * equivalent), sized to the element's real width so 12px text never scales.
 * `cap` draws a marked dashed line and always fits in the y domain. All-zero
 * and single-column data still render.
 */
export function ColumnChart({
  label,
  data,
  cap = null,
  formatValue,
  xHeader = "Week",
  valueHeader = "Value",
  className = "text-accent",
}: {
  /** Accessible name, e.g. "Weekly hard sets, Chest". */
  label: string;
  data: Column[];
  /** A marked level the columns are judged against, e.g. the weekly cap. */
  cap?: number | null;
  formatValue: (value: number) => string;
  /** Heading of the label column in the table equivalent. */
  xHeader?: string;
  /** Heading of the value column in the table equivalent. */
  valueHeader?: string;
  /** Text color class used for the columns, e.g. "text-lift". */
  className?: string;
}) {
  const [ref, width] = useElementWidth();
  if (data.length === 0) return null;

  const values = data.map((c) => c.value);
  const max = Math.max(...values, cap ?? 0);
  // Headroom for labels on top of the tallest column; all-zero still draws.
  const top = Math.max(max * 1.08, 1);

  const plotW = Math.max(width - LEFT - RIGHT, 10);
  const plotH = HEIGHT - TOP - BOTTOM;
  const baseline = TOP + plotH;
  const colW = plotW / data.length;
  const barW = Math.min(MAX_BAR, colW * 0.7);
  const cx = (i: number) => LEFT + colW * (i + 0.5);
  const y = (value: number) => baseline - (value / top) * plotH;

  const summary = `${label}: ${data.length} ${xHeader.toLowerCase()}${data.length === 1 ? "" : "s"}, ${data[0]!.label} to ${data[data.length - 1]!.label}, up to ${formatValue(max)}${cap !== null ? `, cap ${formatValue(cap)}` : ""}.`;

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
          <g className={className}>
            {data.map((col, i) => (
              <rect
                key={col.label}
                x={cx(i) - barW / 2}
                y={y(col.value)}
                width={barW}
                height={baseline - y(col.value)}
                rx={2}
                fill="currentColor"
              />
            ))}
          </g>
          {cap !== null && (
            <>
              <line
                x1={LEFT}
                x2={width - RIGHT}
                y1={y(cap)}
                y2={y(cap)}
                strokeDasharray="5 4"
                className="stroke-fg-muted"
              />
              <text
                x={LEFT + 2}
                y={y(cap) - 4}
                fontSize={FONT_SIZE}
                className="fill-fg-muted"
              >
                Cap
              </text>
            </>
          )}
          <line
            x1={LEFT}
            x2={width - RIGHT}
            y1={baseline}
            y2={baseline}
            className="stroke-border"
          />
          <g className="fill-fg-muted" fontSize={FONT_SIZE}>
            {data.map((col, i) => (
              <text
                key={`v-${col.label}`}
                x={cx(i)}
                y={y(col.value) - 4}
                textAnchor="middle"
              >
                {formatValue(col.value)}
              </text>
            ))}
            {data.map((col, i) => (
              <text
                key={`x-${col.label}`}
                x={cx(i)}
                y={baseline + 10}
                textAnchor="end"
                transform={`rotate(-45 ${cx(i)} ${baseline + 10})`}
              >
                {col.label}
              </text>
            ))}
          </g>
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
                {xHeader}
              </th>
              <th scope="col" className="py-1 font-medium text-fg-muted">
                {valueHeader}
              </th>
            </tr>
          </thead>
          <tbody>
            {data.map((col) => (
              <tr key={col.label} className="border-t border-border">
                <td className="py-1 pr-2">{col.label}</td>
                <td className="py-1">{formatValue(col.value)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}
