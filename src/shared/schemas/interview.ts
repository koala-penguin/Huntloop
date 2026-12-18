import { z } from "zod";
import { lineSchema, type CvLine } from "./cv";

/**
 * Interview preparation: likely questions for one job. Each question says why it's likely, which of the
 * posting's requirements it probes, and what kind it is: a requirement to demonstrate, a gap the
 * interviewer will probe, motivation for this employer, or a general behavioural question.
 */
export const INTERVIEW_QUESTION_KINDS = ["requirement", "gap", "motivation", "behavioural"] as const;
export type InterviewQuestionKind = (typeof INTERVIEW_QUESTION_KINDS)[number];

export const MAX_INTERVIEW_QUESTIONS = 12;

export const interviewQuestionsOutputSchema = z.object({
  questions: z.array(
    z.object({
      question: z.string(),
      kind: z.enum(INTERVIEW_QUESTION_KINDS),
      requirementIds: z.array(z.string()),
      why: z.string(),
    }),
  ),
});
export type InterviewQuestionsOutput = z.infer<typeof interviewQuestionsOutputSchema>;

export interface InterviewQuestion {
  id: string;
  question: string;
  kind: InterviewQuestionKind;
  requirementIds: string[];
  why: string;
}

/**
 * Answer outlines: for each likely question, a STAR outline (situation, task, action, result) built only
 * from the candidate's own record. Every point quotes the CV or a confirmed fact, and goes through the
 * same checks as a tailored CV line. Motivation questions get no outline: the reasons are the candidate's own.
 */
export const STAR_PARTS = ["situation", "task", "action", "result"] as const;
export type StarPart = (typeof STAR_PARTS)[number];

export const answerOutlinesOutputSchema = z.object({
  outlines: z.array(
    z.object({
      questionId: z.string(),
      /** The role the example comes from, or null for one from outside work history. */
      experienceId: z.string().nullable(),
      points: z.array(lineSchema.extend({ part: z.enum(STAR_PARTS) })),
    }),
  ),
});
export type AnswerOutlinesOutput = z.infer<typeof answerOutlinesOutputSchema>;

export interface AnswerPoint extends CvLine {
  part: StarPart;
}

export interface AnswerOutline {
  questionId: string;
  experienceId: string | null;
  points: AnswerPoint[];
  /** STAR parts with no point: the candidate fills these in from memory. */
  missingParts: StarPart[];
}
