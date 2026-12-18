import { AlignmentType, Document, Packer, Paragraph, TextRun } from "docx";
import { createTranslator } from "next-intl";
import en from "../../../messages/en.json";
import ko from "../../../messages/ko.json";
import { marketPack } from "@/shared/markets";
import type { CoverLetterDocument, CvLanguage } from "@/shared/schemas/cv";
import type { ProfileData } from "@/shared/schemas/profile";
import { countryName } from "./i18n";

/**
 * A cover letter as a finished document: the checked body, with the parts code adds around it (the
 * sender's details, the date, the salutation and the sign-off) in the letter's language and the
 * market's conventions. The PDF and the Word file are rendered from the same layout.
 */

export interface LetterLayout {
  language: CvLanguage;
  locale: string;
  paper: "A4" | "Letter";
  name: string | null;
  contact: string | null;
  date: string;
  recipient: string | null;
  salutation: string;
  paragraphs: string[];
  closing: string;
}

function letterTranslator(language: CvLanguage) {
  return createTranslator({ locale: language, messages: language === "ko" ? ko : en, namespace: "letterDocument" });
}

const join = (parts: Array<string | null | undefined>, sep: string) => parts.filter((p) => p && p.trim()).join(sep);

export function letterLayout(doc: CoverLetterDocument, sender: ProfileData["basics"], job: { companyName: string | null; country: string | null }, now = new Date()): LetterLayout {
  const t = letterTranslator(doc.language);
  const pack = marketPack(job.country);
  const locale = doc.language === "ko" ? "ko-KR" : pack.cv.spelling;
  const company = job.companyName?.trim() || null;
  return {
    language: doc.language,
    locale,
    paper: pack.cv.paper,
    name: sender.name,
    contact: join([join([sender.city, countryName(sender.country, locale)], ", "), sender.email, sender.phone], " · ") || null,
    date: new Intl.DateTimeFormat(locale, { dateStyle: "long" }).format(now),
    recipient: company ? t("recipient", { company }) : null,
    salutation: company ? t("salutationCompany", { company }) : t("salutation"),
    paragraphs: doc.paragraphs.map((p) => p.sentences.map((s) => s.text).join(" ")).filter((p) => p.trim()),
    closing: pack.country === "US" && doc.language === "en" ? t("closingUs") : t("closing"),
  };
}

export function letterPlainText(l: LetterLayout): string {
  return [l.name, l.contact, "", l.date, l.recipient, "", l.salutation, "", l.paragraphs.join("\n\n"), "", l.closing, l.name]
    .filter((line) => line !== null)
    .join("\n");
}

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const FONTS = `Calibri, Carlito, "Segoe UI", Arial, "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", "Noto Sans CJK KR", sans-serif`;

export function renderLetterHtml(l: LetterLayout): string {
  const p = (text: string | null, cls?: string) => (text ? `<p${cls ? ` class="${cls}"` : ""}>${escapeHtml(text)}</p>` : "");
  return `<!doctype html>
<html lang="${escapeHtml(l.language)}">
<head>
<meta charset="utf-8">
<title>${escapeHtml(l.name ?? "Cover letter")}</title>
<style>
@page { size: ${l.paper}; margin: 22mm 22mm; }
html { background: #fff; color: #111; }
body { font-family: ${FONTS}; font-size: 11pt; line-height: 1.45; margin: 0; padding: 0; }
@media screen { body { padding: 24px 28px; } }
p { margin: 0 0 9pt; }
.name { font-size: 16pt; font-weight: 700; margin: 0 0 2pt; }
.contact { color: #333; margin-bottom: 18pt; }
.date { margin-bottom: 9pt; }
.recipient { margin-bottom: 18pt; }
.closing { margin-top: 18pt; margin-bottom: 2pt; }
</style>
</head>
<body>
${[p(l.name, "name"), p(l.contact, "contact"), p(l.date, "date"), p(l.recipient, "recipient"), p(l.salutation), ...l.paragraphs.map((x) => p(x)), p(l.closing, "closing"), p(l.name)].filter(Boolean).join("\n")}
</body>
</html>`;
}

/** Page sizes in twentieths of a point. */
const PAGE = { A4: { width: 11906, height: 16838 }, Letter: { width: 12240, height: 15840 } } as const;
const MARGIN = 1247; // 22 mm

export async function buildLetterDocx(l: LetterLayout): Promise<Buffer> {
  const para = (text: string | null, options: { bold?: boolean; size?: number; after?: number; before?: number } = {}) =>
    text
      ? [new Paragraph({ alignment: AlignmentType.LEFT, spacing: { after: options.after ?? 180, before: options.before ?? 0 }, children: [new TextRun({ text, bold: options.bold, size: options.size })] })]
      : [];
  const children = [
    ...para(l.name, { bold: true, size: 32, after: 40 }),
    ...para(l.contact, { after: 360 }),
    ...para(l.date),
    ...para(l.recipient, { after: 360 }),
    ...para(l.salutation),
    ...l.paragraphs.flatMap((x) => para(x)),
    ...para(l.closing, { before: 180, after: 40 }),
    ...para(l.name),
  ];
  const font = l.language === "ko" ? { ascii: "Calibri", hAnsi: "Calibri", cs: "Calibri", eastAsia: "Malgun Gothic" } : "Calibri";
  const file = new Document({
    creator: "Huntloop",
    title: l.name ?? "Cover letter",
    styles: { default: { document: { run: { font, size: 22, color: "111111" }, paragraph: { spacing: { line: 276 } } } } },
    sections: [{ properties: { page: { size: PAGE[l.paper], margin: { top: MARGIN, bottom: MARGIN, left: MARGIN, right: MARGIN } } }, children }],
  });
  return Packer.toBuffer(file);
}
