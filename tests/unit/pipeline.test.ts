import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { jobEvents } from "@/server/db/schema";
import { createJob, getJob, setJobStatus, updateJob } from "@/server/repo/jobs";
import { componentOutcomes, interviewHasPassed, jobHistory, latestInterview, localDay, orderInterviews, outcomeStats, pipelineBoard, tierOrderFlags, type TierOutcome } from "@/server/pipeline/outcomes";
import type { ScoreResult } from "@/shared/schemas/job";
import { MIN_APPLICATIONS_FOR_RATE, outcomeSchema } from "@/shared/schemas/pipeline";
import { testDb } from "../helpers/db";

const DAY = 86_400_000;

function job(db: ReturnType<typeof testDb>["db"], userId: number, tier: string | null, title = "Frontend Engineer") {
  const row = createJob(db, userId, { source: "paste", title, companyName: "Acme" });
  return updateJob(db, row.id, { tier, score: tier ? 70 : null, eligibility: "eligible" });
}

describe("pipeline", () => {
  it("records outcomes with a tier snapshot, the applied date and when the stage changed", () => {
    const { db, userId } = testDb();
    const j = job(db, userId, "good");
    setJobStatus(db, userId, j.id, "applied", undefined, { date: "2026-09-01", channel: "referral", round: null, stage: null, note: "Via Sam" });
    const after = getJob(db, userId, j.id)!;
    expect(localDay(after.appliedAt!)).toBe("2026-09-01");
    expect(after.statusChangedAt).toBeInstanceOf(Date);
    const status = jobHistory(db, j.id).find((e) => e.type === "status")!;
    expect(status).toMatchObject({ from: "new", to: "applied", data: { snapshot: { tier: "good", score: 70 }, outcome: { channel: "referral", note: "Via Sam" } } });

    // The applied date is kept when the job moves on.
    setJobStatus(db, userId, j.id, "interviewing", undefined, { date: "2026-09-20", channel: null, round: "Phone screen", stage: null, note: null });
    expect(localDay(getJob(db, userId, j.id)!.appliedAt!)).toBe("2026-09-01");
  });

  it("groups jobs by stage and suggests a follow-up after two quiet weeks", () => {
    const { db, userId } = testDb();
    const a = job(db, userId, "strong", "A");
    const b = job(db, userId, "good", "B");
    job(db, userId, null, "C");
    setJobStatus(db, userId, a.id, "applied");
    setJobStatus(db, userId, b.id, "rejected", undefined, { date: null, channel: null, round: null, stage: "no_response", note: null });
    const soon = pipelineBoard(db, userId, new Date(Date.now() + 3 * DAY));
    expect(soon.columns.applied.map((c) => [c.title, c.daysInStage, c.followUp])).toEqual([["A", 3, false]]);
    expect(soon.counts).toEqual({ new: 1, rejected: 1, archived: 0 });
    expect(pipelineBoard(db, userId, new Date(Date.now() + 15 * DAY)).columns.applied[0].followUp).toBe(true);
  });

  it("shows how the tier at application time turned into interviews and offers", () => {
    const { db, userId } = testDb();
    const strong1 = job(db, userId, "strong");
    const strong2 = job(db, userId, "strong");
    const stretch = job(db, userId, "stretch");
    const recruiter = job(db, userId, "good");
    for (const j of [strong1, strong2, stretch]) setJobStatus(db, userId, j.id, "applied");
    setJobStatus(db, userId, strong1.id, "interviewing");
    setJobStatus(db, userId, strong1.id, "offer");
    setJobStatus(db, userId, stretch.id, "rejected", undefined, { date: null, channel: null, round: null, stage: "after_interview", note: null });
    // A recruiter reached out: straight to interviewing counts as an application too.
    setJobStatus(db, userId, recruiter.id, "interviewing");
    // Re-tiering after applying doesn't rewrite history.
    updateJob(db, strong2.id, { tier: "long_shot" });

    expect(outcomeStats(db, userId)).toEqual([
      { tier: "strong", applied: 2, interviews: 1, offers: 1, enough: false },
      { tier: "good", applied: 1, interviews: 1, offers: 0, enough: false },
      { tier: "stretch", applied: 1, interviews: 1, offers: 0, enough: false },
    ]);
  });

  it("says a tier's interview rate means something only from enough applications", () => {
    const { db, userId } = testDb();
    const strong = Array.from({ length: MIN_APPLICATIONS_FOR_RATE }, () => job(db, userId, "strong"));
    const good = Array.from({ length: MIN_APPLICATIONS_FOR_RATE - 1 }, () => job(db, userId, "good"));
    for (const j of [...strong, ...good]) setJobStatus(db, userId, j.id, "applied");
    setJobStatus(db, userId, strong[0].id, "interviewing");

    expect(outcomeStats(db, userId)).toEqual([
      { tier: "strong", applied: MIN_APPLICATIONS_FOR_RATE, interviews: 1, offers: 0, enough: true },
      { tier: "good", applied: MIN_APPLICATIONS_FOR_RATE - 1, interviews: 0, offers: 0, enough: false },
    ]);
  });
});

describe("tiers out of order", () => {
  const row = (tier: string, applied: number, interviews: number): TierOutcome => ({ tier, applied, interviews, offers: 0, enough: applied >= MIN_APPLICATIONS_FOR_RATE });

  it("flags a lower tier that led to interviews more often than a higher one", () => {
    expect(tierOrderFlags([row("strong", 6, 1), row("good", 5, 3), row("stretch", 5, 0)])).toEqual([{ higher: "strong", lower: "good" }]);
    // Every out-of-order pair, not only neighbours.
    expect(tierOrderFlags([row("strong", 5, 0), row("good", 5, 1), row("long_shot", 5, 2)])).toEqual([
      { higher: "strong", lower: "good" },
      { higher: "strong", lower: "long_shot" },
      { higher: "good", lower: "long_shot" },
    ]);
  });

  it("says nothing when the tiers are in order, tied, too small or unscored", () => {
    expect(tierOrderFlags([row("strong", 5, 3), row("good", 5, 2), row("stretch", 5, 2)])).toEqual([]);
    expect(tierOrderFlags([row("strong", 5, 0), row("good", MIN_APPLICATIONS_FOR_RATE - 1, 4)])).toEqual([]);
    expect(tierOrderFlags([row("strong", 5, 0), row("unscored", 9, 9)])).toEqual([]);
  });

  it("works from the outcomes recorded on the pipeline", () => {
    const { db, userId } = testDb();
    const strong = Array.from({ length: MIN_APPLICATIONS_FOR_RATE }, () => job(db, userId, "strong"));
    const stretch = Array.from({ length: MIN_APPLICATIONS_FOR_RATE }, () => job(db, userId, "stretch"));
    for (const j of [...strong, ...stretch]) setJobStatus(db, userId, j.id, "applied");
    setJobStatus(db, userId, stretch[0].id, "interviewing");
    expect(tierOrderFlags(outcomeStats(db, userId))).toEqual([{ higher: "strong", lower: "stretch" }]);
  });
});

describe("which part of the score went with interviews", () => {
  const scored = (db: ReturnType<typeof testDb>["db"], userId: number, mustHaves: number, keywords: number) => {
    const j = job(db, userId, "good");
    const components = { mustHaves, seniority: 0.7, relevance: 0.5, niceToHaves: 0.5, keywords };
    updateJob(db, j.id, { scoreData: { components } as unknown as ScoreResult });
    setJobStatus(db, userId, j.id, "applied");
    return j;
  };

  it("averages each component for applications that reached an interview against those turned down without one", () => {
    const { db, userId } = testDb();
    const n = MIN_APPLICATIONS_FOR_RATE;
    for (let i = 0; i < n; i++) setJobStatus(db, userId, scored(db, userId, 0.9, 0.4).id, "interviewing");
    for (let i = 0; i < n; i++) setJobStatus(db, userId, scored(db, userId, 0.3, 0.6).id, "rejected");
    // Still waiting: left out of both groups.
    scored(db, userId, 0, 0);
    // Turned down after an interview counts as reaching one.
    setJobStatus(db, userId, scored(db, userId, 0.9, 0.4).id, "rejected", undefined, { date: null, channel: null, round: null, stage: "after_interview", note: null });

    const report = componentOutcomes(db, userId);
    expect(report).toMatchObject({ interviewed: n + 1, notInterviewed: n, enough: true });
    const row = (c: string) => report.rows.find((r) => r.component === c)!;
    expect(row("mustHaves").interviewed).toBeCloseTo(0.9);
    expect(row("mustHaves").notInterviewed).toBeCloseTo(0.3);
    expect(row("keywords").interviewed).toBeCloseTo(0.4);
    expect(row("keywords").notInterviewed).toBeCloseTo(0.6);
  });

  it("isn't enough to compare until both groups have enough applications", () => {
    const { db, userId } = testDb();
    setJobStatus(db, userId, scored(db, userId, 0.9, 0.4).id, "interviewing");
    const report = componentOutcomes(db, userId);
    expect(report).toMatchObject({ interviewed: 1, notInterviewed: 0, enough: false });
    expect(report.rows.find((r) => r.component === "mustHaves")).toEqual({ component: "mustHaves", interviewed: 0.9, notInterviewed: null });
  });

  it("offers interview prep only once there's a profile to prepare from", () => {
    const { db, userId } = testDb();
    const j = updateJob(db, job(db, userId, "good").id, { analysisId: 1 });
    setJobStatus(db, userId, j.id, "interviewing");
    expect(pipelineBoard(db, userId).columns.interviewing[0].prepare).toBe(false);
  });

  it("remembers the latest interview's date and round", () => {
    const { db, userId } = testDb();
    const j = job(db, userId, "good");
    expect(latestInterview(db, j.id)).toBeNull();
    setJobStatus(db, userId, j.id, "interviewing", undefined, { date: "2026-12-22", channel: null, round: "Phone screen", stage: null, note: null });
    setJobStatus(db, userId, j.id, "applied");
    setJobStatus(db, userId, j.id, "interviewing", undefined, { date: "2027-01-05", channel: null, round: "Panel", stage: null, note: null });
    expect(latestInterview(db, j.id)).toMatchObject({ date: "2027-01-05", round: "Panel" });
    const k = job(db, userId, "good", "B");
    setJobStatus(db, userId, k.id, "interviewing");
    expect(latestInterview(db, k.id)).toMatchObject({ date: null, round: null });
  });

  it("accepts only real calendar days as outcome dates, and ignores a stored one that isn't", () => {
    expect(outcomeSchema.safeParse({ date: "2027-02-28" }).success).toBe(true);
    for (const date of ["2026-13-01", "2026-02-30", "0000-00-00", "2026-1-5"]) expect(outcomeSchema.safeParse({ date }).success).toBe(false);
    const { db, userId } = testDb();
    const j = job(db, userId, "good");
    // Written straight to the store, as an older version (or a hand-made request) could have.
    setJobStatus(db, userId, j.id, "interviewing", undefined, { date: "2026-13-01", channel: null, round: "Panel", stage: null, note: null });
    expect(latestInterview(db, j.id)).toMatchObject({ date: null, round: "Panel" });
  });
});

describe("interviews on the dashboard", () => {
  const item = (id: string, date: string | null, withInterview = true) => ({ id, interview: withInterview ? { date } : null });

  it("puts upcoming interviews first, then undated ones, then passed ones (newest first)", () => {
    const ordered = orderInterviews(
      [item("past-old", "2026-12-01"), item("none", null, false), item("later", "2027-01-10"), item("past-new", "2026-12-18"), item("today", "2026-12-20"), item("undated", null), item("soon", "2026-12-22")],
      "2026-12-20",
    );
    expect(ordered.map((i) => i.id)).toEqual(["today", "soon", "later", "none", "undated", "past-new", "past-old"]);
    expect(ordered.filter((i) => i.past).map((i) => i.id)).toEqual(["past-new", "past-old"]);
  });

  it("keeps an interview whose day may be the form's old default, among the undated ones", () => {
    const ordered = orderInterviews(
      [{ id: "default", interview: { date: "2026-12-10", recordedOn: "2026-12-10" } }, { id: "soon", interview: { date: "2026-12-22", recordedOn: "2026-12-10" } }, { id: "past", interview: { date: "2026-12-18", recordedOn: "2026-12-10" } }],
      "2026-12-20",
    );
    expect(ordered.map((i) => [i.id, i.past])).toEqual([["soon", false], ["default", false], ["past", true]]);
  });

  it("writes today's date the way interview dates are recorded", () => {
    expect(localDay(new Date(2026, 0, 5, 23, 30))).toBe("2026-01-05");
  });
});

describe("has the interview passed?", () => {
  it("counts a recorded day that's over, but not one that may be the form's old default", () => {
    expect(interviewHasPassed({ date: "2026-12-18", recordedOn: "2026-12-10" }, "2026-12-20")).toBe(true);
    expect(interviewHasPassed({ date: "2026-12-20", recordedOn: "2026-12-10" }, "2026-12-20")).toBe(false);
    expect(interviewHasPassed({ date: "2026-12-22", recordedOn: "2026-12-10" }, "2026-12-20")).toBe(false);
    // Saved with the date the form used to fill in: the real interview day is unknown.
    expect(interviewHasPassed({ date: "2026-12-10", recordedOn: "2026-12-10" }, "2026-12-20")).toBe(false);
    expect(interviewHasPassed({ date: null, recordedOn: "2026-12-10" }, "2026-12-20")).toBe(false);
    expect(interviewHasPassed(null, "2026-12-20")).toBe(false);
  });
});

describe("the Interviewing column", () => {
  it("puts the soonest interview first, then undated ones, then passed ones", () => {
    const { db, userId } = testDb();
    const day = (offset: number) => localDay(new Date(Date.now() + offset * 86_400_000));
    const make = (tier: string, date: string | null) => {
      const j = job(db, userId, tier);
      setJobStatus(db, userId, j.id, "interviewing", undefined, { date, channel: null, round: null, stage: null, note: null });
      return j.id;
    };
    const later = make("strong", day(20));
    const undated = make("good", null);
    const soon = make("long_shot", day(2));
    const passed = make("strong", day(-5));
    expect(pipelineBoard(db, userId).columns.interviewing.map((c) => c.id)).toEqual([soon, later, undated, passed]);
  });

  it("doesn't put a day behind that may be the form's old default ahead of the soonest interview", () => {
    const { db, userId } = testDb();
    const ago = new Date(Date.now() - 5 * 86_400_000);
    const soon = job(db, userId, "long_shot");
    setJobStatus(db, userId, soon.id, "interviewing", undefined, { date: localDay(new Date(Date.now() + 2 * 86_400_000)), channel: null, round: null, stage: null, note: null });
    const old = job(db, userId, "strong");
    setJobStatus(db, userId, old.id, "interviewing", undefined, { date: localDay(ago), channel: null, round: null, stage: null, note: null });
    // Saved five days ago with that day's date, as the status form used to fill in (before dates were marked as entered).
    oldDefault(db, old.id, ago);
    const column = pipelineBoard(db, userId).columns.interviewing;
    expect(column.map((c) => c.id)).toEqual([soon.id, old.id]);
    expect(column[1].interview?.passed).toBe(false);
  });
});

/** Turns a job's move to Interviewing into a record from before entered dates were marked, saved at `at`. */
function oldDefault(db: ReturnType<typeof testDb>["db"], jobId: number, at: Date) {
  for (const e of db.select().from(jobEvents).where(eq(jobEvents.jobId, jobId)).all()) {
    const data = { ...((e.data ?? {}) as Record<string, unknown>) };
    delete data.dateEntered;
    db.update(jobEvents).set({ createdAt: at, data }).where(eq(jobEvents.id, e.id)).run();
  }
}

describe("interview dates the user entered", () => {
  it("count as passed once the day is over, even when entered on the day the job moved", () => {
    const { db, userId } = testDb();
    const ago = new Date(Date.now() - 5 * 86_400_000);
    const entered = job(db, userId, "good");
    setJobStatus(db, userId, entered.id, "interviewing", undefined, { date: localDay(ago), channel: null, round: null, stage: null, note: null });
    db.update(jobEvents).set({ createdAt: ago }).where(eq(jobEvents.jobId, entered.id)).run();
    expect(latestInterview(db, entered.id)).toEqual({ date: localDay(ago), round: null });
    expect(pipelineBoard(db, userId).columns.interviewing[0].interview?.passed).toBe(true);
    // The same record from before dates were marked may hold the old default, so it isn't taken as passed.
    oldDefault(db, entered.id, ago);
    expect(pipelineBoard(db, userId).columns.interviewing[0].interview?.passed).toBe(false);
  });
});
