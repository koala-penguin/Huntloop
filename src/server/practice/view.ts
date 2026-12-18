import type { Db } from "../db/database";
import type { JobRow } from "../db/schema";
import type { JobFit } from "../jobs/fit";
import type { PracticeFormat, PracticeLevel } from "@/shared/schemas/practice";
import { isPracticeStale, latestPractice } from "./store";

export interface PracticeView {
  doc: { id: number; version: number; language: string; simulated: boolean | null; createdAt: string } | null;
  questions: Array<{ id: string; format: PracticeFormat; level: PracticeLevel; question: string; workedAnswer: string; keyPoints: string[]; skills: string[] }>;
  /** Must-have skills no question practises, in the posting's words. */
  unpractised: string[];
  stale: boolean;
  canWrite: boolean;
}

/** The job's practice tab: the newest practice set and whether a new one can be written. */
export function practicePanelData(db: Db, userId: number, job: JobRow, fit: JobFit | null): PracticeView {
  const canWrite = !!fit;
  const practice = latestPractice(db, userId, job.id);
  if (!practice) return { doc: null, questions: [], unpractised: [], stale: false, canWrite };
  const terms = new Map((fit?.analysis.requirements ?? []).map((r) => [r.id, r.normalized]));
  const termsOf = (ids: string[]) => ids.map((id) => terms.get(id)).filter((t): t is string => !!t);
  return {
    doc: { id: practice.id, version: practice.version, language: practice.language, simulated: practice.simulated, createdAt: practice.createdAt.toISOString() },
    questions: practice.content.questions.map(({ id, format, level, question, workedAnswer, keyPoints, requirementIds }) => ({
      id,
      format,
      level,
      question,
      workedAnswer,
      keyPoints,
      skills: termsOf(requirementIds),
    })),
    unpractised: termsOf(practice.content.unpractised),
    stale: isPracticeStale(practice, job),
    canWrite,
  };
}
