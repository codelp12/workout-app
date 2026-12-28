// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ColumnChart } from "./ColumnChart";

afterEach(cleanup);

const fmt = (v: number) => `${v}`;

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

describe("ColumnChart", () => {
  it("draws a column per entry with values and labels", () => {
    const { container } = render(
      <ColumnChart
        label="Weekly hard sets, Chest"
        data={[
          { label: "Nov 2", value: 4 },
          { label: "Nov 9", value: 6 },
          { label: "Nov 16", value: 0 },
        ]}
        cap={20}
        formatValue={fmt}
        valueHeader="Sets"
      />,
    );
    expect(
      screen.getByRole("img", {
        name: "Weekly hard sets, Chest: 3 weeks, Nov 2 to Nov 16, up to 20, cap 20.",
      }),
    ).toBeTruthy();
    expect(container.querySelectorAll("rect")).toHaveLength(3);
    // The cap gets a marked dashed line and a label.
    expect(container.querySelector("[stroke-dasharray]")).toBeTruthy();
    expect(screen.getByText("Cap")).toBeTruthy();
    const table = screen.getByRole("table", {
      name: "Weekly hard sets, Chest",
    });
    expect(within(table).getAllByRole("row")).toHaveLength(4);
    expectNoNaN(container);
  });

  it("renders all-zero data without NaN", () => {
    const { container } = render(
      <ColumnChart
        label="Empty weeks"
        data={[
          { label: "Nov 2", value: 0 },
          { label: "Nov 9", value: 0 },
        ]}
        formatValue={fmt}
      />,
    );
    expect(container.querySelectorAll("rect")).toHaveLength(2);
    expectNoNaN(container);
  });

  it("renders a single column", () => {
    const { container } = render(
      <ColumnChart
        label="One week"
        data={[{ label: "Nov 9", value: 7 }]}
        cap={20}
        formatValue={fmt}
      />,
    );
    expect(container.querySelectorAll("rect")).toHaveLength(1);
    expect(container.querySelector("svg")!.textContent).toContain("7");
    expectNoNaN(container);
  });
});
