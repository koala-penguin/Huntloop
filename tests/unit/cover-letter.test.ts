import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEMO_SCREENSHOT_POSTING } from "@/server/ai/fake/generators/jobs";
import { saveProfileVersion, savePreferences } from "@/server/repo/profile";
import { createJob } from "@/server/repo/jobs";
import { processJob } from "@/server/jobs/pipeline";
import { startCoverLetter } from "@/server/jobs/proceed";
import { getTask } from "@/server/tasks/runner";
import { latestCvDocument } from "@/server/repo/cv-documents";
import { resolveCvLine } from "@/server/cv/resolve";
import { exportCv } from "@/server/cv/export";
import { coverLetterPanelData } from "@/server/cv/view";
import { recheckDocument } from "@/server/cv/tailor";
import { letterLayout, letterPlainText } from "@/server/cv/render-letter";
import { jobHistory } from "@/server/pipeline/outcomes";
import mammoth from "mammoth";
import { loadJobFit } from "@/server/jobs/fit";
import { jobTaskRefs } from "@/server/jobs/job-tasks";
import { getJob } from "@/server/repo/jobs";
import { assembleCoverLetter, coverLetterText, deleteCoverLetter, soundsLikeExperienceClaim, validateCoverLetter, writeCoverLetterForJob } from "@/server/cv/cover-letter";
import { writeInterviewPrepForJob } from "@/server/interview/prep";
import { buildProvenanceContext } from "@/server/cv/provenance";
import { blockingFlags, type CoverLetterOutput } from "@/shared/schemas/cv";
import { defaultPreferences } from "@/shared/schemas/preferences";
import { testDb } from "../helpers/db";
import { CV_TEXT } from "../helpers/scoring";
import { HIGHLIGHTS, tailoringProfile } from "../helpers/tailoring";

const original = process.env.HUNTLOOP_DATA_DIR;
beforeAll(() => {
  process.env.HUNTLOOP_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "huntloop-letter-"));
});
afterAll(() => {
  process.env.HUNTLOOP_DATA_DIR = original;
});

const SUMMARY = "Frontend engineer with seven years of React and TypeScript experience building payment products.";

async function setup() {
  const { db, userId } = testDb();
  saveProfileVersion(db, userId, { cvText: `${CV_TEXT}\n${SUMMARY}`, data: tailoringProfile() });
  savePreferences(db, userId, { ...defaultPreferences(), targetTitles: ["Senior Frontend Engineer"] });
  const ctx = { db, userId };
  const job = await processJob(ctx, createJob(db, userId, { source: "paste", rawText: DEMO_SCREENSHOT_POSTING }));
  return { db, userId, ctx, job };
}

describe("cover letter (demo mode)", () => {
  it("writes a letter from the profile with nothing that blocks", async () => {
    const { ctx, job } = await setup();
    const draft = await writeCoverLetterForJob(ctx, job.id);
    expect(draft.simulated).toBe(true);
    expect(draft.content.language).toBe("en");
    const sentences = draft.content.paragraphs.flatMap((p) => p.sentences);
    expect(sentences[0].about).toBe("employer");
    expect(sentences.at(-1)!.about).toBe("closing");
    expect(sentences.filter((s) => s.about === "candidate").map((s) => s.text)).toContain(HIGHLIGHTS.harbour[0]);
    expect(sentences.filter((s) => s.about === "candidate").every((s) => s.sourceRefs.every((r) => r.verified))).toBe(true);
    expect(blockingFlags(draft.flags)).toEqual([]);
    expect(coverLetterText(draft.content).split("\n\n").length).toBe(draft.content.paragraphs.length);
  });

  it("stores each letter as a new version and re-checks it after the user's edits", async () => {
    const { db, userId, ctx, job } = await setup();
    const first = await writeCoverLetterForJob(ctx, job.id);
    const second = await writeCoverLetterForJob(ctx, job.id);
    expect([first.version, second.version]).toEqual([1, 2]);
    expect(latestCvDocument(db, userId, "cover_letter", job.id)!.id).toBe(second.id);
    // Cover letters aren't mixed up with the job's tailored CVs.
    expect(latestCvDocument(db, userId, "cv", job.id)).toBeNull();

    const candidate = second.content.paragraphs.flatMap((p) => p.sentences).find((s) => s.about === "candidate")!;
    const edited = resolveCvLine(db, userId, second.id, candidate.id, { kind: "edit", text: "I led a team of 30 engineers." });
    expect(edited.kind).toBe("cover_letter");
    // The user's own words only get warnings.
    expect(edited.flags.filter((f) => f.lineId === candidate.id).map((f) => [f.kind, f.severity])).toEqual([["number", "warn"]]);

    const removed = resolveCvLine(db, userId, second.id, candidate.id, { kind: "remove" });
    expect(removed.kind === "cover_letter" && removed.content.paragraphs.flatMap((p) => p.sentences).some((s) => s.id === candidate.id)).toBe(false);
    expect(removed.flags.some((f) => f.lineId === candidate.id)).toBe(false);
    expect(removed.edits.map((e) => e.kind)).toEqual(["edit", "remove"]);

  });

  it("deletes only the user's own letter version, showing the one before again", async () => {
    const { db, userId, ctx, job } = await setup();
    const first = await writeCoverLetterForJob(ctx, job.id);
    const second = await writeCoverLetterForJob(ctx, job.id);
    const prep = await writeInterviewPrepForJob(ctx, job.id);

    // Wrong job, wrong kind or someone else's id: nothing happens.
    expect(deleteCoverLetter(db, userId, job.id + 1000, second.id)).toBe(false);
    expect(deleteCoverLetter(db, userId, job.id, prep.id)).toBe(false);
    expect(deleteCoverLetter(db, userId + 1, job.id, second.id)).toBe(false);

    expect(deleteCoverLetter(db, userId, job.id, second.id)).toBe(true);
    expect(latestCvDocument(db, userId, "cover_letter", job.id)!.id).toBe(first.id);
    expect(deleteCoverLetter(db, userId, job.id, second.id)).toBe(false);
    expect(deleteCoverLetter(db, userId, job.id, first.id)).toBe(true);
    const row = getJob(db, userId, job.id)!;
    expect(coverLetterPanelData(db, userId, row, loadJobFit(db, userId, row), { paragraphLabel: (n) => `P${n}` }).doc).toBeNull();
    // The next letter numbers on from what's left.
    expect((await writeCoverLetterForJob(ctx, job.id)).version).toBe(1);
  });

  it("prepares the cover letter tab: the newest letter, its flags and what blocks copying", async () => {
    const { db, userId, ctx, job } = await setup();
    const label = (n: number) => `Paragraph ${n}`;
    const empty = coverLetterPanelData(db, userId, job, loadJobFit(db, userId, job), { paragraphLabel: label });
    expect(empty).toMatchObject({ doc: null, paragraphs: [], canWrite: true, blocking: 0 });
    expect(coverLetterPanelData(db, userId, job, null, { paragraphLabel: label }).canWrite).toBe(false);

    const letter = await writeCoverLetterForJob(ctx, job.id);
    const candidate = letter.content.paragraphs.flatMap((p) => p.sentences).find((s) => s.about === "candidate")!;
    // An AI sentence with an invented number blocks copying until the user deals with it.
    letter.content.paragraphs[0].sentences.push({ ...candidate, id: "cl-extra", text: "I grew revenue by 300%." });
    recheckDocument(db, userId, letter);

    const fresh = getJob(db, userId, job.id)!;
    const view = coverLetterPanelData(db, userId, fresh, loadJobFit(db, userId, fresh), { paragraphLabel: label });
    expect(view.doc).toMatchObject({ id: letter.id, version: 1, language: "en", simulated: true });
    expect(view.stale).toBe(false);
    expect(view.blocking).toBe(1);
    expect(view.flagged.map((f) => [f.id, f.where])).toEqual([["cl-extra", "Paragraph 1"]]);
    expect(view.paragraphs[0].find((s) => s.id === "cl-extra")!.flagged).toBe("block");
    expect(view.text).toContain("I grew revenue by 300%.");
    expect(view.length).toMatchObject({ min: 200, max: 400 });
    expect(jobTaskRefs(db, userId, fresh).coverLetter).toEqual({ active: null, latest: null, latestStatus: null });
  });

  it("downloads a letter as Word once nothing blocks, with the parts code adds around the body", async () => {
    const { db, userId, ctx, job } = await setup();
    const letter = await writeCoverLetterForJob(ctx, job.id);
    const file = await exportCv(db, userId, letter.id, "docx");
    expect(file.fileName).toMatch(/^Jamie-Park-Cover-Letter-.*\.docx$/);
    const { value: text } = await mammoth.extractRawText({ buffer: file.bytes });
    expect(text).toContain("Jamie Park");
    expect(text).toContain("jamie@example.com");
    expect(text).toContain(HIGHLIGHTS.harbour[0]);
    expect(text).toContain("Kind regards,");
    expect(jobHistory(db, job.id).some((e) => e.type === "cover_letter_exported" && e.to === "docx" && e.note === "v1")).toBe(true);

    // A flagged sentence keeps the letter in Huntloop.
    letter.content.paragraphs[0].sentences.push({ ...letter.content.paragraphs[1].sentences[0], id: "cl-extra", text: "I grew revenue by 300%." });
    recheckDocument(db, userId, letter);
    await expect(exportCv(db, userId, letter.id, "pdf")).rejects.toMatchObject({ code: "unresolved_flags" });
  });

  it("queues one letter at a time per job", async () => {
    const { db, userId, job } = await setup();
    const taskId = startCoverLetter(db, userId, job.id);
    expect(getTask(db, taskId)).toMatchObject({ kind: "cover-letter", status: "queued" });
    expect(startCoverLetter(db, userId, job.id)).toBe(taskId);
    expect(jobTaskRefs(db, userId, job).coverLetter).toEqual({ active: taskId, latest: taskId, latestStatus: "queued" });
    expect(() => startCoverLetter(db, userId, job.id + 999)).toThrow();
  });
});

describe("cover letter checks", () => {
  const profileData = tailoringProfile();
  const cvText = `${CV_TEXT}\n${SUMMARY}`;
  const posting = "Senior Frontend Engineer. Join a team of 12 engineers. Must have Kubernetes. Nice to have GraphQL.";
  const pctx = {
    ...buildProvenanceContext({ cvText, data: profileData }, { analysis: null, score: null, plan: null }),
    doNotClaim: ["Kubernetes"],
    postingTerms: ["Kubernetes", "GraphQL", "Vue"],
  };
  const sentence = (text: string, about: "candidate" | "employer" | "closing", quotes: string[] = []) => ({
    text,
    about,
    requirementIds: [],
    sourceRefs: quotes.map((quote) => ({ source: "cv" as const, quote, factId: null })),
  });
  const check = (...sentences: ReturnType<typeof sentence>[]) => {
    const doc = assembleCoverLetter({ paragraphs: [{ sentences }] } satisfies CoverLetterOutput, "en");
    return validateCoverLetter(doc, pctx, posting).filter((f) => f.kind !== "letter_length");
  };

  it("holds candidate sentences to the CV's truthfulness rules", () => {
    expect(check(sentence(HIGHLIGHTS.harbour[0], "candidate", [HIGHLIGHTS.harbour[0]]))).toEqual([]);
    expect(check(sentence("I led a team of 30 engineers.", "candidate")).map((f) => [f.kind, f.severity])).toEqual([
      ["unsourced", "block"],
      ["number", "block"],
    ]);
    expect(check(sentence("I cut page load time by 60%.", "candidate", [HIGHLIGHTS.harbour[0]])).map((f) => f.params.number)).toEqual(["60%"]);
  });

  it("lets employer and closing sentences go without a source, but not invent numbers or claims", () => {
    expect(check(sentence("I would like to apply for the Senior Frontend Engineer role.", "employer"), sentence("Thank you for your time.", "closing"))).toEqual([]);
    // A number from the posting is fine; one that isn't there blocks.
    expect(check(sentence("I'd enjoy joining your team of 12 engineers.", "employer"))).toEqual([]);
    expect(check(sentence("I'd enjoy joining your team of 40 engineers.", "employer")).map((f) => [f.kind, f.severity])).toEqual([["number", "block"]]);
    // Naming a posting keyword is only worth a look; a do-not-claim term still blocks.
    expect(check(sentence("Your move to Vue sounds exciting.", "employer")).map((f) => [f.kind, f.severity])).toEqual([["term", "warn"]]);
    expect(check(sentence("I bring deep Kubernetes experience.", "employer")).map((f) => [f.kind, f.severity])).toEqual([["do_not_claim", "block"]]);
  });

  it("still asks for a look at a claim about the candidate that was labelled as framing", () => {
    // The model labels each sentence; a mislabelled claim of past work keeps its unsourced flag, as a warning.
    expect(check(sentence("As the engineer who led Stripe's checkout rewrite, I am drawn to this role.", "employer")).map((f) => [f.kind, f.severity])).toEqual([["unsourced", "warn"]]);
    expect(check(sentence("제가 결제 시스템 개편을 이끌었던 경험으로 이 역할에 지원합니다.", "closing")).map((f) => [f.kind, f.severity])).toEqual([["unsourced", "warn"]]);
    // Wanting to do something isn't a claim of having done it.
    expect(check(sentence("I'd love to lead your platform team.", "employer"), sentence("I would welcome the chance to talk.", "closing"))).toEqual([]);
    expect(soundsLikeExperienceClaim("Your team has built a great product.")).toBe(false);
  });

  it("warns when the letter is too short or too long", () => {
    const doc = assembleCoverLetter({ paragraphs: [{ sentences: [sentence("Thank you for your time.", "closing")] }] }, "en");
    expect(validateCoverLetter(doc, pctx, posting)).toEqual([
      { id: "letter_length:doc:0", lineId: null, kind: "letter_length", severity: "warn", params: { words: 5, min: 200, max: 400 } },
    ]);
  });
});

describe("cover letter layout", () => {
  const sender = { ...tailoringProfile().basics };
  const body = (language: "en" | "ko") =>
    assembleCoverLetter({ paragraphs: [{ sentences: [{ text: "First.", about: "employer", sourceRefs: [], requirementIds: [] }] }, { sentences: [{ text: "Second.", about: "closing", sourceRefs: [], requirementIds: [] }] }] }, language);
  const now = new Date(2026, 11, 19, 12);

  it("follows the market's paper size, date format and sign-off", () => {
    const au = letterLayout(body("en"), sender, { companyName: "Acme", country: "AU" }, now);
    expect(au).toMatchObject({ paper: "A4", locale: "en-AU", date: "19 December 2026", salutation: "Dear Acme hiring team,", closing: "Kind regards,", paragraphs: ["First.", "Second."] });
    expect(au.contact).toBe("Sydney, Australia · jamie@example.com · 0400 000 000");
    const us = letterLayout(body("en"), sender, { companyName: null, country: "US" }, now);
    expect(us).toMatchObject({ paper: "Letter", date: "December 19, 2026", recipient: null, salutation: "Dear Hiring Manager,", closing: "Sincerely," });
    const ko = letterLayout(body("ko"), sender, { companyName: "에이크미", country: "KR" }, now);
    expect(ko).toMatchObject({ locale: "ko-KR", date: "2026년 12월 19일", recipient: "에이크미 귀중", salutation: "에이크미 채용 담당자님께", closing: "감사합니다." });
    expect(letterPlainText(au).split("\n")).toEqual([
      "Jamie Park",
      "Sydney, Australia · jamie@example.com · 0400 000 000",
      "",
      "19 December 2026",
      "Hiring team, Acme",
      "",
      "Dear Acme hiring team,",
      "",
      "First.",
      "",
      "Second.",
      "",
      "Kind regards,",
      "Jamie Park",
    ]);
  });
});

describe("a job deleted while its cover letter is written", () => {
  it("stores nothing and says the job is gone", async () => {
    const { db, userId, ctx, job } = await setup();
    const { deleteJob } = await import("@/server/repo/jobs");
    const { getFakeGenerator, registerFakeGenerator } = await import("@/server/ai/fake/transport");
    const demo = getFakeGenerator("coverLetter")!;
    registerFakeGenerator("coverLetter", (req) => {
      deleteJob(db, userId, job.id);
      return demo(req);
    });
    try {
      await expect(writeCoverLetterForJob(ctx, job.id)).rejects.toThrow("not_found");
      expect(latestCvDocument(db, userId, "cover_letter", job.id)).toBeNull();
    } finally {
      registerFakeGenerator("coverLetter", demo);
    }
  });
});
