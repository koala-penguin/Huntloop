import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEMO_SCREENSHOT_POSTING } from "@/server/ai/fake/generators/jobs";
import { saveProfileVersion, savePreferences } from "@/server/repo/profile";
import { createJob, getJob } from "@/server/repo/jobs";
import { processJob } from "@/server/jobs/pipeline";
import { loadJobFit } from "@/server/jobs/fit";
import { checkPracticeQuestions, practiceQuestionsForJob } from "@/server/practice/questions";
import { buildPracticeMessages, practiceSkills } from "@/server/ai/tasks/practice-questions";
import { MAX_PRACTICE_QUESTIONS, type PracticeOutput } from "@/shared/schemas/practice";
import { defaultPreferences } from "@/shared/schemas/preferences";
import { latestPractice, writePracticeForJob } from "@/server/practice/store";
import { practicePanelData } from "@/server/practice/view";
import { startPractice } from "@/server/jobs/proceed";
import { runPractice } from "@/server/tasks/handlers/practice";
import { getCvDocument } from "@/server/repo/cv-documents";
import { exportPractice } from "@/server/practice/sheet";
import mammoth from "mammoth";
import { notesForJob, practiceKey, questionKey, saveInterviewNote, savePracticeAttempt } from "@/server/interview/notes";
import { eq } from "drizzle-orm";
import { cvDocuments } from "@/server/db/schema";
import { testDb } from "../helpers/db";
import { CV_TEXT } from "../helpers/scoring";
import { tailoringProfile } from "../helpers/tailoring";

const original = process.env.HUNTLOOP_DATA_DIR;
beforeAll(() => {
  process.env.HUNTLOOP_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "huntloop-practice-"));
});
afterAll(() => {
  process.env.HUNTLOOP_DATA_DIR = original;
});

async function setup() {
  const { db, userId } = testDb();
  saveProfileVersion(db, userId, { cvText: CV_TEXT, data: tailoringProfile() });
  savePreferences(db, userId, { ...defaultPreferences(), targetTitles: ["Senior Frontend Engineer"] });
  const ctx = { db, userId };
  const job = await processJob(ctx, createJob(db, userId, { source: "paste", rawText: DEMO_SCREENSHOT_POSTING }));
  const fit = loadJobFit(db, userId, getJob(db, userId, job.id)!)!;
  return { db, userId, ctx, job, fit };
}

describe("practice questions", () => {
  it("writes practice with worked answers for the posting's skills in demo mode", async () => {
    const { ctx, job, fit } = await setup();
    const draft = await practiceQuestionsForJob(ctx, job.id);
    expect(draft.simulated).toBe(true);
    expect(draft.language).toBe("en");
    expect(draft.questions.length).toBeGreaterThan(0);
    expect(draft.questions.length).toBeLessThanOrEqual(MAX_PRACTICE_QUESTIONS);
    expect(draft.questions.every((q) => q.workedAnswer && q.keyPoints.length > 0)).toBe(true);
    const skills = new Set(practiceSkills(fit).map((s) => s.id));
    expect(draft.questions.flatMap((q) => q.requirementIds).every((id) => skills.has(id))).toBe(true);
    // Skills the candidate hasn't shown get a warmup.
    const notMet = practiceSkills(fit).filter((s) => s.status !== "met").map((s) => s.id);
    for (const id of notMet.filter((id) => draft.questions.some((q) => q.requirementIds.includes(id)))) {
      expect(draft.questions.some((q) => q.level === "warmup" && q.requirementIds.includes(id))).toBe(true);
    }
  });

  it("sends the posting's skills but nothing from the profile", async () => {
    const { fit } = await setup();
    const { messages } = buildPracticeMessages({ job: { title: "Senior Frontend Engineer", company: "Acme" }, analysis: fit.analysis, score: fit.score, language: "ko" });
    const text = JSON.stringify(messages);
    expect(text).toContain("Practice language: Korean (ko)");
    expect(text).not.toContain("candidate_profile");
    for (const line of CV_TEXT.split("\n").filter((l) => l.split(/\s+/).length >= 6)) expect(text).not.toContain(line.trim());
    // No work rights, location or years: nothing to practise there.
    expect(practiceSkills(fit).every((s) => ["skill", "domain", "certification"].includes(s.category))).toBe(true);
  });

  it("keeps real skills, drops empty, unanswered and repeated questions, caps the list and reports what's unpractised", async () => {
    const { fit } = await setup();
    const skills = practiceSkills(fit);
    const first = skills[0];
    const output: PracticeOutput = {
      questions: [
        { requirementIds: [first.id, "made-up"], format: "concept", level: "core", question: " What is it? ", workedAnswer: "An answer.", keyPoints: [" a ", ""] },
        { requirementIds: [], format: "concept", level: "core", question: "what is it", workedAnswer: "Repeat.", keyPoints: [] },
        { requirementIds: [], format: "coding", level: "warmup", question: "No answer?", workedAnswer: "  ", keyPoints: [] },
        { requirementIds: [], format: "coding", level: "warmup", question: "", workedAnswer: "x", keyPoints: [] },
        ...Array.from({ length: 15 }, (_, i) => ({ requirementIds: [], format: "scenario" as const, level: "stretch" as const, question: `Filler ${i}?`, workedAnswer: "y", keyPoints: [] })),
      ],
    };
    const { questions, unpractised } = checkPracticeQuestions(output, fit.analysis, fit.score);
    expect(questions).toHaveLength(MAX_PRACTICE_QUESTIONS);
    expect(questions[0]).toMatchObject({ id: "p1", question: "What is it?", requirementIds: [first.id], keyPoints: ["a"] });
    expect(questions[1].question).toBe("Filler 0?");
    expect(unpractised).toEqual(skills.filter((s) => s.kind !== "nice" && s.id !== first.id).map((s) => s.id));
  });
});

describe("practice tab", () => {
  it("stores practice sets as versions, shows them on the job's tab and needs no profile", async () => {
    const { db, userId } = testDb();
    const ctx = { db, userId };
    const job = await processJob(ctx, createJob(db, userId, { source: "paste", rawText: DEMO_SCREENSHOT_POSTING }));
    const row = () => getJob(db, userId, job.id)!;
    expect(practicePanelData(db, userId, row(), loadJobFit(db, userId, row()))).toMatchObject({ doc: null, canWrite: true });

    const first = await writePracticeForJob(ctx, job.id);
    const second = await writePracticeForJob(ctx, job.id);
    expect([first.version, second.version]).toEqual([1, 2]);
    expect(latestPractice(db, userId, job.id)!.id).toBe(second.id);
    // Not a CV document: the CV routes can't open, edit or export it.
    expect(getCvDocument(db, userId, second.id)).toBeNull();

    const view = practicePanelData(db, userId, row(), loadJobFit(db, userId, row()));
    expect(view.doc).toMatchObject({ version: 2, simulated: true, language: "en" });
    expect(view.stale).toBe(false);
    expect(view.questions.length).toBe(second.content.questions.length);
    expect(view.questions.every((q) => q.workedAnswer && q.skills.length > 0)).toBe(true);
    expect(view.unpractised).toEqual([]);
  });

  it("runs in the background once per job at a time", async () => {
    const { db, userId, job } = await setup();
    const id = startPractice(db, userId, job.id);
    expect(startPractice(db, userId, job.id)).toBe(id);
    const progress: unknown[] = [];
    const result = await runPractice({ db, userId, payload: { jobId: job.id }, progress: (p: unknown) => progress.push(p), signal: new AbortController().signal } as never);
    expect(result).toMatchObject({ version: 1 });
    expect(result.questions).toBeGreaterThan(0);
    expect(progress).toEqual([{ stage: "writing" }]);
    expect(() => startPractice(db, userId, 99999)).toThrow("not_found");
  });
});

describe("practice attempts", () => {
  it("keeps the user's own attempt per practice question, apart from interview notes", async () => {
    const { db, userId, ctx, job } = await setup();
    const practice = await writePracticeForJob(ctx, job.id);
    const q = practice.content.questions[0];
    savePracticeAttempt(db, userId, job.id, q.question, { note: "Start from the user's problem.", practised: true });
    // An interview note on a question with the same words is a different note.
    saveInterviewNote(db, userId, job.id, q.question, { note: "Interview version.", practised: false });
    expect(practiceKey(q.question)).not.toBe(questionKey(q.question));
    expect(notesForJob(db, userId, job.id).size).toBe(2);

    const row = getJob(db, userId, job.id)!;
    const view = practicePanelData(db, userId, row, loadJobFit(db, userId, row));
    expect(view.questions[0]).toMatchObject({ attempt: "Start from the user's problem.", tried: true });
    expect(view.tried).toBe(1);
    expect(view.questions.slice(1).every((x) => x.attempt === "" && !x.tried)).toBe(true);

    // Clearing it removes only the attempt.
    savePracticeAttempt(db, userId, job.id, q.question, { note: "", practised: false });
    expect([...notesForJob(db, userId, job.id).keys()]).toEqual([questionKey(q.question)]);
  });

  it("shows attempts at questions a newer set dropped, in the words the question was asked", async () => {
    const { db, userId, ctx, job } = await setup();
    const first = await writePracticeForJob(ctx, job.id);
    const [dropped, kept] = first.content.questions;
    savePracticeAttempt(db, userId, job.id, dropped.question, { note: "My first try.", practised: true });
    savePracticeAttempt(db, userId, job.id, kept.question, { note: "Still asked.", practised: false });
    // Interview notes belong to the prep tab, not here.
    saveInterviewNote(db, userId, job.id, "Why this team?", { note: "Interview note.", practised: false });
    const second = await writePracticeForJob(ctx, job.id);
    db.update(cvDocuments)
      .set({ content: { ...second.content, questions: second.content.questions.filter((q) => practiceKey(q.question) !== practiceKey(dropped.question)) } })
      .where(eq(cvDocuments.id, second.id))
      .run();
    // An attempt on a question no set kept shows under its key rather than disappearing.
    savePracticeAttempt(db, userId, job.id, "Reverse a list!", { note: "Two pointers.", practised: false });

    const row = getJob(db, userId, job.id)!;
    const view = practicePanelData(db, userId, row, loadJobFit(db, userId, row));
    expect(view.questions.find((q) => practiceKey(q.question) === practiceKey(kept.question))).toMatchObject({ attempt: "Still asked." });
    expect(view.earlierAttempts).toEqual([
      { question: dropped.question, attempt: "My first try.", tried: true },
      { question: "reverse a list", attempt: "Two pointers.", tried: false },
    ]);

    // When the question comes back, its attempt shows with it again.
    db.update(cvDocuments).set({ content: second.content }).where(eq(cvDocuments.id, second.id)).run();
    const again = practicePanelData(db, userId, row, loadJobFit(db, userId, row));
    expect(again.earlierAttempts.map((n) => n.attempt)).toEqual(["Two pointers."]);
  });
});

describe("practice sheet download", () => {
  it("puts the questions first with any saved attempt, and the worked answers after", async () => {
    const { db, userId, ctx, job } = await setup();
    await expect(exportPractice(db, userId, job.id)).rejects.toThrow("not_found");
    const practice = await writePracticeForJob(ctx, job.id);
    const [first, second] = practice.content.questions;
    savePracticeAttempt(db, userId, job.id, first.question, { note: "My own answer.", practised: true });
    const file = await exportPractice(db, userId, job.id);
    expect(file.fileName).toMatch(/Practice.*\.docx$/);
    const { value } = await mammoth.extractRawText({ buffer: file.bytes });
    const answers = value.indexOf("Worked answers");
    expect(answers).toBeGreaterThan(0);
    expect(value.indexOf(`1. ${first.question}`)).toBeLessThan(answers);
    expect(value.indexOf("Your attempt: My own answer.")).toBeLessThan(answers);
    expect(value.indexOf(first.workedAnswer)).toBeGreaterThan(answers);
    if (second) expect(value.indexOf(`2. ${second.question}`)).toBeLessThan(answers);
  });
});

describe("a job deleted while practice is written", () => {
  it("stores nothing and says the job is gone", async () => {
    const { db, userId, ctx, job } = await setup();
    const { deleteJob } = await import("@/server/repo/jobs");
    const { getFakeGenerator, registerFakeGenerator } = await import("@/server/ai/fake/transport");
    const demo = getFakeGenerator("practiceQuestions")!;
    registerFakeGenerator("practiceQuestions", (req) => {
      deleteJob(db, userId, job.id);
      return demo(req);
    });
    try {
      await expect(writePracticeForJob(ctx, job.id)).rejects.toThrow("not_found");
      expect(latestPractice(db, userId, job.id)).toBeNull();
    } finally {
      registerFakeGenerator("practiceQuestions", demo);
    }
  });
});
