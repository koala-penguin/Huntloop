import { and, desc, eq, max } from "drizzle-orm";
import type { Db } from "../db/database";
import { cvDocuments, jobEvents, type JobRow } from "../db/schema";
import type { AiContext } from "../ai/client";
import { PRACTICE_PROMPT_VERSION } from "../ai/tasks/practice-questions";
import { PRACTICE_KIND } from "../repo/cv-documents";
import { getCurrentProfile } from "../repo/profile";
import { getJob } from "../repo/jobs";
import { UserFacingError } from "../errors";
import type { CvLanguage } from "@/shared/schemas/cv";
import type { PracticeQuestion } from "@/shared/schemas/practice";
import { practiceQuestionsForJob } from "./questions";
import { practiceKey } from "../interview/notes";

/**
 * A job's practice set for technical tests, kept as versions in cv_documents (kind "practice"). Built
 * from the posting alone, so it holds nothing from the profile and nothing in it becomes a profile fact.
 */

export interface PracticeContent {
  language: CvLanguage;
  questions: PracticeQuestion[];
  /** Must-have skills no question practises. */
  unpractised: string[];
}

export interface StoredPractice {
  id: number;
  jobId: number;
  version: number;
  analysisId: number | null;
  language: string;
  model: string;
  simulated: boolean | null;
  content: PracticeContent;
  createdAt: Date;
}

const owner = (userId: number, jobId: number) => and(eq(cvDocuments.userId, userId), eq(cvDocuments.kind, PRACTICE_KIND), eq(cvDocuments.jobId, jobId));

function toStored(row: typeof cvDocuments.$inferSelect): StoredPractice {
  return {
    id: row.id,
    jobId: row.jobId!,
    version: row.version,
    analysisId: row.analysisId,
    language: row.language,
    model: row.model,
    simulated: row.simulated ?? null,
    content: row.content as PracticeContent,
    createdAt: row.createdAt,
  };
}

export function latestPractice(db: Db, userId: number, jobId: number): StoredPractice | null {
  const row = db.select().from(cvDocuments).where(owner(userId, jobId)).orderBy(desc(cvDocuments.version)).limit(1).get();
  return row ? toStored(row) : null;
}

/**
 * Every question the job's practice sets have asked, by attempt key, in the newest set's wording.
 * Attempts on questions that later sets dropped are shown with these words.
 */
export function practiceQuestionsAsked(db: Db, userId: number, jobId: number): Map<string, string> {
  const rows = db.select({ content: cvDocuments.content }).from(cvDocuments).where(owner(userId, jobId)).orderBy(desc(cvDocuments.version)).all();
  const asked = new Map<string, string>();
  for (const row of rows) {
    for (const q of (row.content as PracticeContent).questions) {
      const key = practiceKey(q.question);
      if (key && !asked.has(key)) asked.set(key, q.question);
    }
  }
  return asked;
}

/** Deletes one practice set of the user's; the one before it, if any, shows again. Attempts stay. */
export function deletePractice(db: Db, userId: number, jobId: number, practiceId: number): boolean {
  const result = db.delete(cvDocuments).where(and(owner(userId, jobId), eq(cvDocuments.id, practiceId))).run();
  return result.changes > 0;
}

/** True when the posting was analysed again after this practice set was written. */
export function isPracticeStale(practice: StoredPractice, job: JobRow): boolean {
  return practice.analysisId !== job.analysisId;
}

/** Writes, checks and stores a new practice set for one job. */
export async function writePracticeForJob(ctx: AiContext, jobId: number): Promise<StoredPractice> {
  // The analysis the set is written from, taken before the model runs, so a re-analysis meanwhile shows as stale.
  const analysisId = getJob(ctx.db, ctx.userId, jobId)?.analysisId ?? null;
  const draft = await practiceQuestionsForJob(ctx, jobId);
  const { db, userId } = ctx;
  // The job can be deleted while the model writes; don't store a set for a job that's gone.
  const job = getJob(db, userId, jobId);
  if (!job) throw new UserFacingError("not_found");
  // The table needs a profile version; practice doesn't depend on it (0 when there's no profile yet).
  const profile = getCurrentProfile(db, userId);
  const current = db.select({ v: max(cvDocuments.version) }).from(cvDocuments).where(owner(userId, jobId)).get();
  const content: PracticeContent = { language: draft.language, questions: draft.questions, unpractised: draft.unpractised };
  const row = db
    .insert(cvDocuments)
    .values({
      userId,
      jobId,
      kind: PRACTICE_KIND,
      version: (current?.v ?? 0) + 1,
      profileVersion: profile?.version ?? 0,
      profileHash: "",
      analysisId,
      language: content.language,
      market: job.country,
      model: draft.model,
      promptVersion: PRACTICE_PROMPT_VERSION,
      content,
      flags: [],
      simulated: draft.simulated,
    })
    .returning()
    .get();
  db.insert(jobEvents).values({ jobId, type: "practice_written", toValue: String(content.questions.length), note: `v${row.version}` }).run();
  return toStored(row);
}
