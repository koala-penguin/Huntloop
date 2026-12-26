import { AlignmentType, Document, Packer, Paragraph, TextRun } from "docx";
import { createTranslator } from "next-intl";
import en from "../../../messages/en.json";
import ko from "../../../messages/ko.json";
import type { Db } from "../db/database";
import { getJob } from "../repo/jobs";
import { getCurrentProfile } from "../repo/profile";
import { loadJobFit } from "../jobs/fit";
import { UserFacingError } from "../errors";
import { filePart } from "../cv/export";
import { marketPack } from "@/shared/markets";
import type { CvLanguage } from "@/shared/schemas/cv";
import { interviewPrepPanelData, type InterviewQuestionView } from "./view";

/**
 * The interview prep as a sheet to print or read offline: each likely question with why it's likely,
 * its STAR outline and the user's own notes, in the posting's language. It's for the user alone, so
 * an outline point that couldn't be traced is kept but marked, rather than blocking the download.
 */

export interface PrepSheet {
  language: CvLanguage;
  paper: "A4" | "Letter";
  title: string;
  subtitle: string;
  questions: Array<{
    heading: string;
    meta: string;
    outline: string[];
    missing: string | null;
    notes: string | null;
  }>;
}

function sheetTranslator(language: CvLanguage) {
  return createTranslator({ locale: language, messages: language === "ko" ? ko : en, namespace: "interviewPrep" });
}

export function prepSheet(
  view: { questions: InterviewQuestionView[]; language: CvLanguage },
  job: { title: string | null; companyName: string | null; country: string | null },
  now = new Date(),
): PrepSheet {
  const t = sheetTranslator(view.language);
  const locale = view.language === "ko" ? "ko-KR" : marketPack(job.country).cv.spelling;
  const role = [job.title, job.companyName].filter(Boolean).join(" · ");
  return {
    language: view.language,
    paper: marketPack(job.country).cv.paper,
    title: t("sheet.title"),
    subtitle: [role, new Intl.DateTimeFormat(locale, { dateStyle: "long" }).format(now)].filter(Boolean).join(" · "),
    questions: view.questions.map((q, i) => ({
      heading: `${i + 1}. ${q.question}`,
      meta: [t(`kind.${q.kind}`), q.requirements.join(", "), q.why].filter(Boolean).join(" · "),
      outline: q.outline
        ? [
            q.outline.role ? t("exampleFrom", { role: q.outline.role }) : t("exampleOther"),
            ...q.outline.points.map((p) => `${t(`part.${p.part}`)}: ${p.text}${p.flags.some((f) => f.severity === "block") ? ` ${t("sheet.untraced")}` : ""}`),
          ]
        : [q.kind === "motivation" ? t("ownWords") : t("noOutline")],
      missing: q.outline?.missingParts.length ? t("missingParts", { parts: q.outline.missingParts.map((p) => t(`part.${p}`)).join(", ") }) : null,
      notes: q.note ? `${t("notes.label")}${q.practised ? ` (${t("notes.practised")})` : ""}: ${q.note}` : q.practised ? t("notes.practised") : null,
    })),
  };
}

const PAGE = { A4: { width: 11906, height: 16838 }, Letter: { width: 12240, height: 15840 } } as const;
const MARGIN = 1134; // 20 mm

export async function buildPrepSheetDocx(s: PrepSheet): Promise<Buffer> {
  const para = (text: string, options: { bold?: boolean; italics?: boolean; size?: number; after?: number; before?: number; indent?: number } = {}) =>
    new Paragraph({
      alignment: AlignmentType.LEFT,
      spacing: { after: options.after ?? 80, before: options.before ?? 0 },
      indent: options.indent ? { left: options.indent } : undefined,
      children: text.split("\n").map((line, i) => new TextRun({ text: line, bold: options.bold, italics: options.italics, size: options.size, break: i > 0 ? 1 : undefined })),
    });
  const children = [
    para(s.title, { bold: true, size: 32, after: 40 }),
    para(s.subtitle, { after: 280 }),
    ...s.questions.flatMap((q) => [
      para(q.heading, { bold: true, before: 200 }),
      para(q.meta, { italics: true, size: 18 }),
      ...q.outline.map((line) => para(line, { indent: 360 })),
      ...(q.missing ? [para(q.missing, { indent: 360, italics: true, size: 18 })] : []),
      ...(q.notes ? [para(q.notes, { indent: 360 })] : []),
    ]),
  ];
  const font = s.language === "ko" ? { ascii: "Calibri", hAnsi: "Calibri", cs: "Calibri", eastAsia: "Malgun Gothic" } : "Calibri";
  const file = new Document({
    creator: "Huntloop",
    title: s.title,
    styles: { default: { document: { run: { font, size: 21, color: "111111" }, paragraph: { spacing: { line: 264 } } } } },
    sections: [{ properties: { page: { size: PAGE[s.paper], margin: { top: MARGIN, bottom: MARGIN, left: MARGIN, right: MARGIN } } }, children }],
  });
  return Packer.toBuffer(file);
}

/** The newest interview prep for a job as a Word file. */
export async function exportInterviewPrep(db: Db, userId: number, jobId: number, now = new Date()): Promise<{ bytes: Buffer; mime: string; fileName: string }> {
  const job = getJob(db, userId, jobId);
  if (!job) throw new UserFacingError("not_found");
  const view = interviewPrepPanelData(db, userId, job, loadJobFit(db, userId, job));
  if (!view.doc) throw new UserFacingError("not_found");
  const language: CvLanguage = view.doc.language === "ko" ? "ko" : "en";
  const bytes = await buildPrepSheetDocx(prepSheet({ questions: view.questions, language }, job, now));
  const label = language === "ko" ? "면접-준비" : "Interview-Prep";
  const name = [filePart(getCurrentProfile(db, userId)?.data.basics.name), label, filePart(job.companyName)].filter(Boolean).join("-");
  return { bytes, mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", fileName: `${name}.docx` };
}
