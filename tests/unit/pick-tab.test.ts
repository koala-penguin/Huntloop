import { describe, expect, it } from "vitest";
import { pickTab } from "@/components/ui/pick-tab";

describe("pickTab", () => {
  const tabs = [{ value: "fit" }, { value: "posting" }, { value: "interview" }, { value: "practice" }];
  it("opens the requested tab when the page has it", () => {
    expect(pickTab(tabs, "interview", "fit")).toBe("interview");
    expect(pickTab(tabs, "practice", "fit")).toBe("practice");
  });
  it("falls back to the default for a missing, unknown or empty request", () => {
    expect(pickTab(tabs, null, "fit")).toBe("fit");
    expect(pickTab(tabs, undefined, "posting")).toBe("posting");
    expect(pickTab(tabs, "", "fit")).toBe("fit");
    expect(pickTab(tabs, "nope", "fit")).toBe("fit");
  });
  it("doesn't open a tab the page left out (no Interview Chance tab before scoring)", () => {
    expect(pickTab([{ value: "posting" }], "fit", "posting")).toBe("posting");
  });
});
