import type { AiContext } from "../ai/client";
import { writeAnswerOutlines } from "../ai/tasks/answer-outlines";
import { buildProvenanceContext, checkLine, type ProvenanceContext } from "../cv/provenance";
import type { CvFlag, CvLanguage } from "@/shared/schemas/cv";
import { STAR_PARTS, type AnswerOutline, type AnswerOutlinesOutput, type InterviewQuestion } from "@/shared/schemas/interview";
import { interviewInput, prepContext } from "./questions";

/**
 * Answer outlines for likely interview questions. Each point is checked like a tailored CV line: its
 * quotes must be in the CV or a confirmed fact, and it may not add numbers, other roles' work or terms
 * the candidate doesn't meet. A flagged point is shown with its flag; nothing is hidden.
 */

export function assembleOutlines(output: AnswerOutlinesOutput, questions: InterviewQuestion[], experienceIds: string[]): AnswerOutline[] {
  const wanted = new Map(questions.filter((q) => q.kind !== "motivation").map((q) => [q.id, q]));
  const roles = new Set(experienceIds);
  const done = new Set<string>();
  const outlines: AnswerOutline[] = [];
  for (const o of output.outlines) {
    const question = wanted.get(o.questionId);
    if (!question || done.has(o.questionId)) continue;
    done.add(o.questionId);
    const order = (p: { part: string }) => STAR_PARTS.indexOf(p.part as (typeof STAR_PARTS)[number]);
    const points = o.points
      .filter((p) => p.text.trim())
      .sort((a, b) => order(a) - order(b))
      .map((p, i) => ({
        id: `a-${o.questionId}-${i + 1}`,
        part: p.part,
        text: p.text.replace(/\s+/g, " ").trim(),
        sourceRefs: p.sourceRefs.map((r) => ({ ...r, verified: false })),
        requirementIds: p.requirementIds.filter((id) => question.requirementIds.includes(id)),
        origin: "ai" as const,
      }));
    const present = new Set(points.map((p) => p.part));
    outlines.push({ questionId: o.questionId, experienceId: o.experienceId && roles.has(o.experienceId) ? o.experienceId : null, points, missingParts: STAR_PARTS.filter((p) => !present.has(p)) });
  }
  return outlines;
}

export function validateOutlines(outlines: AnswerOutline[], pctx: ProvenanceContext): CvFlag[] {
  return outlines.flatMap((o) => o.points.flatMap((p) => checkLine(p, { roleId: o.experienceId }, pctx)));
}

export interface AnswerOutlinesDraft {
  language: CvLanguage;
  outlines: AnswerOutline[];
  /** Questions (other than motivation) the model gave no outline for. */
  withoutOutline: string[];
  flags: CvFlag[];
  model: string;
  simulated: boolean;
}

/** Outlines answers to the given questions for one job. Not stored yet: the interview prep tab will keep them. */
export async function answerOutlinesForJob(ctx: AiContext, jobId: number, questions: InterviewQuestion[]): Promise<AnswerOutlinesDraft> {
  const c = prepContext(ctx.db, ctx.userId, jobId);
  const pctx = buildProvenanceContext(c.profile, { analysis: c.fit.analysis, score: c.fit.score, plan: null });
  const input = interviewInput(ctx, c, pctx.doNotClaim);
  const { output, model, simulated } = await writeAnswerOutlines(ctx, { ...input, questions });
  const outlines = assembleOutlines(output, questions, c.profile.data.experience.map((e) => e.id));
  const covered = new Set(outlines.map((o) => o.questionId));
  return {
    language: input.language,
    outlines,
    withoutOutline: questions.filter((q) => q.kind !== "motivation" && !covered.has(q.id)).map((q) => q.id),
    flags: validateOutlines(outlines, pctx),
    model,
    simulated,
  };
}
