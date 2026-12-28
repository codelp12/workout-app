// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { LineChart } from "./LineChart";

afterEach(cleanup);

const fmt = (v: number) => `${v} lb`;

/** Every rendered svg attribute is a real number, never NaN. */
function expectNoNaN(container: HTMLElement) {
  const bad: string[] = [];
  for (const el of container.querySelectorAll("*")) {
    for (const attr of Array.from(el.attributes)) {
      if (attr.value.includes("NaN")) bad.push(`${el.tagName}.${attr.name}`);
    }
  }
  expect(bad).toEqual([]);
}

describe("LineChart", () => {
  it("draws a series, padding the domain and labelling the range", () => {
    const { container } = render(
      <LineChart
        label="Estimated 1RM, Bench"
        data={[
          { date: "2026-11-02", value: 70 },
          { date: "2026-11-09", value: 74 },
          { date: "2026-11-16", value: 72 },
        ]}
        formatValue={fmt}
      />,
    );
    expect(
      screen.getByRole("img", {
        name: "Estimated 1RM, Bench: 3 points, Nov 2, 2026 to Nov 16, 2026, 70 lb to 74 lb.",
      }),
    ).toBeTruthy();
    expect(container.querySelectorAll("circle")).toHaveLength(3);
    expect(container.querySelector("polyline")).toBeTruthy();
    expectNoNaN(container);
  });

  it("still draws a flat series, mid-height, with one value label", () => {
    const { container } = render(
      <LineChart
        label="Flat"
        data={[
          { date: "2026-11-02", value: 60 },
          { date: "2026-11-09", value: 60 },
        ]}
        formatValue={fmt}
      />,
    );
    const line = container.querySelector("polyline")!;
    expect(line.getAttribute("points")).toBeTruthy();
    const cy = [...container.querySelectorAll("circle")].map((c) =>
      Number(c.getAttribute("cy")),
    );
    expect(cy).toHaveLength(2);
    // Padded symmetrically, the flat line sits at the plot's mid-height.
    for (const y of cy) expect(y).toBeCloseTo(14 + (176 - 14 - 26) / 2, 0);
    // Inside the svg the flat value is labelled once, not twice.
    const labels = [...container.querySelectorAll("svg text")].map(
      (t) => t.textContent,
    );
    expect(labels.filter((t) => t === "60 lb")).toHaveLength(1);
    expectNoNaN(container);
  });

  it("draws a single point as a dot with its value, no line", () => {
    const { container } = render(
      <LineChart
        label="One"
        data={[{ date: "2026-11-09", value: 76 }]}
        formatValue={fmt}
      />,
    );
    expect(
      screen.getByRole("img", {
        name: "One: 1 point on Nov 9, 2026, 76 lb.",
      }),
    ).toBeTruthy();
    expect(container.querySelectorAll("circle")).toHaveLength(1);
    expect(container.querySelector("polyline")).toBeNull();
    // The dot carries its value next to it.
    expect(container.querySelector("svg")!.textContent).toContain("76 lb");
    expectNoNaN(container);
  });

  it("keeps only the last dot past thirty points", () => {
    const points = Array.from({ length: 35 }, (_, i) => ({
      date: `2026-${`${Math.floor(i / 28) + 1}`.padStart(2, "0")}-${`${(i % 28) + 1}`.padStart(2, "0")}`,
      value: 50 + i,
    }));
    const { container } = render(
      <LineChart label="Long" data={points} formatValue={fmt} />,
    );
    expect(container.querySelectorAll("circle")).toHaveLength(1);
    expectNoNaN(container);
  });

  it("shows every point as a table, newest first", () => {
    render(
      <LineChart
        label="Table"
        data={[
          { date: "2026-11-02", value: 70 },
          { date: "2026-11-09", value: 74 },
        ]}
        formatValue={fmt}
        valueHeader="Estimated 1RM"
      />,
    );
    const table = screen.getByRole("table", { name: "Table" });
    expect(within(table).getByRole("columnheader", { name: "Date" }));
    expect(
      within(table).getByRole("columnheader", { name: "Estimated 1RM" }),
    ).toBeTruthy();
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows.map((r) => r.textContent)).toEqual([
      "Nov 9, 202674 lb",
      "Nov 2, 202670 lb",
    ]);
  });
});

describe("LineChart invert", () => {
  const points = [
    { date: "2026-11-02", value: 600 },
    { date: "2026-11-09", value: 500 },
    { date: "2026-11-16", value: 550 },
  ];

  it("draws lower values higher, with the axis labels following", () => {
    const normal = render(
      <LineChart label="Pace" data={points} formatValue={fmt} />,
    );
    const high = [...normal.container.querySelectorAll("circle")].map((c) =>
      Number(c.getAttribute("cy")),
    );
    // Normally the smallest value (500) sits lowest.
    expect(high[1]).toBeGreaterThan(high[0]!);
    normal.unmount();

    const inverted = render(
      <LineChart label="Pace" data={points} formatValue={fmt} invert />,
    );
    const low = [...inverted.container.querySelectorAll("circle")].map((c) =>
      Number(c.getAttribute("cy")),
    );
    // Inverted, the smallest value (fastest) sits highest.
    expect(low[1]).toBeLessThan(low[0]!);
    const labels = [...inverted.container.querySelectorAll("text")].map(
      (t) => ({ text: t.textContent, y: Number(t.getAttribute("y")) }),
    );
    const max = labels.find((l) => l.text === "600 lb")!;
    const min = labels.find((l) => l.text === "500 lb")!;
    expect(max.y).toBeGreaterThan(min.y);
    expectNoNaN(inverted.container);
  });
});
