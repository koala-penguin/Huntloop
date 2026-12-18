import type { Db } from "../db/database";
import type { JobRow } from "../db/schema";
import { getJob } from "../repo/jobs";
import { getCurrentProfile, type ProfileVersion } from "../repo/profile";
import { getLocalUser, userLocale } from "../repo/users";
import { loadJobFit, type JobFit } from "../jobs/fit";
import { UserFacingError } from "../errors";
import type { AiContext } from "../ai/client";
import { writeInterviewQuestions } from "../ai/tasks/interview-questions";
import type { TailorInput } from "../ai/tasks/tailor-cv";
import { cvLanguageFor } from "../cv/assemble";
import type { PostingAnalysis, ScoreResult } from "@/shared/schemas/job";
import type { CvLanguage } from "@/shared/schemas/cv";
import { MAX_INTERVIEW_QUESTIONS, type InterviewQuestion, type InterviewQuestionsOutput } from "@/shared/schemas/interview";

/**
 * Likely interview questions for one job. The model proposes them; code keeps only requirement ids
 * that exist, labels a question a gap only when a requirement it probes really is one, drops repeats,
 * caps the list, and reports the must-have requirements no question covers.
 */

/** Requirements an interview probes: not work rights or location, which are settled before an interview. */
function probed(analysis: Pick<PostingAnalysis, "requirements">) {
  return analysis.requirements.filter((r) => !["work_rights", "location"].includes(r.category));
}

const normalize = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

export function checkInterviewQuestions(
  output: InterviewQuestionsOutput,
  analysis: Pick<PostingAnalysis, "requirements">,
  score: Pick<ScoreResult, "items"> | null,
): { questions: InterviewQuestion[]; uncovered: string[] } {
  const reqs = probed(analysis);
  const known = new Set(reqs.map((r) => r.id));
  const status = new Map((score?.items ?? []).map((i) => [i.requirementId, i.status]));
  const isGap = (id: string) => (status.get(id) ?? "unknown") !== "met";
  const seen = new Set<string>();
  const questions: InterviewQuestion[] = [];
  for (const q of output.questions) {
    const text = q.question.replace(/\s+/g, " ").trim();
    const key = normalize(text);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const requirementIds = [...new Set(q.requirementIds.filter((id) => known.has(id)))];
    // "Gap" is a claim about the candidate: only when code's scoring agrees.
    const kind = q.kind === "gap" && !requirementIds.some(isGap) ? (requirementIds.length ? "requirement" : "behavioural") : q.kind;
    questions.push({ id: `q${questions.length + 1}`, question: text, kind, requirementIds, why: q.why.replace(/\s+/g, " ").trim() });
    if (questions.length === MAX_INTERVIEW_QUESTIONS) break;
  }
  const covered = new Set(questions.flatMap((q) => q.requirementIds));
  const uncovered = reqs.filter((r) => r.kind !== "nice" && !covered.has(r.id)).map((r) => r.id);
  return { questions, uncovered };
}

export interface PrepContext {
  job: JobRow;
  profile: ProfileVersion;
  fit: JobFit;
}

export function prepContext(db: Db, userId: number, jobId: number): PrepContext {
  const job = getJob(db, userId, jobId);
  if (!job) throw new UserFacingError("not_found");
  const profile = getCurrentProfile(db, userId);
  if (!profile) throw new UserFacingError("no_profile");
  const fit = loadJobFit(db, userId, job);
  if (!fit) throw new UserFacingError("not_analyzed");
  return { job, profile, fit };
}

export interface InterviewQuestionsDraft {
  language: CvLanguage;
  questions: InterviewQuestion[];
  /** Must-have requirements no question probes. */
  uncovered: string[];
  model: string;
  simulated: boolean;
}

/** The model's view of the job, in the posting's language. */
export function interviewInput(ctx: AiContext, c: PrepContext, doNotClaim: string[]): TailorInput {
  return {
    profile: c.profile,
    job: { title: c.job.title, company: c.job.companyName, country: c.job.country },
    analysis: c.fit.analysis,
    assessment: c.fit.assessment,
    score: c.fit.score,
    language: cvLanguageFor(c.fit.analysis.language).language,
    notesLanguage: userLocale(getLocalUser(ctx.db)),
    doNotClaim,
  };
}

/** Likely questions for a job, in the posting's language. Not stored yet: the interview prep tab will keep them. */
export async function interviewQuestionsForJob(ctx: AiContext, jobId: number): Promise<InterviewQuestionsDraft> {
  const c = prepContext(ctx.db, ctx.userId, jobId);
  const input = interviewInput(ctx, c, []);
  const { output, model, simulated } = await writeInterviewQuestions(ctx, input);
  return { language: input.language, ...checkInterviewQuestions(output, c.fit.analysis, c.fit.score), model, simulated };
}
