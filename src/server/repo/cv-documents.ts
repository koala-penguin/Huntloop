import { and, desc, eq, isNull, max } from "drizzle-orm";
import type { Db } from "../db/database";
import { cvDocuments } from "../db/schema";
import { hashJson } from "../hash";
import type { CoverLetterDocument, CvChecks, CvDocument, CvEdit, CvFlag, LinkedinDocument, TailoringPlan } from "@/shared/schemas/cv";
import type { ProfileData } from "@/shared/schemas/profile";

export type CvDocumentKind = "cv" | "linkedin" | "base" | "cover_letter";

/** Interview prep for a job is kept in the same table under this kind (see src/server/interview/prep.ts). */
export const INTERVIEW_PREP_KIND = "interview_prep";
/** Practice for technical tests (src/server/practice/store.ts), kept in the same table. */
export const PRACTICE_KIND = "practice";
const NOT_CV_KINDS: string[] = [INTERVIEW_PREP_KIND, PRACTICE_KIND];

interface StoredBase {
  id: number;
  jobId: number | null;
  version: number;
  profileVersion: number;
  profileHash: string;
  analysisId: number | null;
  language: string;
  market: string | null;
  model: string;
  flags: CvFlag[];
  edits: CvEdit[];
  /** Written by the demo simulator (true), a real model (false), or unknown (null, before this was recorded). */
  simulated: boolean | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface StoredCv extends StoredBase {
  kind: "cv";
  plan: TailoringPlan | null;
  content: CvDocument;
  checks: CvChecks | null;
}

export interface StoredLinkedin extends StoredBase {
  kind: "linkedin";
  content: LinkedinDocument;
}

/** The base CV from the CV builder: no job, no plan, checked against the profile alone. */
export interface StoredBaseCv extends StoredBase {
  kind: "base";
  plan: null;
  content: CvDocument;
  checks: CvChecks | null;
}

/** A cover letter body for one job, checked like a tailored CV. */
export interface StoredCoverLetter extends StoredBase {
  kind: "cover_letter";
  content: CoverLetterDocument;
}

export type StoredCvDocument = StoredCv | StoredLinkedin | StoredBaseCv | StoredCoverLetter;

/** Everything a tailored CV or LinkedIn draft is written from: CV text, roles and highlights, facts, contacts. */
export function cvProfileHash(cvText: string, data: ProfileData): string {
  return hashJson({ cvText, data });
}

function toStored(row: typeof cvDocuments.$inferSelect): StoredCvDocument {
  const base: StoredBase = {
    id: row.id,
    jobId: row.jobId,
    version: row.version,
    profileVersion: row.profileVersion,
    profileHash: row.profileHash,
    analysisId: row.analysisId,
    language: row.language,
    market: row.market,
    model: row.model,
    flags: (row.flags ?? []) as CvFlag[],
    edits: (row.edits ?? []) as CvEdit[],
    simulated: row.simulated ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
  if (row.kind === "linkedin") return { ...base, kind: "linkedin", content: row.content as LinkedinDocument };
  if (row.kind === "cover_letter") return { ...base, kind: "cover_letter", content: row.content as CoverLetterDocument };
  if (row.kind === "base") return { ...base, kind: "base", plan: null, content: row.content as CvDocument, checks: (row.checks ?? null) as CvChecks | null };
  return { ...base, kind: "cv", plan: (row.plan ?? null) as TailoringPlan | null, content: row.content as CvDocument, checks: (row.checks ?? null) as CvChecks | null };
}

const owner = (userId: number, kind: CvDocumentKind, jobId: number | null) =>
  and(eq(cvDocuments.userId, userId), eq(cvDocuments.kind, kind), jobId === null ? isNull(cvDocuments.jobId) : eq(cvDocuments.jobId, jobId));

export function getCvDocument(db: Db, userId: number, id: number): StoredCvDocument | null {
  const row = db
    .select()
    .from(cvDocuments)
    .where(and(eq(cvDocuments.userId, userId), eq(cvDocuments.id, id)))
    .get();
  // Interview prep and practice share the table but aren't CV documents: they can't be edited, exported or revised.
  return row && !NOT_CV_KINDS.includes(row.kind) ? toStored(row) : null;
}

export function latestCvDocument(db: Db, userId: number, kind: "cv", jobId: number): StoredCv | null;
export function latestCvDocument(db: Db, userId: number, kind: "linkedin", jobId: null): StoredLinkedin | null;
export function latestCvDocument(db: Db, userId: number, kind: "base", jobId: null): StoredBaseCv | null;
export function latestCvDocument(db: Db, userId: number, kind: "cover_letter", jobId: number): StoredCoverLetter | null;
export function latestCvDocument(db: Db, userId: number, kind: CvDocumentKind, jobId: number | null): StoredCvDocument | null {
  const row = db.select().from(cvDocuments).where(owner(userId, kind, jobId)).orderBy(desc(cvDocuments.version)).limit(1).get();
  return row ? toStored(row) : null;
}

/** Versions, newest first (id, version, date) — for the version picker. */
export function listCvVersions(db: Db, userId: number, kind: CvDocumentKind, jobId: number | null): Array<{ id: number; version: number; createdAt: Date }> {
  return db
    .select({ id: cvDocuments.id, version: cvDocuments.version, createdAt: cvDocuments.createdAt })
    .from(cvDocuments)
    .where(owner(userId, kind, jobId))
    .orderBy(desc(cvDocuments.version))
    .all();
}

export type NewCvDocument = Omit<typeof cvDocuments.$inferInsert, "id" | "userId" | "version" | "createdAt" | "updatedAt" | "simulated"> & {
  /** Required so every writer states whether the demo simulator wrote it (null = unknown). */
  simulated: boolean | null;
};

/** Demo if any input was demo; unknown if any was unknown (and none demo); otherwise real. */
export function combineSimulated(...labels: Array<boolean | null>): boolean | null {
  if (labels.some((label) => label === true)) return true;
  if (labels.some((label) => label === null)) return null;
  return false;
}

export function insertCvDocument(db: Db, userId: number, values: NewCvDocument): StoredCvDocument {
  const kind = values.kind as CvDocumentKind;
  const jobId = values.jobId ?? null;
  const current = db.select({ v: max(cvDocuments.version) }).from(cvDocuments).where(owner(userId, kind, jobId)).get();
  const row = db
    .insert(cvDocuments)
    .values({ ...values, jobId, userId, version: (current?.v ?? 0) + 1 })
    .returning()
    .get();
  return toStored(row);
}

export function updateCvDocument(
  db: Db,
  id: number,
  patch: Partial<Pick<typeof cvDocuments.$inferInsert, "content" | "flags" | "checks" | "edits" | "profileVersion" | "profileHash">>,
): StoredCvDocument {
  return toStored(db.update(cvDocuments).set({ ...patch, updatedAt: new Date() }).where(eq(cvDocuments.id, id)).returning().get());
}
