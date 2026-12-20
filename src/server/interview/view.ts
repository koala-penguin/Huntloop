import type { Db } from "../db/database";
import type { JobRow } from "../db/schema";
import type { JobFit } from "../jobs/fit";
import { getCurrentProfile } from "../repo/profile";
import { blockingCount, type FlagKind } from "@/shared/schemas/cv";
import type { InterviewQuestionKind, StarPart } from "@/shared/schemas/interview";
import { isPrepStale, latestInterviewPrep, questionsAskedForJob } from "./prep";
import { notesForJob, questionKey, type InterviewNote } from "./notes";
import { interviewHasPassed, latestInterview } from "../pipeline/outcomes";

export interface InterviewPointView {
  id: string;
  part: StarPart;
  text: string;
  sources: Array<{ quote: string; verified: boolean }>;
  flags: Array<{ id: string; kind: FlagKind; severity: "block" | "warn"; params: Record<string, string | number> }>;
}

export interface InterviewQuestionView {
  id: string;
  question: string;
  kind: InterviewQuestionKind;
  why: string;
  /** The posting's words for the requirements it probes. */
  requirements: string[];
  outline: { role: string | null; points: InterviewPointView[]; missingParts: StarPart[] } | null;
  /** The user's own practice note and whether they've practised it. */
  note: string;
  practised: boolean;
}

export interface InterviewPrepView {
  doc: { id: number; version: number; language: string; simulated: boolean | null; createdAt: string } | null;
  questions: InterviewQuestionView[];
  /** Must-have requirements no question covers, in the posting's words. */
  uncovered: string[];
  /** Answer points that couldn't be traced to the profile. */
  blocking: number;
  /** Questions the user has marked practised. */
  practised: number;
  stale: boolean;
  canWrite: boolean;
  /** The interview recorded when the job moved to Interviewing (while it's still there). */
  interview: { date: string | null; round: string | null; passed: boolean } | null;
  /** The job is in Interviewing, so its interview date and round can be set. */
  interviewing: boolean;
  /** The user's notes on questions an earlier version asked and this one doesn't. They're kept, not lost. */
  earlierNotes: Array<{ question: string; note: string; practised: boolean }>;
}

/** The job's interview prep tab: the newest questions and outlines, and whether new ones can be written. */
export function interviewPrepPanelData(db: Db, userId: number, job: JobRow, fit: JobFit | null): InterviewPrepView {
  const profile = getCurrentProfile(db, userId);
  const canWrite = !!profile && !!fit;
  const prep = latestInterviewPrep(db, userId, job.id);
  const recorded = job.status === "interviewing" ? latestInterview(db, job.id) : null;
  const interview = recorded && (recorded.date || recorded.round) ? { date: recorded.date, round: recorded.round, passed: interviewHasPassed(recorded) } : null;
  if (!prep) return { doc: null, questions: [], uncovered: [], blocking: 0, practised: 0, stale: false, canWrite, interview, interviewing: job.status === "interviewing", earlierNotes: [] };
  const terms = new Map((fit?.analysis.requirements ?? []).map((r) => [r.id, r.normalized]));
  const termsOf = (ids: string[]) => ids.map((id) => terms.get(id)).filter((t): t is string => !!t);
  const roles = new Map((profile?.data.experience ?? []).map((e) => [e.id, [e.title, e.company].filter(Boolean).join(", ")]));
  const outlines = new Map(prep.content.outlines.map((o) => [o.questionId, o]));
  const notes = notesForJob(db, userId, job.id);
  const questions: InterviewQuestionView[] = prep.content.questions.map((q) => {
    const o = outlines.get(q.id);
    const note = notes.get(questionKey(q.question));
    return {
      id: q.id,
      question: q.question,
      kind: q.kind,
      why: q.why,
      requirements: termsOf(q.requirementIds),
      outline: o
        ? {
            role: o.experienceId ? (roles.get(o.experienceId) ?? null) : null,
            points: o.points.map((p) => ({
              id: p.id,
              part: p.part,
              text: p.text,
              sources: p.sourceRefs.map((r) => ({ quote: r.quote, verified: !!r.verified })),
              flags: prep.flags.filter((f) => f.lineId === p.id).map(({ id, kind, severity, params }) => ({ id, kind, severity, params })),
            })),
            missingParts: o.missingParts,
          }
        : null,
      note: note?.note ?? "",
      practised: note?.practised ?? false,
    };
  });
  return {
    doc: { id: prep.id, version: prep.version, language: prep.language, simulated: prep.simulated, createdAt: prep.createdAt.toISOString() },
    questions,
    uncovered: termsOf(prep.content.uncovered),
    blocking: blockingCount(prep.flags),
    practised: questions.filter((q) => q.practised).length,
    stale: isPrepStale(prep, profile, job),
    canWrite,
    interview,
    interviewing: job.status === "interviewing",
    earlierNotes: earlierNotes(db, userId, job.id, notes, questions),
  };
}

/** Notes (with words in them) whose question this version doesn't ask, newest-asked first. */
function earlierNotes(db: Db, userId: number, jobId: number, notes: Map<string, InterviewNote>, current: InterviewQuestionView[]): InterviewPrepView["earlierNotes"] {
  const shown = new Set(current.map((q) => questionKey(q.question)));
  const left = [...notes].filter(([key, n]) => !shown.has(key) && !key.startsWith("practice:") && n.note);
  if (!left.length) return [];
  const asked = questionsAskedForJob(db, userId, jobId);
  const order = [...asked.keys()];
  const rank = (key: string) => (asked.has(key) ? order.indexOf(key) : order.length);
  return left
    .sort(([a], [b]) => rank(a) - rank(b))
    .map(([key, n]) => ({ question: asked.get(key) ?? key, note: n.note, practised: n.practised }));
}
