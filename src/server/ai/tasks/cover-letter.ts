import type Anthropic from "@anthropic-ai/sdk";
import { resolveTaskModel } from "@/shared/ai-settings";
import { stableStringify } from "@/shared/stable-json";
import { COVER_LETTER_WORDS, coverLetterOutputSchema, type CoverLetterOutput } from "@/shared/schemas/cv";
import { callStructured, settingsFor, type AiContext } from "../client";
import { jobView, tailoringProfileView, TRUTH_RULES, type TailorInput } from "./tailor-cv";

export const COVER_LETTER_PROMPT_VERSION = 1;

const LANGUAGE_NAMES: Record<string, string> = { en: "English", ko: "Korean" };

const SYSTEM = `You write the body of a candidate's cover letter for one job, for Huntloop, a job-search assistant. The candidate has decided to apply.

Code adds the date, the salutation, the sign-off and the candidate's name and contact details — do not write those. You write "paragraphs": 3–5 short paragraphs, ${COVER_LETTER_WORDS.min}–${COVER_LETTER_WORDS.max} words in total, first person, plain text (no Markdown), each paragraph as its sentences:
- Open with the role and why this candidate fits it, in a sentence or two.
- Then the two or three strongest pieces of evidence for what this job asks, achievement first.
- If the job wants something the candidate lacks, don't claim it; you may say what related experience they bring.
- Close briefly and politely.

Every sentence says what it is about in "about":
- "candidate": anything about the candidate's experience, skills, results or qualifications. These carry sourceRefs like CV lines.
- "employer": why this job or employer appeals, using only what the job says. No claims about the candidate.
- "closing": the closing courtesy. No claims about the candidate.
Each sentence lists the requirement ids it speaks to.

${TRUTH_RULES}
- These rules apply to every sentence, whatever its "about". "employer" and "closing" sentences may have no sourceRefs, but may only use numbers that appear in the job.`;

export function buildCoverLetterMessages(input: TailorInput): { system: Anthropic.Beta.Messages.BetaTextBlockParam[]; messages: Anthropic.Beta.Messages.BetaMessageParam[] } {
  return {
    system: [{ type: "text", text: SYSTEM }],
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: `<candidate_profile>\n${stableStringify(tailoringProfileView(input.profile.cvText, input.profile.data), 1)}\n</candidate_profile>`, cache_control: { type: "ephemeral" } },
          {
            type: "text",
            text: [
              `<job>\n${stableStringify(jobView(input), 1)}\n</job>`,
              `<do_not_claim>\n${stableStringify(input.doNotClaim)}\n</do_not_claim>`,
              `Letter language: ${LANGUAGE_NAMES[input.language]} (${input.language}). Quotes stay verbatim in their original language.`,
              "Write the cover letter body.",
            ].join("\n\n"),
          },
        ],
      },
    ],
  };
}

export async function writeCoverLetterBody(ctx: AiContext, input: TailorInput): Promise<{ output: CoverLetterOutput; model: string; simulated: boolean }> {
  const { model, effort } = resolveTaskModel(settingsFor(ctx), "coverLetter");
  const { system, messages } = buildCoverLetterMessages(input);
  const { data, simulated } = await callStructured(ctx, "coverLetter", { schema: coverLetterOutputSchema, system, messages }, { model, effort, enforceBudget: true });
  return { output: data, model, simulated };
}
