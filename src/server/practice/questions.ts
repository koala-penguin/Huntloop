import type { AiContext } from "../ai/client";
import { practiceSkills, writePracticeQuestions } from "../ai/tasks/practice-questions";
import { getJob } from "../repo/jobs";
import { loadJobFit } from "../jobs/fit";
import { UserFacingError } from "../errors";
import { cvLanguageFor } from "../cv/assemble";
import type { PostingAnalysis, ScoreResult } from "@/shared/schemas/job";
import type { CvLanguage } from "@/shared/schemas/cv";
import { MAX_PRACTICE_QUESTIONS, type PracticeOutput, type PracticeQuestion } from "@/shared/schemas/practice";

/**
 * Practice questions for the skills a job asks for. Code keeps only the posting's practicable skills,
 * drops empty and repeated questions and ones without a worked answer, caps the list, and reports the
 * must-have skills no question practises.
 */
export function checkPracticeQuestions(
  output: PracticeOutput,
  analysis: Pick<PostingAnalysis, "requirements">,
  score: Pick<ScoreResult, "items"> | null,
): { questions: PracticeQuestion[]; unpractised: string[] } {
  const skills = practiceSkills({ analysis, score });
  const known = new Set(skills.map((s) => s.id));
  const seen = new Set<string>();
  const questions: PracticeQuestion[] = [];
  const tidy = (s: string) => s.replace(/[ \t]+\n/g, "\n").trim();
  for (const q of output.questions) {
    const question = tidy(q.question);
    const workedAnswer = tidy(q.workedAnswer);
    const key = question.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
    if (!key || !workedAnswer || seen.has(key)) continue;
    seen.add(key);
    questions.push({
      id: `p${questions.length + 1}`,
      requirementIds: [...new Set(q.requirementIds.filter((id) => known.has(id)))],
      format: q.format,
      level: q.level,
      question,
      workedAnswer,
      keyPoints: q.keyPoints.map((k) => k.trim()).filter(Boolean),
    });
    if (questions.length === MAX_PRACTICE_QUESTIONS) break;
  }
  const covered = new Set(questions.flatMap((q) => q.requirementIds));
  return { questions, unpractised: skills.filter((s) => s.kind !== "nice" && !covered.has(s.id)).map((s) => s.id) };
}

export interface PracticeDraft {
  language: CvLanguage;
  questions: PracticeQuestion[];
  /** Must-have skills no question practises. */
  unpractised: string[];
  model: string;
  simulated: boolean;
}

/** Practice questions for one job, in the posting's language. Not stored yet: the practice tab will keep them. */
export async function practiceQuestionsForJob(ctx: AiContext, jobId: number): Promise<PracticeDraft> {
  // Practice needs the posting, not a profile.
  const job = getJob(ctx.db, ctx.userId, jobId);
  if (!job) throw new UserFacingError("not_found");
  const fit = loadJobFit(ctx.db, ctx.userId, job);
  if (!fit) throw new UserFacingError("not_analyzed");
  const { language } = cvLanguageFor(fit.analysis.language);
  const { output, model, simulated } = await writePracticeQuestions(ctx, {
    job: { title: job.title, company: job.companyName },
    analysis: fit.analysis,
    score: fit.score,
    language,
  });
  return { language, ...checkPracticeQuestions(output, fit.analysis, fit.score), model, simulated };
}
