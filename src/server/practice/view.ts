import type { Db } from "../db/database";
import type { JobRow } from "../db/schema";
import type { JobFit } from "../jobs/fit";
import type { PracticeFormat, PracticeLevel } from "@/shared/schemas/practice";
import { isPracticeStale, latestPractice, practiceQuestionsAsked } from "./store";
import { notesForJob, practiceKey, type InterviewNote } from "../interview/notes";

export interface PracticeView {
  doc: { id: number; version: number; language: string; simulated: boolean | null; createdAt: string } | null;
  questions: Array<{
    id: string;
    format: PracticeFormat;
    level: PracticeLevel;
    question: string;
    workedAnswer: string;
    keyPoints: string[];
    skills: string[];
    /** The user's own attempt, and whether they've marked the question tried. */
    attempt: string;
    tried: boolean;
  }>;
  /** Questions the user has marked tried. */
  tried: number;
  /** Must-have skills no question practises, in the posting's words. */
  unpractised: string[];
  stale: boolean;
  canWrite: boolean;
  /** The user's attempts at questions an earlier set asked and this one doesn't. They're kept, not lost. */
  earlierAttempts: Array<{ question: string; attempt: string; tried: boolean }>;
}

/** The job's practice tab: the newest practice set and whether a new one can be written. */
export function practicePanelData(db: Db, userId: number, job: JobRow, fit: JobFit | null): PracticeView {
  const canWrite = !!fit;
  const practice = latestPractice(db, userId, job.id);
  if (!practice) return { doc: null, questions: [], tried: 0, unpractised: [], stale: false, canWrite, earlierAttempts: [] };
  const terms = new Map((fit?.analysis.requirements ?? []).map((r) => [r.id, r.normalized]));
  const termsOf = (ids: string[]) => ids.map((id) => terms.get(id)).filter((t): t is string => !!t);
  const notes = notesForJob(db, userId, job.id);
  const questions = practice.content.questions.map(({ id, format, level, question, workedAnswer, keyPoints, requirementIds }) => {
    const note = notes.get(practiceKey(question));
    return { id, format, level, question, workedAnswer, keyPoints, skills: termsOf(requirementIds), attempt: note?.note ?? "", tried: note?.practised ?? false };
  });
  return {
    doc: { id: practice.id, version: practice.version, language: practice.language, simulated: practice.simulated, createdAt: practice.createdAt.toISOString() },
    questions,
    tried: questions.filter((q) => q.tried).length,
    unpractised: termsOf(practice.content.unpractised),
    stale: isPracticeStale(practice, job),
    canWrite,
    earlierAttempts: earlierAttempts(db, userId, job.id, notes, questions),
  };
}

const PREFIX = "practice:";

/** Attempts (with words in them) whose question this set doesn't ask, newest-asked first. */
function earlierAttempts(db: Db, userId: number, jobId: number, notes: Map<string, InterviewNote>, current: Array<{ question: string }>): PracticeView["earlierAttempts"] {
  const shown = new Set(current.map((q) => practiceKey(q.question)));
  const left = [...notes].filter(([key, n]) => key.startsWith(PREFIX) && !shown.has(key) && n.note);
  if (!left.length) return [];
  const asked = practiceQuestionsAsked(db, userId, jobId);
  const order = [...asked.keys()];
  const rank = (key: string) => (asked.has(key) ? order.indexOf(key) : order.length);
  return left
    .sort(([a], [b]) => rank(a) - rank(b))
    .map(([key, n]) => ({ question: asked.get(key) ?? key.slice(PREFIX.length), attempt: n.note, tried: n.practised }));
}
