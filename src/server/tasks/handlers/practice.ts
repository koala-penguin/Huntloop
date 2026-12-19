import { z } from "zod";
import { writePracticeForJob } from "../../practice/store";
import { registerTaskHandler, type TaskContext } from "../runner";

export const PRACTICE_TASK = "practice";

const payload = z.object({ jobId: z.number().int() });

/** Writes practice questions with worked answers for one job's skills. */
export async function runPractice(ctx: TaskContext): Promise<{ practiceId: number; version: number; questions: number }> {
  const { jobId } = payload.parse(ctx.payload);
  ctx.progress({ stage: "writing" });
  const practice = await writePracticeForJob({ db: ctx.db, userId: ctx.userId, signal: ctx.signal }, jobId);
  return { practiceId: practice.id, version: practice.version, questions: practice.content.questions.length };
}

registerTaskHandler(PRACTICE_TASK, { run: runPractice, maxAttempts: 1 });
