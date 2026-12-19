import type { Db } from "../db/database";
import { and, eq } from "drizzle-orm";
import { cvDocuments, type JobRow } from "../db/schema";
import { getJob } from "../repo/jobs";
import { getCurrentProfile, type ProfileVersion } from "../repo/profile";
import { getLocalUser, userLocale } from "../repo/users";
import { loadJobFit, type JobFit } from "../jobs/fit";
import { UserFacingError } from "../errors";
import type { AiContext } from "../ai/client";
import type { TailorInput } from "../ai/tasks/tailor-cv";
import { COVER_LETTER_PROMPT_VERSION, writeCoverLetterBody } from "../ai/tasks/cover-letter";
import { cvProfileHash, insertCvDocument, type StoredCoverLetter } from "../repo/cv-documents";
import { cvLanguageFor } from "./assemble";
import { buildProvenanceContext, checkLine, extractNumbers, type ProvenanceContext } from "./provenance";
import {
  COVER_LETTER_WORDS,
  type CoverLetterDocument,
  type CoverLetterOutput,
  type CoverLetterSentence,
  type CvFlag,
  type CvLanguage,
} from "@/shared/schemas/cv";

/**
 * Cover letters: the model writes the body, code assembles it and checks every sentence. Sentences about
 * the candidate are held to the same truthfulness rules as CV lines; sentences about the employer or the
 * closing courtesy need no source, but may not invent numbers or claim what the candidate lacks.
 */

export function assembleCoverLetter(output: CoverLetterOutput, language: CvLanguage): CoverLetterDocument {
  return {
    language,
    paragraphs: output.paragraphs
      .map((p, i) => ({
        sentences: p.sentences
          .map((s, j): CoverLetterSentence => ({
            id: `cl-p${i + 1}-s${j + 1}`,
            text: s.text.replace(/\s+/g, " ").trim(),
            sourceRefs: s.sourceRefs.map((r) => ({ ...r, verified: false })),
            requirementIds: s.requirementIds,
            origin: "ai",
            about: s.about,
          }))
          .filter((s) => s.text.length > 0),
      }))
      .filter((p) => p.sentences.length > 0),
  };
}

export function coverLetterText(doc: CoverLetterDocument): string {
  return doc.paragraphs.map((p) => p.sentences.map((s) => s.text).join(" ")).join("\n\n");
}

/** Words, or for Korean, eojeol (space-separated units) — close enough for a length hint. */
export function coverLetterWords(doc: CoverLetterDocument): number {
  return coverLetterText(doc).split(/\s+/).filter(Boolean).length;
}

export function validateCoverLetter(doc: CoverLetterDocument, pctx: ProvenanceContext, postingText: string): CvFlag[] {
  const postingNumbers = extractNumbers(postingText);
  const flags = doc.paragraphs.flatMap((p) =>
    p.sentences.flatMap((sentence) => {
      const lineFlags = checkLine(sentence, { roleId: null }, pctx);
      if (sentence.about === "candidate") return lineFlags;
      // Framing sentences: no source needed, numbers from the posting are fine, and naming the job's own
      // keywords is only worth a look — claiming something on the do-not-claim list still blocks.
      return lineFlags
        .filter((f) => f.kind !== "unsourced")
        .filter((f) => !(f.kind === "number" && extractNumbers(String(f.params.number)).every((n) => postingNumbers.some((pn) => pn.kind === n.kind && pn.value === n.value))))
        .map((f) => (f.kind === "term" ? { ...f, severity: "warn" as const } : f));
    }),
  );
  const words = coverLetterWords(doc);
  if (words < COVER_LETTER_WORDS.min || words > COVER_LETTER_WORDS.max) {
    flags.push({ id: "letter_length:doc:0", lineId: null, kind: "letter_length", severity: "warn", params: { words, min: COVER_LETTER_WORDS.min, max: COVER_LETTER_WORDS.max } });
  }
  return flags;
}

interface LetterContext {
  job: JobRow;
  profile: ProfileVersion;
  fit: JobFit;
}

function letterContext(db: Db, userId: number, jobId: number): LetterContext {
  const job = getJob(db, userId, jobId);
  if (!job) throw new UserFacingError("not_found");
  const profile = getCurrentProfile(db, userId);
  if (!profile) throw new UserFacingError("no_profile");
  const fit = loadJobFit(db, userId, job);
  if (!fit) throw new UserFacingError("not_analyzed");
  return { job, profile, fit };
}

function provenanceFor(c: LetterContext): ProvenanceContext {
  return buildProvenanceContext(c.profile, { analysis: c.fit.analysis, score: c.fit.score, plan: null });
}

function postingText(job: JobRow): string {
  return job.description ?? job.rawText ?? "";
}

/** Re-runs the checks on a stored letter after the user's edits (or a profile change). */
export function checkCoverLetter(db: Db, userId: number, jobId: number, doc: CoverLetterDocument): CvFlag[] {
  const c = letterContext(db, userId, jobId);
  return validateCoverLetter(doc, provenanceFor(c), postingText(c.job));
}

/** Deletes one cover letter version of the user's; the version before it, if any, shows again. */
export function deleteCoverLetter(db: Db, userId: number, jobId: number, letterId: number): boolean {
  const result = db
    .delete(cvDocuments)
    .where(and(eq(cvDocuments.userId, userId), eq(cvDocuments.kind, "cover_letter"), eq(cvDocuments.jobId, jobId), eq(cvDocuments.id, letterId)))
    .run();
  return result.changes > 0;
}

/** Writes, checks and stores a new cover letter version for one job. */
export async function writeCoverLetterForJob(ctx: AiContext, jobId: number): Promise<StoredCoverLetter> {
  const c = letterContext(ctx.db, ctx.userId, jobId);
  const { language } = cvLanguageFor(c.fit.analysis.language);
  const pctx = provenanceFor(c);
  const input: TailorInput = {
    profile: c.profile,
    job: { title: c.job.title, company: c.job.companyName, country: c.job.country },
    analysis: c.fit.analysis,
    assessment: c.fit.assessment,
    score: c.fit.score,
    language,
    notesLanguage: userLocale(getLocalUser(ctx.db)),
    doNotClaim: pctx.doNotClaim,
  };
  const { output, model, simulated } = await writeCoverLetterBody(ctx, input);
  const doc = assembleCoverLetter(output, language);
  return insertCvDocument(ctx.db, ctx.userId, {
    kind: "cover_letter",
    jobId,
    profileVersion: c.profile.version,
    profileHash: cvProfileHash(c.profile.cvText, c.profile.data),
    analysisId: c.job.analysisId,
    language,
    market: c.job.country,
    model,
    promptVersion: COVER_LETTER_PROMPT_VERSION,
    content: doc,
    flags: validateCoverLetter(doc, pctx, postingText(c.job)),
    simulated,
  }) as StoredCoverLetter;
}
