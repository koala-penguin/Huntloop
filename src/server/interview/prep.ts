import { and, desc, eq, isNotNull, max } from "drizzle-orm";
import type { Db } from "../db/database";
import { cvDocuments, jobEvents, type JobRow } from "../db/schema";
import type { AiContext } from "../ai/client";
import { ANSWER_OUTLINES_PROMPT_VERSION } from "../ai/tasks/answer-outlines";
import { INTERVIEW_QUESTIONS_PROMPT_VERSION } from "../ai/tasks/interview-questions";
import { combineSimulated, cvProfileHash, INTERVIEW_PREP_KIND } from "../repo/cv-documents";
import type { ProfileVersion } from "../repo/profile";
import type { CvFlag, CvLanguage } from "@/shared/schemas/cv";
import type { AnswerOutline, InterviewQuestion } from "@/shared/schemas/interview";
import { answerOutlinesForJob } from "./outlines";
import { interviewQuestionsForJob, prepContext } from "./questions";
import { questionKey } from "./notes";

/**
 * A job's interview prep: likely questions and an answer outline for each, kept as versions in
 * cv_documents (kind "interview_prep"). Each run writes a new version; nothing is edited in place.
 */

export interface InterviewPrepContent {
  language: CvLanguage;
  questions: InterviewQuestion[];
  /** Must-have requirements no question covers. */
  uncovered: string[];
  outlines: AnswerOutline[];
  withoutOutline: string[];
}

export interface StoredInterviewPrep {
  id: number;
  jobId: number;
  version: number;
  profileHash: string;
  analysisId: number | null;
  language: string;
  model: string;
  flags: CvFlag[];
  simulated: boolean | null;
  content: InterviewPrepContent;
  createdAt: Date;
}

const owner = (userId: number, jobId: number) => and(eq(cvDocuments.userId, userId), eq(cvDocuments.kind, INTERVIEW_PREP_KIND), eq(cvDocuments.jobId, jobId));

function toStored(row: typeof cvDocuments.$inferSelect): StoredInterviewPrep {
  return {
    id: row.id,
    jobId: row.jobId!,
    version: row.version,
    profileHash: row.profileHash,
    analysisId: row.analysisId,
    language: row.language,
    model: row.model,
    flags: (row.flags ?? []) as CvFlag[],
    simulated: row.simulated ?? null,
    content: row.content as InterviewPrepContent,
    createdAt: row.createdAt,
  };
}

export function latestInterviewPrep(db: Db, userId: number, jobId: number): StoredInterviewPrep | null {
  const row = db.select().from(cvDocuments).where(owner(userId, jobId)).orderBy(desc(cvDocuments.version)).limit(1).get();
  return row ? toStored(row) : null;
}

/**
 * Deletes one interview prep version of the user's. The version before it, if any, shows again. Notes
 * stay, since they follow the question's text rather than a version.
 */
export function deleteInterviewPrep(db: Db, userId: number, jobId: number, prepId: number): boolean {
  const result = db.delete(cvDocuments).where(and(owner(userId, jobId), eq(cvDocuments.id, prepId))).run();
  return result.changes > 0;
}

/**
 * Every question the job's interview prep versions have asked, by question key, in the newest
 * version's wording. Notes on questions that later versions dropped are shown with these words.
 */
export function questionsAskedForJob(db: Db, userId: number, jobId: number): Map<string, string> {
  const rows = db.select({ content: cvDocuments.content }).from(cvDocuments).where(owner(userId, jobId)).orderBy(desc(cvDocuments.version)).all();
  const asked = new Map<string, string>();
  for (const row of rows) {
    for (const q of (row.content as InterviewPrepContent).questions) {
      const key = questionKey(q.question);
      if (key && !asked.has(key)) asked.set(key, q.question);
    }
  }
  return asked;
}

/** The jobs that have interview prep, for showing which interviews still need it. */
export function jobIdsWithInterviewPrep(db: Db, userId: number): Set<number> {
  const rows = db
    .selectDistinct({ jobId: cvDocuments.jobId })
    .from(cvDocuments)
    .where(and(eq(cvDocuments.userId, userId), eq(cvDocuments.kind, INTERVIEW_PREP_KIND), isNotNull(cvDocuments.jobId)))
    .all();
  return new Set(rows.map((r) => r.jobId!));
}

/** True when the profile or the posting's analysis changed after this prep was written. */
export function isPrepStale(prep: StoredInterviewPrep, profile: ProfileVersion | null, job: JobRow): boolean {
  return (!!profile && prep.profileHash !== cvProfileHash(profile.cvText, profile.data)) || prep.analysisId !== job.analysisId;
}

export type PrepStage = "questions" | "outlines";

/** Lists likely questions, outlines answers, checks every point and stores a new version. */
export async function writeInterviewPrepForJob(ctx: AiContext, jobId: number, onStage?: (stage: PrepStage) => void): Promise<StoredInterviewPrep> {
  // Stamp the prep with the profile and analysis it's written from, before the model runs: if either changes
  // meanwhile, the stored prep then shows as out of date instead of matching the newer state.
  const from = prepContext(ctx.db, ctx.userId, jobId);
  onStage?.("questions");
  const questions = await interviewQuestionsForJob(ctx, jobId);
  onStage?.("outlines");
  const outlines = await answerOutlinesForJob(ctx, jobId, questions.questions);
  const { db, userId } = ctx;
  const c = prepContext(db, userId, jobId);
  const content: InterviewPrepContent = {
    language: questions.language,
    questions: questions.questions,
    uncovered: questions.uncovered,
    outlines: outlines.outlines,
    withoutOutline: outlines.withoutOutline,
  };
  const current = db.select({ v: max(cvDocuments.version) }).from(cvDocuments).where(owner(userId, jobId)).get();
  const row = db
    .insert(cvDocuments)
    .values({
      userId,
      jobId,
      kind: INTERVIEW_PREP_KIND,
      version: (current?.v ?? 0) + 1,
      profileVersion: from.profile.version,
      profileHash: cvProfileHash(from.profile.cvText, from.profile.data),
      analysisId: from.job.analysisId,
      language: content.language,
      market: c.job.country,
      model: [...new Set([questions.model, outlines.model])].join(", "),
      promptVersion: INTERVIEW_QUESTIONS_PROMPT_VERSION * 100 + ANSWER_OUTLINES_PROMPT_VERSION,
      content,
      flags: outlines.flags,
      simulated: combineSimulated(questions.simulated, outlines.simulated),
    })
    .returning()
    .get();
  db.insert(jobEvents).values({ jobId, type: "interview_prep_written", toValue: String(content.questions.length), note: `v${row.version}` }).run();
  return toStored(row);
}
