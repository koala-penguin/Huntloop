import { and, asc, desc, eq } from "drizzle-orm";
import type { Db } from "../db/database";
import { jobEvents, jobs, type JobRow } from "../db/schema";
import { getJob, listJobs } from "../repo/jobs";
import { UserFacingError } from "../errors";
import { localDay } from "@/shared/local-day";
import { jobIdsWithInterviewPrep } from "../interview/prep";
import { getCurrentProfile } from "../repo/profile";
import { jobMaterials } from "../jobs/materials";
import type { ScoreResult } from "@/shared/schemas/job";
import { FOLLOW_UP_AFTER_DAYS, MIN_APPLICATIONS_FOR_RATE, PIPELINE_COLUMNS, isCalendarDate, type StatusEventData } from "@/shared/schemas/pipeline";

const DAY = 86_400_000;
/** Interview Chance tiers, highest first. */
const TIER_ORDER = ["strong", "good", "stretch", "long_shot"];

export interface PipelineCard {
  id: number;
  title: string | null;
  companyName: string | null;
  status: string;
  tier: string | null;
  eligibility: string | null;
  daysInStage: number;
  appliedAt: Date | null;
  /** Applied a while ago and nothing has changed since: suggest following up. */
  followUp: boolean;
  /** An interview is coming (its date, if recorded, hasn't passed) and there's no interview prep yet: offer to prepare. */
  prepare: boolean;
  /** For a job in Interviewing that has prep: how many of its questions are practised. */
  practised: { practised: number; questions: number } | null;
  /** For a job in Interviewing: the interview's day and round, if recorded, and whether the day is over. */
  interview: { date: string | null; round: string | null; passed: boolean } | null;
}

export interface PipelineBoard {
  columns: Record<(typeof PIPELINE_COLUMNS)[number], PipelineCard[]>;
  counts: { new: number; rejected: number; archived: number };
}

function card(job: JobRow, now: Date, prepared: Set<number> | null): PipelineCard {
  const since = job.statusChangedAt ?? job.updatedAt ?? job.createdAt;
  const daysInStage = Math.max(0, Math.floor((now.getTime() - since.getTime()) / DAY));
  return {
    id: job.id,
    title: job.title,
    companyName: job.companyName,
    status: job.status,
    tier: job.tier,
    eligibility: job.eligibility,
    daysInStage,
    appliedAt: job.appliedAt,
    followUp: job.status === "applied" && daysInStage >= FOLLOW_UP_AFTER_DAYS,
    // Prep needs a profile to outline answers from; without one there is nothing to offer yet.
    prepare: !!prepared && job.status === "interviewing" && !!job.analysisId && !prepared.has(job.id),
    practised: null,
    interview: null,
  };
}

/** Interviewing cards by the interview's day; cards on the same footing keep their Interview Chance order. */
function byInterviewDay(cards: PipelineCard[], today: string): PipelineCard[] {
  // A day behind that isn't counted as passed (it may be the form's old default) is no known day.
  const group = (c: PipelineCard) => (c.interview?.passed ? 2 : c.interview?.date && c.interview.date >= today ? 0 : 1);
  return cards
    .map((c, i) => ({ c, i }))
    .sort((a, b) => {
      const g = group(a.c) - group(b.c);
      if (g) return g;
      const da = a.c.interview?.date ?? "";
      const db = b.c.interview?.date ?? "";
      const byDay = group(a.c) === 2 ? db.localeCompare(da) : da.localeCompare(db);
      return byDay || a.i - b.i;
    })
    .map(({ c }) => c);
}

/**
 * Every job by pipeline stage, best Interview Chance first within a stage. Interviewing is the exception:
 * the soonest interview comes first, then ones without a day, then ones that have passed (newest first).
 */
export function pipelineBoard(db: Db, userId: number, now = new Date()): PipelineBoard {
  const all = listJobs(db, userId, { showIneligible: true });
  const columns = Object.fromEntries(PIPELINE_COLUMNS.map((c) => [c, [] as PipelineCard[]])) as PipelineBoard["columns"];
  const counts = { new: 0, rejected: 0, archived: 0 };
  const prepared = getCurrentProfile(db, userId) ? jobIdsWithInterviewPrep(db, userId) : null;
  for (const job of all) {
    if (job.status in columns) {
      const c = card(job, now, prepared);
      if (job.status === "interviewing") {
        const recorded = latestInterview(db, job.id);
        const passed = interviewHasPassed(recorded, localDay(now));
        if (recorded && (recorded.date || recorded.round)) c.interview = { date: recorded.date, round: recorded.round, passed };
        // Too late to prepare once the recorded interview date has passed.
        if (passed) c.prepare = false;
      }
      if (job.status === "interviewing" && prepared?.has(job.id)) {
        const prep = jobMaterials(db, userId, job.id).interviewPrep;
        c.practised = prep ? { practised: prep.practised, questions: prep.questions } : null;
      }
      columns[job.status as keyof typeof columns].push(c);
    }
    else if (job.status in counts) counts[job.status as keyof typeof counts]++;
  }
  columns.interviewing = byInterviewDay(columns.interviewing, localDay(now));
  return { columns, counts };
}

export interface TierOutcome {
  tier: string;
  applied: number;
  interviews: number;
  offers: number;
  /** Enough applications in this tier for its interview rate to mean something. */
  enough: boolean;
}

interface ApplicationOutcome {
  tier: string;
  interview: boolean;
  offer: boolean;
  /** Turned down (at any stage). */
  rejected: boolean;
}

/** Every job the user applied to (or was interviewed for), with its tier when they applied and how far it went. */
function applicationOutcomes(db: Db, userId: number): Map<number, ApplicationOutcome> {
  const rows = db
    .select({ jobId: jobEvents.jobId, toValue: jobEvents.toValue, data: jobEvents.data, tier: jobs.tier })
    .from(jobEvents)
    .innerJoin(jobs, eq(jobEvents.jobId, jobs.id))
    .where(and(eq(jobs.userId, userId), eq(jobEvents.type, "status")))
    .orderBy(asc(jobEvents.id))
    .all();
  const perJob = new Map<number, ApplicationOutcome>();
  for (const row of rows) {
    const data = (row.data ?? {}) as StatusEventData;
    let entry = perJob.get(row.jobId);
    if (!entry && ["applied", "interviewing", "offer"].includes(row.toValue ?? "")) {
      entry = { tier: data.snapshot?.tier ?? row.tier ?? "unscored", interview: false, offer: false, rejected: false };
      perJob.set(row.jobId, entry);
    }
    if (!entry) continue;
    if (row.toValue === "interviewing" || row.toValue === "offer") entry.interview = true;
    if (row.toValue === "offer") entry.offer = true;
    if (row.toValue === "rejected") {
      entry.rejected = true;
      if (["after_interview", "after_offer"].includes(data.outcome?.stage ?? "")) entry.interview = true;
    }
  }
  return perJob;
}

/**
 * How Interview Chance tiers turned out: for each job the user applied to, the tier it had when they
 * applied, and whether it reached an interview or an offer. The start of calibrating the tiers.
 */
export function outcomeStats(db: Db, userId: number): TierOutcome[] {
  const perJob = applicationOutcomes(db, userId);
  const order = [...TIER_ORDER, "unscored"];
  const byTier = new Map<string, TierOutcome>();
  for (const e of perJob.values()) {
    const t = byTier.get(e.tier) ?? { tier: e.tier, applied: 0, interviews: 0, offers: 0, enough: false };
    t.applied++;
    t.enough = t.applied >= MIN_APPLICATIONS_FOR_RATE;
    if (e.interview) t.interviews++;
    if (e.offer) t.offers++;
    byTier.set(e.tier, t);
  }
  return [...byTier.values()].sort((a, b) => order.indexOf(a.tier) - order.indexOf(b.tier));
}

export interface TierOrderFlag {
  /** The tier Huntloop rated higher… */
  higher: string;
  /** …that led to interviews less often than this lower tier. */
  lower: string;
}

/**
 * Pairs of tiers that are out of order: a lower tier that led to interviews more often than a higher one, where
 * both have enough applications to tell. Worked out in code from outcomeStats; no AI call. Unscored jobs are left out.
 */
export function tierOrderFlags(stats: TierOutcome[]): TierOrderFlag[] {
  const ranked = TIER_ORDER.map((tier) => stats.find((s) => s.tier === tier)).filter((s): s is TierOutcome => !!s?.enough);
  const flags: TierOrderFlag[] = [];
  for (let i = 0; i < ranked.length; i++) {
    for (let j = i + 1; j < ranked.length; j++) {
      const higher = ranked[i];
      const lower = ranked[j];
      if (lower.interviews / lower.applied > higher.interviews / higher.applied) flags.push({ higher: higher.tier, lower: lower.tier });
    }
  }
  return flags;
}

export type ScoreComponent = keyof ScoreResult["components"];

export interface ComponentOutcomes {
  /** Applications with a known outcome in each group (pending ones are left out). */
  interviewed: number;
  notInterviewed: number;
  /** Both groups have enough applications to compare. */
  enough: boolean;
  /** Average of each score component (0 to 1) in each group, from the job's current score. Null when a group is empty. */
  rows: Array<{ component: ScoreComponent; interviewed: number | null; notInterviewed: number | null }>;
}

const COMPONENTS: ScoreComponent[] = ["mustHaves", "seniority", "relevance", "niceToHaves", "keywords"];

/**
 * Which part of the score went with interviews: each component's average for applications that reached an
 * interview against those turned down without one. A report only; the weights are never changed from it.
 */
export function componentOutcomes(db: Db, userId: number): ComponentOutcomes {
  const perJob = applicationOutcomes(db, userId);
  const groups: Record<"interviewed" | "notInterviewed", ScoreResult["components"][]> = { interviewed: [], notInterviewed: [] };
  for (const [jobId, outcome] of perJob) {
    const group = outcome.interview ? "interviewed" : outcome.rejected ? "notInterviewed" : null;
    if (!group) continue;
    const scoreData = db.select({ scoreData: jobs.scoreData }).from(jobs).where(eq(jobs.id, jobId)).get()?.scoreData as ScoreResult | null | undefined;
    if (scoreData?.components) groups[group].push(scoreData.components);
  }
  const average = (list: ScoreResult["components"][], key: ScoreComponent) =>
    list.length ? list.reduce((sum, c) => sum + c[key], 0) / list.length : null;
  return {
    interviewed: groups.interviewed.length,
    notInterviewed: groups.notInterviewed.length,
    enough: groups.interviewed.length >= MIN_APPLICATIONS_FOR_RATE && groups.notInterviewed.length >= MIN_APPLICATIONS_FOR_RATE,
    rows: COMPONENTS.map((component) => ({ component, interviewed: average(groups.interviewed, component), notInterviewed: average(groups.notInterviewed, component) })),
  };
}

export interface HistoryEntry {
  id: number;
  type: string;
  from: string | null;
  to: string | null;
  note: string | null;
  data: StatusEventData | null;
  at: Date;
}

export function jobHistory(db: Db, jobId: number): HistoryEntry[] {
  return db
    .select()
    .from(jobEvents)
    .where(eq(jobEvents.jobId, jobId))
    .orderBy(asc(jobEvents.id))
    .all()
    .map((e) => ({ id: e.id, type: e.type, from: e.fromValue, to: e.toValue, note: e.note, data: (e.data ?? null) as StatusEventData | null, at: e.createdAt }));
}

/**
 * The interview recorded when the job last moved to Interviewing: its date and round, if the user gave them,
 * and the day it was recorded (see interviewHasPassed).
 */
export function latestInterview(db: Db, jobId: number): { date: string | null; round: string | null; recordedOn?: string } | null {
  const last = jobHistory(db, jobId)
    .filter((e) => e.type === "status" && e.to === "interviewing")
    .at(-1);
  if (!last) return null;
  // A date that isn't a real day (stored before dates were checked) would break every page that formats it.
  const date = last.data?.outcome?.date ?? null;
  return {
    date: date && isCalendarDate(date) ? date : null,
    round: last.data?.outcome?.round ?? null,
    // Only a record from before dates were entered on purpose may hold the old default (see interviewHasPassed).
    ...(last.data?.dateEntered ? {} : { recordedOn: localDay(last.at) }),
  };
}

/** The local calendar day as YYYY-MM-DD, the form interview dates are recorded in. */
export { localDay };

/**
 * True when the interview has a recorded date and that day is over. The status form used to fill the
 * interview date with the day it was saved, so in an older record a date equal to that day may be the form's
 * default rather than the interview's: it isn't treated as passed, which would stop the prep offers too early.
 * Records with a date the user entered on purpose carry no recordedOn, so the exception doesn't apply to them.
 */
export function interviewHasPassed(interview: { date: string | null; recordedOn?: string } | null, today: string = localDay()): boolean {
  return !!interview?.date && interview.date < today && interview.date !== interview.recordedOn;
}

/**
 * Orders interviews for the dashboard: upcoming ones soonest first (today counts as upcoming), then
 * ones without a known date (none, or a day behind that may be the form's old default), then ones whose
 * date has passed, most recent first. A passed one is marked, so
 * the dashboard can ask how it went instead of calling it "coming up".
 */
export function orderInterviews<T extends { interview: { date: string | null; recordedOn?: string } | null }>(items: T[], today: string): Array<T & { past: boolean }> {
  const dateOf = (item: T) => item.interview?.date ?? null;
  const past = items.filter((i) => interviewHasPassed(i.interview, today)).sort((a, b) => dateOf(b)!.localeCompare(dateOf(a)!));
  const upcoming = items.filter((i) => (dateOf(i) ?? "") >= today && dateOf(i) !== null).sort((a, b) => dateOf(a)!.localeCompare(dateOf(b)!));
  // No date, or a day behind that may be the form's old default (not counted as passed): the day is unknown.
  const undated = items.filter((i) => !past.includes(i) && !upcoming.includes(i));
  return [...upcoming.map((i) => ({ ...i, past: false })), ...undated.map((i) => ({ ...i, past: false })), ...past.map((i) => ({ ...i, past: true }))];
}

/**
 * Sets (or clears) the date and round of the interview recorded when the job last moved to Interviewing.
 * The invitation often comes before the day is fixed, so the date can be added later without moving the job.
 */
export function setInterviewDetails(db: Db, userId: number, jobId: number, details: { date: string | null; round: string | null }): void {
  const job = getJob(db, userId, jobId);
  if (!job) throw new UserFacingError("not_found");
  if (job.status !== "interviewing") throw new UserFacingError("invalid");
  if (details.date !== null && !isCalendarDate(details.date)) throw new UserFacingError("invalid");
  const round = details.round?.trim().slice(0, 80) || null;
  const event = db
    .select()
    .from(jobEvents)
    .where(and(eq(jobEvents.jobId, jobId), eq(jobEvents.type, "status"), eq(jobEvents.toValue, "interviewing")))
    .orderBy(desc(jobEvents.id))
    .limit(1)
    .get();
  if (!event) throw new UserFacingError("not_found");
  const data = (event.data ?? {}) as StatusEventData;
  const outcome = { channel: null, stage: null, note: null, ...data.outcome, date: details.date, round };
  db.update(jobEvents).set({ data: { ...data, outcome, dateEntered: true } }).where(eq(jobEvents.id, event.id)).run();
}
