import { AlignmentType, Document, Packer, PageBreak, Paragraph, TextRun } from "docx";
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
import { practicePanelData, type PracticeView } from "./view";

/**
 * The practice set as a sheet to work through on paper: the questions first, each with room for the
 * user's own attempt (or the attempt they saved), and the worked answers on a page of their own at the
 * end, so they can try first.
 */

export interface PracticeSheet {
  language: CvLanguage;
  paper: "A4" | "Letter";
  title: string;
  subtitle: string;
  questions: Array<{ heading: string; meta: string; attempt: string | null }>;
  answersTitle: string;
  answers: Array<{ heading: string; answer: string; keyPoints: string[] }>;
  keyPointsLabel: string;
  attemptLabel: string;
}

export function practiceSheet(
  view: { questions: PracticeView["questions"]; language: CvLanguage },
  job: { title: string | null; companyName: string | null; country: string | null },
  now = new Date(),
): PracticeSheet {
  const t = createTranslator({ locale: view.language, messages: view.language === "ko" ? ko : en, namespace: "practice" });
  const pack = marketPack(job.country);
  const locale = view.language === "ko" ? "ko-KR" : pack.cv.spelling;
  return {
    language: view.language,
    paper: pack.cv.paper,
    title: t("title"),
    subtitle: [[job.title, job.companyName].filter(Boolean).join(" · "), new Intl.DateTimeFormat(locale, { dateStyle: "long" }).format(now)].filter(Boolean).join(" · "),
    questions: view.questions.map((q, i) => ({
      heading: `${i + 1}. ${q.question}`,
      meta: [t(`level.${q.level}`), t(`format.${q.format}`), q.skills.join(", ")].filter(Boolean).join(" · "),
      attempt: q.attempt || null,
    })),
    answersTitle: t("sheet.answersTitle"),
    answers: view.questions.map((q, i) => ({ heading: `${i + 1}.`, answer: q.workedAnswer, keyPoints: q.keyPoints })),
    keyPointsLabel: t("keyPoints"),
    attemptLabel: t("attempt.label"),
  };
}

const PAGE = { A4: { width: 11906, height: 16838 }, Letter: { width: 12240, height: 15840 } } as const;
const MARGIN = 1134; // 20 mm

export async function buildPracticeSheetDocx(s: PracticeSheet): Promise<Buffer> {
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
      // Room to write by hand, or the attempt the user saved.
      q.attempt ? para(`${s.attemptLabel}: ${q.attempt}`, { indent: 360 }) : para("\n\n\n", { indent: 360 }),
    ]),
    new Paragraph({ children: [new PageBreak()] }),
    para(s.answersTitle, { bold: true, size: 28, after: 200 }),
    ...s.answers.flatMap((a) => [
      para(a.heading, { bold: true, before: 160 }),
      para(a.answer, { indent: 360 }),
      ...(a.keyPoints.length ? [para(`${s.keyPointsLabel}: ${a.keyPoints.join("; ")}`, { indent: 360, italics: true, size: 18 })] : []),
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

/** The newest practice set for a job as a Word file. */
export async function exportPractice(db: Db, userId: number, jobId: number, now = new Date()): Promise<{ bytes: Buffer; mime: string; fileName: string }> {
  const job = getJob(db, userId, jobId);
  if (!job) throw new UserFacingError("not_found");
  const view = practicePanelData(db, userId, job, loadJobFit(db, userId, job));
  if (!view.doc) throw new UserFacingError("not_found");
  const language: CvLanguage = view.doc.language === "ko" ? "ko" : "en";
  const bytes = await buildPracticeSheetDocx(practiceSheet({ questions: view.questions, language }, job, now));
  const label = language === "ko" ? "기술-테스트-연습" : "Practice";
  const name = [filePart(getCurrentProfile(db, userId)?.data.basics.name), label, filePart(job.companyName)].filter(Boolean).join("-");
  return { bytes, mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", fileName: `${name}.docx` };
}
