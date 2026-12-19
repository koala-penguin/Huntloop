import type { Db } from "../db/database";
import { jobEvents } from "../db/schema";
import { getCvDocument } from "../repo/cv-documents";
import { getJob } from "../repo/jobs";
import { htmlToPdf } from "../browser/pdf";
import { UserFacingError } from "../errors";
import { blockingFlags } from "@/shared/schemas/cv";
import { cvTranslator } from "./i18n";
import { renderCvHtml } from "./render";
import { buildCvDocx } from "./render-docx";
import { buildLetterDocx, letterLayout, renderLetterHtml } from "./render-letter";
import { getCurrentProfile } from "../repo/profile";
import type { StoredCoverLetter } from "../repo/cv-documents";

export type CvExportFormat = "docx" | "pdf";

const MIME: Record<CvExportFormat, string> = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pdf: "application/pdf",
};

export const filePart = (s: string | null | undefined) =>
  (s ?? "")
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);

/**
 * A tailored CV (or the base CV from the CV builder) as a Word or PDF file. Refused while any line still has a blocking flag — nothing
 * unverified leaves Huntloop without the user having dealt with it.
 */
export async function exportCv(db: Db, userId: number, docId: number, format: CvExportFormat): Promise<{ bytes: Buffer; mime: string; fileName: string }> {
  const doc = getCvDocument(db, userId, docId);
  if (!doc || doc.kind === "linkedin") throw new UserFacingError("not_found");
  if (blockingFlags(doc.flags).length) throw new UserFacingError("unresolved_flags");
  if (doc.kind === "cover_letter") return exportCoverLetter(db, userId, doc, format);
  const t = cvTranslator(doc.content.language);
  const bytes = format === "docx" ? await buildCvDocx(doc.content, t) : await htmlToPdf(renderCvHtml(doc.content, t), doc.content.paper);
  const job = doc.jobId ? getJob(db, userId, doc.jobId) : undefined;
  if (job) db.insert(jobEvents).values({ jobId: job.id, type: "cv_exported", toValue: format, note: `v${doc.version}` }).run();
  const name = [filePart(doc.content.header.name) || "CV", "CV", filePart(job?.companyName)].filter(Boolean).join("-");
  return { bytes, mime: MIME[format], fileName: `${name}.${format}` };
}

/** A cover letter with the sender's details, date, salutation and sign-off added in code. Same rule: nothing flagged leaves. */
async function exportCoverLetter(db: Db, userId: number, doc: StoredCoverLetter, format: CvExportFormat, now = new Date()): Promise<{ bytes: Buffer; mime: string; fileName: string }> {
  const job = doc.jobId ? getJob(db, userId, doc.jobId) : undefined;
  const profile = getCurrentProfile(db, userId);
  if (!job || !profile) throw new UserFacingError("not_found");
  const layout = letterLayout(doc.content, profile.data.basics, { companyName: job.companyName, country: job.country }, now);
  const bytes = format === "docx" ? await buildLetterDocx(layout) : await htmlToPdf(renderLetterHtml(layout), layout.paper);
  db.insert(jobEvents).values({ jobId: job.id, type: "cover_letter_exported", toValue: format, note: `v${doc.version}` }).run();
  const label = doc.content.language === "ko" ? "자기소개서" : "Cover-Letter";
  const name = [filePart(profile.data.basics.name), label, filePart(job.companyName)].filter(Boolean).join("-");
  return { bytes, mime: MIME[format], fileName: `${name}.${format}` };
}
