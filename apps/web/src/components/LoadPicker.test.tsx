// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { LoadPicker } from "./LoadPicker";

afterEach(cleanup);

const options = [20, 30, 40, 50, 60];

const nearest = (load: number): number | null =>
  options.reduce((best, option) =>
    Math.abs(option - load) < Math.abs(best - load) ? option : best,
  );

function Harness({
  initial,
  snap = nearest,
}: {
  initial: number;
  snap?: (load: number) => number | null;
}) {
  const [value, setValue] = useState(initial);
  return (
    <LoadPicker
      label="Weight"
      unit="lb"
      value={value}
      options={options}
      snap={snap}
      onValueChange={setValue}
    />
  );
}

const field = () =>
  screen.getByRole<HTMLInputElement>("spinbutton", { name: "Weight" });

describe("LoadPicker", () => {
  it("steps to the neighbouring loads and stops at the ends", async () => {
    const user = userEvent.setup();
    render(<Harness initial={50} />);
    const up = screen.getByRole("button", { name: "Increase Weight" });
    const down = screen.getByRole("button", { name: "Decrease Weight" });
    await user.click(up);
    expect(field().value).toBe("60");
    expect((up as HTMLButtonElement).disabled).toBe(true);
    for (let i = 0; i < 4; i++) await user.click(down);
    expect(field().value).toBe("20");
    expect((down as HTMLButtonElement).disabled).toBe(true);
  });

  it("steps past a typed value that isn't one of the options", async () => {
    const user = userEvent.setup();
    render(<Harness initial={45} />);
    const up = screen.getByRole("button", { name: "Increase Weight" });
    const down = screen.getByRole("button", { name: "Decrease Weight" });
    await user.click(up);
    expect(field().value).toBe("50");
    await user.click(down);
    expect(field().value).toBe("40");
    await user.click(down);
    expect(field().value).toBe("30");
  });

  it("snaps a typed weight to the nearest load the equipment can make", async () => {
    const user = userEvent.setup();
    render(<Harness initial={40} />);
    await user.click(field());
    await user.keyboard("52");
    expect(field().value).toBe("52");
    await user.keyboard("{Enter}");
    expect(field().value).toBe("50");
    expect(field().getAttribute("aria-valuenow")).toBe("50");
  });

  it("accepts a comma decimal", async () => {
    const user = userEvent.setup();
    render(<Harness initial={40} />);
    await user.click(field());
    await user.keyboard("47,6");
    await user.keyboard("{Enter}");
    expect(field().value).toBe("50");
  });

  it("keeps the previous weight when the field is cleared", async () => {
    const user = userEvent.setup();
    render(<Harness initial={40} />);
    await user.click(field());
    await user.keyboard("{Backspace}{Backspace}");
    expect(field().value).toBe("");
    await user.tab();
    expect(field().value).toBe("40");
    expect(field().getAttribute("aria-valuenow")).toBe("40");
  });

  it("keeps the focused weight when nothing snaps", async () => {
    const user = userEvent.setup();
    render(<Harness initial={40} snap={() => null} />);
    await user.click(field());
    await user.keyboard("52");
    await user.tab();
    expect(field().value).toBe("40");
    expect(field().getAttribute("aria-valuenow")).toBe("40");
  });

  it("restores the original on Escape", async () => {
    const user = userEvent.setup();
    render(<Harness initial={40} />);
    await user.click(field());
    await user.keyboard("52");
    expect(field().value).toBe("52");
    await user.keyboard("{Escape}");
    expect(field().value).toBe("40");
    expect(field().getAttribute("aria-valuenow")).toBe("40");
  });
});
