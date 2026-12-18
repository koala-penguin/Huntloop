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
