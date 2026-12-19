import type { Db } from "../db/database";
import { stableStringify } from "@/shared/stable-json";
import { latestInterviewPrep } from "./prep";

/**
 * The newest interview prep as the job chat sees it, so the candidate can rehearse there: the likely
 * questions and their outlines. The user's own notes are left out on purpose: they're promised never
 * to go to a model.
 */
export function interviewPrepForChat(db: Db, userId: number, jobId: number): { version: number; block: string } | null {
  const prep = latestInterviewPrep(db, userId, jobId);
  if (!prep) return null;
  const outlines = new Map(prep.content.outlines.map((o) => [o.questionId, o]));
  const questions = prep.content.questions.map((q, i) => {
    const o = outlines.get(q.id);
    return {
      n: i + 1,
      question: q.question,
      kind: q.kind,
      why: q.why,
      outline: o ? o.points.map((p) => ({ part: p.part, text: p.text })) : null,
      missingParts: o?.missingParts ?? [],
    };
  });
  return { version: prep.version, block: `<interview_prep version="${prep.version}">\n${stableStringify({ language: prep.content.language, questions }, 1)}\n</interview_prep>` };
}
