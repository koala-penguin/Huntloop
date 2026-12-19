import type { Db } from "../db/database";
import { blockingCount } from "@/shared/schemas/cv";
import { latestCvDocument } from "../repo/cv-documents";
import { latestInterviewPrep } from "../interview/prep";
import { latestPractice } from "../practice/store";
import { notesForJob, practiceKey, questionKey } from "../interview/notes";

/**
 * What the candidate has prepared for one job: the newest tailored CV, cover letter, interview prep and
 * practice set, with counts only. Notes and attempts are counted, never quoted, since they never go to a model.
 */
export interface JobMaterials {
  tailoredCv: { version: number; itemsToCheck: number } | null;
  coverLetter: { version: number; itemsToCheck: number } | null;
  interviewPrep: { version: number; questions: number; practised: number } | null;
  practice: { version: number; questions: number; tried: number } | null;
}

export function jobMaterials(db: Db, userId: number, jobId: number): JobMaterials {
  const cv = latestCvDocument(db, userId, "cv", jobId);
  const letter = latestCvDocument(db, userId, "cover_letter", jobId);
  const prep = latestInterviewPrep(db, userId, jobId);
  const practice = latestPractice(db, userId, jobId);
  const notes = prep || practice ? notesForJob(db, userId, jobId) : new Map();
  return {
    tailoredCv: cv ? { version: cv.version, itemsToCheck: blockingCount(cv.flags) } : null,
    coverLetter: letter ? { version: letter.version, itemsToCheck: blockingCount(letter.flags) } : null,
    interviewPrep: prep
      ? { version: prep.version, questions: prep.content.questions.length, practised: prep.content.questions.filter((q) => notes.get(questionKey(q.question))?.practised).length }
      : null,
    practice: practice
      ? { version: practice.version, questions: practice.content.questions.length, tried: practice.content.questions.filter((q) => notes.get(practiceKey(q.question))?.practised).length }
      : null,
  };
}
