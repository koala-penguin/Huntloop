import type { Db } from "../../db/database";
import { latestInterview, setInterviewDetails } from "../../pipeline/outcomes";
import { errorCodeOf } from "../../errors";

/** The set_interview_date tool, shared by the job chat and the coach: what to tell the model back. */
export function recordInterviewDate(db: Db, userId: number, jobId: number, input: { date: string; round: string }): { ok: boolean; text: string } {
  try {
    // An empty field means the candidate didn't mention it: keep what's recorded rather than wiping it.
    const current = latestInterview(db, jobId);
    setInterviewDetails(db, userId, jobId, { date: input.date || current?.date || null, round: input.round || current?.round || null });
  } catch (error) {
    if (errorCodeOf(error) === "invalid") return { ok: false, text: "The job isn't in Interviewing. Only record an interview date once the candidate has said they have an interview (set_job_status first)." };
    if (errorCodeOf(error)) return { ok: false, text: "There is no such job." };
    throw error;
  }
  const now = latestInterview(db, jobId);
  return { ok: true, text: `Interview now recorded as: date ${now?.date ?? "not fixed yet"}, round ${now?.round ?? "not given"}.` };
}
