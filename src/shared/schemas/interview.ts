import { z } from "zod";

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
