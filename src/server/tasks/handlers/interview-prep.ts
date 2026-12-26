import { z } from "zod";
import { blockingCount } from "@/shared/schemas/cv";
import { writeInterviewPrepForJob } from "../../interview/prep";
import { registerTaskHandler, type TaskContext } from "../runner";

export const INTERVIEW_PREP_TASK = "interview-prep";

const payload = z.object({ jobId: z.number().int() });

/** Lists likely interview questions for one job and outlines answers from the user's own record. */
export async function runInterviewPrep(ctx: TaskContext): Promise<{ prepId: number; version: number; questions: number; blocking: number }> {
  const { jobId } = payload.parse(ctx.payload);
  const prep = await writeInterviewPrepForJob({ db: ctx.db, userId: ctx.userId, signal: ctx.signal }, jobId, (stage) => ctx.progress({ stage }));
  return { prepId: prep.id, version: prep.version, questions: prep.content.questions.length, blocking: blockingCount(prep.flags) };
}

registerTaskHandler(INTERVIEW_PREP_TASK, { run: runInterviewPrep, maxAttempts: 1 });
