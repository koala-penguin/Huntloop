import type { Db } from "../db/database";
import { stableStringify } from "@/shared/stable-json";
import { latestInterviewPrep } from "./prep";

/**
 * The newest interview prep as the job chat sees it, so the candidate can rehearse there: the likely
 * questions and their outlines. The user's own notes are left out on purpose: they're promised never
 * to go to a model.
 */
export function interviewPrepForChat(db: Db, userId: number, jobId: number): { id: number; version: number; block: string } | null {
  const prep = latestInterviewPrep(db, userId, jobId);
  if (!prep) return null;
  const outlines = new Map(prep.content.outlines.map((o) => [o.questionId, o]));
  const blocked = new Set(prep.flags.filter((f) => f.severity === "block" && f.lineId).map((f) => f.lineId));
  const questions = prep.content.questions.map((q, i) => {
    const o = outlines.get(q.id);
    return {
      n: i + 1,
      question: q.question,
      kind: q.kind,
      why: q.why,
      // A point that couldn't be traced to the candidate's record stays out, so the rehearsal never nudges
      // them to claim it (the prep tab marks it for them to fix).
      outline: o ? o.points.filter((p) => !blocked.has(p.id)).map((p) => ({ part: p.part, text: p.text })) : null,
      missingParts: o?.missingParts ?? [],
    };
  });
  return { id: prep.id, version: prep.version, block: `<interview_prep version="${prep.version}">\n${stableStringify({ language: prep.content.language, questions }, 1)}\n</interview_prep>` };
}
