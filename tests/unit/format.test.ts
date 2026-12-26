import { describe, expect, it } from "vitest";
import { formatLocalDate, formatUsd, salaryLine } from "@/lib/format";

const label = (basis: string) => ({ base: "base", base_plus_super: "plus super", package: "package incl. super" })[basis] ?? basis;

describe("salary line", () => {
  it("doesn't repeat the basis when the posting's own text already says it", () => {
    const salary = { text: "$180,000 – $200,000 plus super and equity.", min: 180000, max: 200000, currency: "AUD", basis: "base_plus_super" };
    expect(salaryLine(salary, "en-AU", label)).toBe("$180,000 – $200,000 plus super and equity.");
  });

  it("adds the basis to a formatted range", () => {
    const salary = { text: null, min: 150000, max: 170000, currency: "AUD", basis: "base_plus_super" };
    expect(salaryLine(salary, "en-AU", label)).toBe("AUD 150,000 – 170,000 · plus super");
  });

  it("leaves out an unknown basis and handles no salary", () => {
    expect(salaryLine({ text: "Competitive", min: null, max: null, currency: null, basis: "unknown" }, "en-AU", label)).toBe("Competitive");
    expect(salaryLine({ text: null, min: null, max: null, currency: null, basis: "base" }, "en-AU", label)).toBeNull();
    expect(salaryLine(null, "en-AU", label)).toBeNull();
  });
});

describe("formatUsd", () => {
  it("formats dollars and fractions of a cent", () => {
    expect(formatUsd(1.5, "en-US")).toBe("$1.50");
    expect(formatUsd(0.0042, "en-US")).toBe("$0.0042");
  });
});

describe("local dates", () => {
  it("shows a moment as the day it was where Huntloop runs, whatever the time zone", () => {
    // Just after midnight and just before midnight, local time: UTC formatting would move one of them a day in most zones.
    expect(formatLocalDate(new Date(2026, 8, 1, 0, 30), "en-AU")).toBe("1 Sept 2026");
    expect(formatLocalDate(new Date(2026, 8, 1, 23, 30), "en-AU")).toBe("1 Sept 2026");
    expect(formatLocalDate(null, "en-AU")).toBeNull();
  });
});

describe("today's date for prompts and notes", () => {
  it("is the local calendar day, not the UTC one", async () => {
    const { localDay } = await import("@/shared/local-day");
    // Early morning and late evening, local time: the UTC day differs from one of them almost everywhere.
    expect(localDay(new Date(2026, 11, 20, 0, 30))).toBe("2026-12-20");
    expect(localDay(new Date(2026, 11, 20, 23, 30))).toBe("2026-12-20");
  });
});
