import type { Db } from "../../db/database";
import { setInterviewDetails } from "../../pipeline/outcomes";
import { errorCodeOf } from "../../errors";

/** The set_interview_date tool, shared by the job chat and the coach: what to tell the model back. */
export function recordInterviewDate(db: Db, userId: number, jobId: number, input: { date: string; round: string }): { ok: boolean; text: string } {
  try {
    setInterviewDetails(db, userId, jobId, { date: input.date || null, round: input.round || null });
  } catch (error) {
    if (errorCodeOf(error) === "invalid") return { ok: false, text: "The job isn't in Interviewing. Only record an interview date once the candidate has said they have an interview (set_job_status first)." };
    if (errorCodeOf(error)) return { ok: false, text: "There is no such job." };
    throw error;
  }
  return { ok: true, text: input.date ? `Interview recorded for ${input.date}${input.round ? ` (${input.round})` : ""}.` : "Interview round recorded; the date stays open." };
}
