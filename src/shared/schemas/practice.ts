import { z } from "zod";

/**
 * Practice for technical tests: questions on the skills a posting asks for, with worked answers.
 * Kept apart from the profile on purpose: a practice answer shows how the skill is used, not what the
 * candidate has done, so it never becomes a profile fact and never goes into a CV or letter.
 */
export const PRACTICE_FORMATS = ["coding", "design", "concept", "scenario"] as const;
export type PracticeFormat = (typeof PRACTICE_FORMATS)[number];

export const PRACTICE_LEVELS = ["warmup", "core", "stretch"] as const;
export type PracticeLevel = (typeof PRACTICE_LEVELS)[number];

export const MAX_PRACTICE_QUESTIONS = 10;

/** Requirement categories worth practising for a technical test. */
export const PRACTICE_CATEGORIES = ["skill", "domain", "certification"] as const;

export const practiceOutputSchema = z.object({
  questions: z.array(
    z.object({
      requirementIds: z.array(z.string()),
      format: z.enum(PRACTICE_FORMATS),
      level: z.enum(PRACTICE_LEVELS),
      question: z.string(),
      /** A model answer: the approach, then the answer, in plain steps. */
      workedAnswer: z.string(),
      /** What a reviewer would look for. */
      keyPoints: z.array(z.string()),
    }),
  ),
});
export type PracticeOutput = z.infer<typeof practiceOutputSchema>;

export interface PracticeQuestion {
  id: string;
  requirementIds: string[];
  format: PracticeFormat;
  level: PracticeLevel;
  question: string;
  workedAnswer: string;
  keyPoints: string[];
}
