import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEMO_SCREENSHOT_POSTING } from "@/server/ai/fake/generators/jobs";
import { saveProfileVersion, savePreferences } from "@/server/repo/profile";
import { createJob, deleteJob, getJob, setJobStatus } from "@/server/repo/jobs";
import { processJob } from "@/server/jobs/pipeline";
import { loadJobFit } from "@/server/jobs/fit";
import { checkInterviewQuestions, interviewQuestionsForJob } from "@/server/interview/questions";
import { buildInterviewQuestionsMessages } from "@/server/ai/tasks/interview-questions";
import { answerOutlinesForJob, assembleOutlines, validateOutlines } from "@/server/interview/outlines";
import { buildProvenanceContext } from "@/server/cv/provenance";
import { getCurrentProfile } from "@/server/repo/profile";
import { blockingFlags } from "@/shared/schemas/cv";
import { deleteInterviewPrep, latestInterviewPrep, writeInterviewPrepForJob } from "@/server/interview/prep";
import { deletePractice, latestPractice, writePracticeForJob } from "@/server/practice/store";
import { exportInterviewPrep, prepSheet } from "@/server/interview/sheet";
import mammoth from "mammoth";
import { interviewPrepPanelData } from "@/server/interview/view";
import { startInterviewPrep } from "@/server/jobs/proceed";
import { runInterviewPrep } from "@/server/tasks/handlers/interview-prep";
import { getCvDocument } from "@/server/repo/cv-documents";
import { getTask } from "@/server/tasks/runner";
import { jobHistory, latestInterview, localDay, pipelineBoard, setInterviewDetails } from "@/server/pipeline/outcomes";
import { notesForJob, questionKey, saveInterviewNote, savePracticeAttempt } from "@/server/interview/notes";
import { interviewPrepForChat } from "@/server/interview/chat";
import { MAX_INTERVIEW_QUESTIONS, type InterviewQuestion, type InterviewQuestionsOutput } from "@/shared/schemas/interview";
import { defaultPreferences } from "@/shared/schemas/preferences";
import { eq } from "drizzle-orm";
import { cvDocuments } from "@/server/db/schema";
import { testDb } from "../helpers/db";
import { CV_TEXT } from "../helpers/scoring";
import { HIGHLIGHTS, tailoringProfile } from "../helpers/tailoring";

const original = process.env.HUNTLOOP_DATA_DIR;
beforeAll(() => {
  process.env.HUNTLOOP_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "huntloop-interview-"));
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

describe("interview questions", () => {
  it("lists likely questions for a job in demo mode, covering every must-have requirement", async () => {
    const { ctx, job, fit } = await setup();
    const draft = await interviewQuestionsForJob(ctx, job.id);
    expect(draft.simulated).toBe(true);
    expect(draft.language).toBe("en");
    expect(draft.questions.length).toBeGreaterThan(2);
    expect(draft.questions.length).toBeLessThanOrEqual(MAX_INTERVIEW_QUESTIONS);
    expect(draft.questions.map((q) => q.id)).toEqual(draft.questions.map((_, i) => `q${i + 1}`));
    expect(draft.questions.some((q) => q.kind === "motivation")).toBe(true);
    const known = new Set(fit.analysis.requirements.map((r) => r.id));
    expect(draft.questions.flatMap((q) => q.requirementIds).every((id) => known.has(id))).toBe(true);
    expect(draft.uncovered).toEqual([]);
    // Gap questions only for requirements the score doesn't count as met.
    const met = new Set((fit.score?.items ?? []).filter((i) => i.status === "met").map((i) => i.requirementId));
    for (const q of draft.questions.filter((q) => q.kind === "gap")) expect(q.requirementIds.some((id) => !met.has(id))).toBe(true);
  });

  it("keeps only real requirement ids and gaps, drops repeats, caps the list and reports what's uncovered", async () => {
    const { fit } = await setup();
    const reqs = fit.analysis.requirements.filter((r) => !["work_rights", "location"].includes(r.category));
    const met = (fit.score?.items ?? []).find((i) => i.status === "met")!;
    expect(met).toBeDefined();
    const output: InterviewQuestionsOutput = {
      questions: [
        { question: "  Why   us? ", kind: "motivation", requirementIds: [], why: "Always asked." },
        { question: "why us?", kind: "motivation", requirementIds: [], why: "Repeat." },
        { question: "Walk me through that skill.", kind: "gap", requirementIds: [met.requirementId, "made-up"], why: "Claims a gap." },
        { question: "", kind: "behavioural", requirementIds: [], why: "Empty." },
        ...Array.from({ length: 20 }, (_, i) => ({ question: `Filler ${i}?`, kind: "behavioural" as const, requirementIds: [], why: "" })),
      ],
    };
    const { questions, uncovered } = checkInterviewQuestions(output, fit.analysis, fit.score);
    expect(questions).toHaveLength(MAX_INTERVIEW_QUESTIONS);
    expect(questions[0]).toMatchObject({ id: "q1", question: "Why us?", kind: "motivation" });
    expect(questions[1]).toMatchObject({ kind: "requirement", requirementIds: [met.requirementId] });
    expect(uncovered).toEqual(reqs.filter((r) => r.kind !== "nice" && r.id !== met.requirementId).map((r) => r.id));
  });

  it("asks for questions in the posting's language and keeps profile data out of the instructions", async () => {
    const { fit } = await setup();
    const { system, messages } = buildInterviewQuestionsMessages({
      profile: { cvText: CV_TEXT, data: tailoringProfile() },
      job: { title: "Senior Frontend Engineer", company: "Acme", country: "AU" },
      analysis: fit.analysis,
      assessment: fit.assessment,
      score: fit.score,
      language: "ko",
      notesLanguage: "en",
      doNotClaim: [],
    });
    expect(system[0].text).toContain("protected characteristics");
    const text = JSON.stringify(messages);
    expect(text).toContain("Questions language: Korean (ko)");
    expect(text).toContain("<candidate_profile>");
  });

  it("refuses a job that hasn't been analysed or a missing profile", async () => {
    const { db, userId } = testDb();
    const ctx = { db, userId };
    const job = createJob(db, userId, { source: "paste", rawText: DEMO_SCREENSHOT_POSTING });
    await expect(interviewQuestionsForJob(ctx, job.id)).rejects.toThrow("no_profile");
    saveProfileVersion(db, userId, { cvText: CV_TEXT, data: tailoringProfile() });
    await expect(interviewQuestionsForJob(ctx, job.id)).rejects.toThrow("not_analyzed");
    await expect(interviewQuestionsForJob(ctx, 99999)).rejects.toThrow("not_found");
  });
});

describe("answer outlines", () => {
  it("outlines answers from the candidate's own CV lines in demo mode, with nothing that blocks", async () => {
    const { ctx, job } = await setup();
    const { questions } = await interviewQuestionsForJob(ctx, job.id);
    const draft = await answerOutlinesForJob(ctx, job.id, questions);
    expect(draft.simulated).toBe(true);
    const nonMotivation = questions.filter((q) => q.kind !== "motivation");
    expect(draft.outlines.map((o) => o.questionId)).toEqual(nonMotivation.map((q) => q.id));
    expect(draft.withoutOutline).toEqual([]);
    for (const o of draft.outlines) {
      expect(o.points[0].part).toBe("situation");
      expect(o.points.every((p) => p.sourceRefs.length > 0 && p.sourceRefs.every((r) => r.verified))).toBe(true);
    }
    const allText = draft.outlines.flatMap((o) => o.points.map((p) => p.text));
    expect(allText.some((t) => Object.values(HIGHLIGHTS).flat().includes(t))).toBe(true);
    expect(blockingFlags(draft.flags)).toEqual([]);
  });

  it("flags made-up points, keeps STAR order, drops unknown questions and reports missing parts", async () => {
    const { db, userId, fit } = await setup();
    const profile = getCurrentProfile(db, userId)!;
    const roleIds = profile.data.experience.map((e) => e.id);
    const lead = profile.data.experience[0];
    const questions: InterviewQuestion[] = [
      { id: "q1", question: "Tell me about a project.", kind: "behavioural", requirementIds: [], why: "" },
      { id: "q2", question: "Why us?", kind: "motivation", requirementIds: [], why: "" },
    ];
    const outlines = assembleOutlines(
      {
        outlines: [
          {
            questionId: "q1",
            experienceId: lead.id,
            points: [
              { part: "result", text: "Cut costs by 40% for 12 clients.", sourceRefs: [{ source: "cv", quote: "made-up words that are nowhere", factId: null }], requirementIds: ["nope"] },
              { part: "action", text: lead.highlights[0], sourceRefs: [{ source: "cv", quote: lead.highlights[0], factId: null }], requirementIds: [] },
            ],
          },
          { questionId: "q1", experienceId: null, points: [] },
          { questionId: "q2", experienceId: null, points: [{ part: "action", text: "x", sourceRefs: [], requirementIds: [] }] },
          { questionId: "q9", experienceId: "ghost", points: [] },
        ],
      },
      questions,
      roleIds,
    );
    expect(outlines).toHaveLength(1);
    expect(outlines[0].points.map((p) => p.part)).toEqual(["action", "result"]);
    expect(outlines[0].points[1].requirementIds).toEqual([]);
    expect(outlines[0].missingParts).toEqual(["situation", "task"]);
    const pctx = buildProvenanceContext(profile, { analysis: fit.analysis, score: fit.score, plan: null });
    const flags = validateOutlines(outlines, pctx);
    const kinds = new Set(blockingFlags(flags).filter((f) => f.lineId === outlines[0].points[1].id).map((f) => f.kind));
    expect(kinds).toEqual(new Set(["unverified_source", "unsourced", "number"]));
    expect(flags.some((f) => f.lineId === outlines[0].points[0].id)).toBe(false);
  });
});

describe("interview prep tab", () => {
  it("stores questions and outlines as versions and shows them on the job's tab", async () => {
    const { db, userId, ctx, job } = await setup();
    const empty = interviewPrepPanelData(db, userId, getJob(db, userId, job.id)!, loadJobFit(db, userId, getJob(db, userId, job.id)!));
    expect(empty).toMatchObject({ doc: null, questions: [], canWrite: true });

    const stages: string[] = [];
    const first = await writeInterviewPrepForJob(ctx, job.id, (s) => stages.push(s));
    expect(stages).toEqual(["questions", "outlines"]);
    expect(first.version).toBe(1);
    const second = await writeInterviewPrepForJob(ctx, job.id);
    expect(second.version).toBe(2);
    expect(latestInterviewPrep(db, userId, job.id)!.id).toBe(second.id);
    // Not a CV document: it can't be opened, edited or exported through the CV routes.
    expect(getCvDocument(db, userId, second.id)).toBeNull();

    const row = getJob(db, userId, job.id)!;
    const view = interviewPrepPanelData(db, userId, row, loadJobFit(db, userId, row));
    expect(view.doc).toMatchObject({ version: 2, simulated: true, language: "en" });
    expect(view.stale).toBe(false);
    expect(view.blocking).toBe(0);
    expect(view.questions.length).toBe(second.content.questions.length);
    const motivation = view.questions.find((q) => q.kind === "motivation")!;
    expect(motivation.outline).toBeNull();
    const withOutline = view.questions.filter((q) => q.outline);
    expect(withOutline.length).toBeGreaterThan(0);
    expect(withOutline.every((q) => q.outline!.role && q.outline!.points.every((p) => p.sources.every((s) => s.verified)))).toBe(true);
    expect(view.questions.filter((q) => q.kind !== "motivation").every((q) => q.requirements.length > 0 || q.kind === "behavioural")).toBe(true);

    // A new profile version makes the prep stale.
    saveProfileVersion(db, userId, { cvText: `${CV_TEXT}\nNew line about something else entirely.`, data: tailoringProfile() });
    expect(interviewPrepPanelData(db, userId, row, loadJobFit(db, userId, row)).stale).toBe(true);
  });

  it("runs in the background once per job at a time", async () => {
    const { db, userId, job } = await setup();
    const id = startInterviewPrep(db, userId, job.id);
    expect(startInterviewPrep(db, userId, job.id)).toBe(id);
    expect(getTask(db, id)!.status).toBe("queued");
    const progress: unknown[] = [];
    const result = await runInterviewPrep({ db, userId, payload: { jobId: job.id }, progress: (p: unknown) => progress.push(p), signal: new AbortController().signal } as never);
    expect(result).toMatchObject({ version: 1, blocking: 0 });
    expect(result.questions).toBeGreaterThan(2);
    expect(progress).toEqual([{ stage: "questions" }, { stage: "outlines" }]);
    expect(() => startInterviewPrep(db, userId, 99999)).toThrow("not_found");
  });
});

describe("offering interview prep", () => {
  it("flags interviewing jobs without prep on the pipeline until prep is written", async () => {
    const { db, userId, ctx, job } = await setup();
    const unanalysed = createJob(db, userId, { source: "paste", title: "No posting yet", companyName: "Acme" });
    setJobStatus(db, userId, job.id, "applied");
    expect(pipelineBoard(db, userId).columns.applied[0].prepare).toBe(false);
    setJobStatus(db, userId, job.id, "interviewing");
    setJobStatus(db, userId, unanalysed.id, "interviewing");
    const prepare = () => Object.fromEntries(pipelineBoard(db, userId).columns.interviewing.map((c) => [c.id, c.prepare]));
    expect(prepare()).toEqual({ [job.id]: true, [unanalysed.id]: false });
    const prep = await writeInterviewPrepForJob(ctx, job.id);
    expect(prepare()).toEqual({ [job.id]: false, [unanalysed.id]: false });
    // Once prepared, the card shows how much is practised.
    saveInterviewNote(db, userId, job.id, prep.content.questions[0].question, { note: "", practised: true });
    const cards = pipelineBoard(db, userId).columns.interviewing;
    expect(cards.find((c) => c.id === job.id)!.practised).toEqual({ practised: 1, questions: prep.content.questions.length });
    expect(cards.find((c) => c.id === unanalysed.id)!.practised).toBeNull();
  });
});

describe("practice notes", () => {
  it("keeps the user's notes per question across new versions and counts what's practised", async () => {
    const { db, userId, ctx, job } = await setup();
    const first = await writeInterviewPrepForJob(ctx, job.id);
    const q = first.content.questions[0];
    expect(saveInterviewNote(db, userId, job.id, `  ${q.question.toUpperCase()}  `, { note: "  Mention the migration.\r\nKeep it short. ", practised: true })).toEqual({
      note: "Mention the migration.\nKeep it short.",
      practised: true,
    });
    const row = () => getJob(db, userId, job.id)!;
    const view = () => interviewPrepPanelData(db, userId, row(), loadJobFit(db, userId, row()));
    expect(view().questions[0]).toMatchObject({ note: "Mention the migration.\nKeep it short.", practised: true });
    expect(view().practised).toBe(1);
    expect(view().questions.slice(1).every((x) => x.note === "" && !x.practised)).toBe(true);

    // Preparing again asks the same question, so the note stays with it.
    await writeInterviewPrepForJob(ctx, job.id);
    expect(view().doc!.version).toBe(2);
    expect(view().questions.find((x) => questionKey(x.question) === questionKey(q.question))).toMatchObject({ practised: true });

    // Clearing both removes the note; long notes are cut.
    saveInterviewNote(db, userId, job.id, q.question, { note: "", practised: false });
    expect(notesForJob(db, userId, job.id).size).toBe(0);
    expect(saveInterviewNote(db, userId, job.id, q.question, { note: "x".repeat(5000), practised: false }).note).toHaveLength(4000);
    expect(() => saveInterviewNote(db, userId, 99999, q.question, { note: "a", practised: false })).toThrow("not_found");
    expect(() => saveInterviewNote(db, userId, job.id, "?!", { note: "a", practised: false })).toThrow("invalid");

    // Notes go with the job.
    deleteJob(db, userId, job.id);
    expect(notesForJob(db, userId, job.id).size).toBe(0);
  });

  it("shows notes on questions a newer version dropped, in the words the question was asked", async () => {
    const { db, userId, ctx, job } = await setup();
    const first = await writeInterviewPrepForJob(ctx, job.id);
    const [dropped, kept] = first.content.questions;
    saveInterviewNote(db, userId, job.id, dropped.question, { note: "Talk about the outage.", practised: true });
    saveInterviewNote(db, userId, job.id, kept.question, { note: "Still asked.", practised: false });
    // A note with no words left (only "practised") and practice attempts stay out of the list.
    saveInterviewNote(db, userId, job.id, first.content.questions[2].question, { note: "", practised: true });
    savePracticeAttempt(db, userId, job.id, "Estimate the page weight.", { note: "My attempt.", practised: true });
    const second = await writeInterviewPrepForJob(ctx, job.id);
    db.update(cvDocuments)
      .set({ content: { ...second.content, questions: second.content.questions.filter((q) => questionKey(q.question) !== questionKey(dropped.question) && q.id !== first.content.questions[2].id) } })
      .where(eq(cvDocuments.id, second.id))
      .run();
    // A note on a question no version kept shows under its key rather than disappearing.
    saveInterviewNote(db, userId, job.id, "Why remote?", { note: "Family.", practised: false });

    const row = getJob(db, userId, job.id)!;
    const view = interviewPrepPanelData(db, userId, row, loadJobFit(db, userId, row));
    expect(view.questions.find((q) => questionKey(q.question) === questionKey(kept.question))).toMatchObject({ note: "Still asked." });
    expect(view.earlierNotes).toEqual([
      { question: dropped.question, note: "Talk about the outage.", practised: true },
      { question: "why remote", note: "Family.", practised: false },
    ]);

    // When the question comes back, its note shows with it again and leaves the list.
    db.update(cvDocuments).set({ content: second.content }).where(eq(cvDocuments.id, second.id)).run();
    const again = interviewPrepPanelData(db, userId, row, loadJobFit(db, userId, row));
    expect(again.earlierNotes.map((n) => n.note)).toEqual(["Family."]);
  });
});

describe("a Korean posting", () => {
  it("gets Korean questions, outlines and practice in demo mode", async () => {
    const { db, userId, ctx } = await setup();
    // The same posting as the Korean browser test.
    const koPosting = `시니어 프론트엔드 개발자\n한빛물류 · 서울 · 정규직\n\n주요 업무\n• 화주와 기사님이 쓰는 배송 관리 웹 애플리케이션을 설계하고 개발합니다.\n• 디자이너, 백엔드 개발자와 함께 새 기능을 기획부터 배포까지 맡습니다.\n• 프론트엔드 코드 리뷰와 테스트 문화를 함께 만들어 갑니다.\n\n자격 요건\n• React와 TypeScript 경험 5년 이상\n• GraphQL 경험 우대\n\n한빛물류는 물류 플랫폼을 만드는 회사입니다. 서울 본사에서 근무합니다.`;
    const ko = await processJob(ctx, createJob(db, userId, { source: "paste", rawText: koPosting }));
    const prep = await writeInterviewPrepForJob(ctx, ko.id);
    expect(prep.content.language).toBe("ko");
    expect(prep.content.questions.every((q) => /[가-힣]/.test(q.question) && /[가-힣]/.test(q.why))).toBe(true);
    expect(prep.content.questions.some((q) => q.kind === "motivation" && q.question === "한빛물류에 지원하신 이유는 무엇인가요?")).toBe(true);
    expect(prep.content.outlines.length).toBeGreaterThan(0);
    const practice = await writePracticeForJob(ctx, ko.id);
    expect(practice.content.language).toBe("ko");
    expect(practice.content.questions.length).toBeGreaterThan(0);
    expect(practice.content.questions.every((q) => /[가-힣]/.test(q.question) && /[가-힣]/.test(q.workedAnswer))).toBe(true);
  });
});

describe("job history", () => {
  it("records each interview prep and practice set written for a job", async () => {
    const { ctx, db, job } = await setup();
    const prep = await writeInterviewPrepForJob(ctx, job.id);
    const practice = await writePracticeForJob(ctx, job.id);
    const events = jobHistory(db, job.id).filter((e) => e.type === "interview_prep_written" || e.type === "practice_written");
    expect(events.map((e) => [e.type, e.to, e.note])).toEqual([
      ["interview_prep_written", String(prep.content.questions.length), "v1"],
      ["practice_written", String(practice.content.questions.length), "v1"],
    ]);
  });
});

describe("prep sheet download", () => {
  it("downloads the newest prep as Word with outlines and the user's notes", async () => {
    const { db, userId, ctx, job } = await setup();
    await expect(exportInterviewPrep(db, userId, job.id)).rejects.toThrow("not_found");
    const prep = await writeInterviewPrepForJob(ctx, job.id);
    const q = prep.content.questions[0];
    saveInterviewNote(db, userId, job.id, q.question, { note: "Lead with the checkout rebuild.", practised: true });
    const file = await exportInterviewPrep(db, userId, job.id, new Date(2026, 11, 19, 12));
    expect(file.fileName).toMatch(/Interview-Prep.*\.docx$/);
    const { value } = await mammoth.extractRawText({ buffer: file.bytes });
    expect(value).toContain("Interview prep");
    expect(value).toContain(`1. ${q.question}`);
    expect(value).toContain("Your notes (Practised): Lead with the checkout rebuild.");
    expect(value).toContain("Situation: ");
    expect(value).toContain("19 December 2026");
    await expect(exportInterviewPrep(db, userId, 99999)).rejects.toThrow("not_found");
  });

  it("marks untraced points and writes Korean labels for a Korean posting", () => {
    const sheet = prepSheet(
      {
        language: "ko",
        questions: [
          {
            id: "q1",
            question: "프로젝트 경험을 말씀해 주세요.",
            kind: "behavioural",
            why: "흔한 질문입니다.",
            requirements: [],
            outline: { role: null, points: [{ id: "a", part: "result", text: "40% 개선", sources: [], flags: [{ id: "f", kind: "unsourced", severity: "block", params: {} }] }], missingParts: ["situation"] },
            note: "",
            practised: false,
          },
        ],
      },
      { title: "프론트엔드 개발자", companyName: "한빛물류", country: "KR" },
      new Date(2026, 11, 19, 12),
    );
    expect(sheet.title).toBe("면접 준비");
    expect(sheet.subtitle).toContain("2026년 12월 19일");
    expect(sheet.questions[0].outline).toContain("결과: 40% 개선 (CV에서 근거를 찾지 못함: 확인 필요)");
    expect(sheet.questions[0].missing).toContain("상황");
    expect(sheet.questions[0].notes).toBeNull();
  });
});

describe("deleting versions", () => {
  it("deletes only the user's own prep or practice version, keeping notes and the version before", async () => {
    const { db, userId, ctx, job } = await setup();
    const first = await writeInterviewPrepForJob(ctx, job.id);
    const second = await writeInterviewPrepForJob(ctx, job.id);
    saveInterviewNote(db, userId, job.id, first.content.questions[0].question, { note: "Keep me.", practised: true });
    const practice = await writePracticeForJob(ctx, job.id);

    // Wrong job, wrong kind or someone else's id: nothing happens.
    expect(deleteInterviewPrep(db, userId, job.id + 1000, second.id)).toBe(false);
    expect(deleteInterviewPrep(db, userId, job.id, practice.id)).toBe(false);
    expect(deletePractice(db, userId, job.id, second.id)).toBe(false);
    expect(deleteInterviewPrep(db, userId + 1, job.id, second.id)).toBe(false);

    expect(deleteInterviewPrep(db, userId, job.id, second.id)).toBe(true);
    expect(latestInterviewPrep(db, userId, job.id)!.id).toBe(first.id);
    expect(notesForJob(db, userId, job.id).size).toBe(1);
    expect(deletePractice(db, userId, job.id, practice.id)).toBe(true);
    expect(latestPractice(db, userId, job.id)).toBeNull();
    // The next version numbers on from what's left.
    expect((await writeInterviewPrepForJob(ctx, job.id)).version).toBe(2);
  });
});

describe("the interview on the prep tab", () => {
  it("shows the recorded date and round while the job is in Interviewing", async () => {
    const { db, userId, job } = await setup();
    const view = () => {
      const row = getJob(db, userId, job.id)!;
      return interviewPrepPanelData(db, userId, row, loadJobFit(db, userId, row)).interview;
    };
    expect(view()).toBeNull();
    const soon = localDay(new Date(Date.now() + 30 * 86_400_000));
    setJobStatus(db, userId, job.id, "interviewing", undefined, { date: soon, channel: null, round: "Phone screen", stage: null, note: null });
    expect(view()).toEqual({ date: soon, round: "Phone screen", passed: false });
    setJobStatus(db, userId, job.id, "offer");
    expect(view()).toBeNull();
  });

  it("adds the interview date later without moving the job, keeping what else was recorded", async () => {
    const { db, userId, job } = await setup();
    expect(() => setInterviewDetails(db, userId, job.id, { date: "2027-02-01", round: null })).toThrow("invalid");
    setJobStatus(db, userId, job.id, "interviewing", undefined, { date: null, channel: null, round: null, stage: null, note: "Recruiter called" });
    const row = () => getJob(db, userId, job.id)!;
    const view = () => interviewPrepPanelData(db, userId, row(), loadJobFit(db, userId, row()));
    expect(view()).toMatchObject({ interviewing: true, interview: null });

    setInterviewDetails(db, userId, job.id, { date: "2027-02-01", round: "  Panel  " });
    expect(view().interview).toEqual({ date: "2027-02-01", round: "Panel", passed: false });
    expect(row().status).toBe("interviewing");
    // The rest of the recorded outcome stays, and the history still has one move to Interviewing.
    expect(jobHistory(db, job.id).filter((e) => e.to === "interviewing")).toHaveLength(1);
    expect(jobHistory(db, job.id).find((e) => e.to === "interviewing")!.data!.outcome).toMatchObject({ note: "Recruiter called", date: "2027-02-01" });

    setInterviewDetails(db, userId, job.id, { date: null, round: null });
    expect(latestInterview(db, job.id)).toMatchObject({ date: null, round: null });
    expect(() => setInterviewDetails(db, userId, job.id, { date: "2027-02-30", round: null })).toThrow("invalid");
    expect(() => setInterviewDetails(db, userId + 1, job.id, { date: null, round: null })).toThrow("not_found");
  });

  it("stops offering prep once the recorded interview date has passed", async () => {
    const { db, userId, job } = await setup();
    const card = () => pipelineBoard(db, userId).columns.interviewing.find((c) => c.id === job.id)!;
    const before = localDay(new Date(Date.now() - 3 * 86_400_000));
    setJobStatus(db, userId, job.id, "interviewing", undefined, { date: localDay(), channel: null, round: null, stage: null, note: null });
    // The day of the interview still counts as coming up; the card shows the day.
    expect(card().prepare).toBe(true);
    expect(card().interview).toEqual({ date: localDay(), round: null, passed: false });
    // The next round, recorded with a date that has gone by.
    setJobStatus(db, userId, job.id, "applied");
    setJobStatus(db, userId, job.id, "interviewing", undefined, { date: before, channel: null, round: null, stage: null, note: null });
    expect(card().prepare).toBe(false);
    expect(card().interview).toEqual({ date: before, round: null, passed: true });
    const row = getJob(db, userId, job.id)!;
    expect(interviewPrepPanelData(db, userId, row, loadJobFit(db, userId, row)).interview).toEqual({ date: before, round: null, passed: true });
  });
});

describe("interview prep in the job chat", () => {
  it("leaves out answer points that couldn't be traced, so a rehearsal never asks for them", async () => {
    const { db, userId, ctx, job } = await setup();
    const prep = await writeInterviewPrepForJob(ctx, job.id);
    const point = prep.content.outlines[0].points[0];
    const firstOutline = (block: string) => {
      const json = JSON.parse(block.slice(block.indexOf("\n") + 1, block.lastIndexOf("\n"))) as { questions: Array<{ question: string; outline: Array<{ text: string }> | null }> };
      const q = prep.content.questions.find((x) => x.id === prep.content.outlines[0].questionId)!;
      return json.questions.find((x) => x.question === q.question)!.outline!.map((p) => p.text);
    };
    expect(firstOutline(interviewPrepForChat(db, userId, job.id)!.block)).toContain(point.text);
    db.update(cvDocuments)
      .set({ flags: [{ id: `unsourced:${point.id}:0`, lineId: point.id, kind: "unsourced", severity: "block", params: {} }] })
      .where(eq(cvDocuments.id, prep.id))
      .run();
    const chat = interviewPrepForChat(db, userId, job.id)!;
    expect(firstOutline(chat.block)).not.toContain(point.text);
    expect(chat.id).toBe(prep.id);
  });

  it("stamps prep with the profile it was written from, so a change during the run shows it as out of date", async () => {
    const { db, userId, ctx, job } = await setup();
    const { getFakeGenerator, registerFakeGenerator } = await import("@/server/ai/fake/transport");
    const { getCurrentProfile } = await import("@/server/repo/profile");
    const demo = getFakeGenerator("answerOutlines")!;
    registerFakeGenerator("answerOutlines", (req) => {
      const p = getCurrentProfile(db, userId)!;
      saveProfileVersion(db, userId, { cvText: `${p.cvText}\nVolunteer mentor.`, data: p.data });
      return demo(req);
    });
    try {
      await writeInterviewPrepForJob(ctx, job.id);
    } finally {
      registerFakeGenerator("answerOutlines", demo);
    }
    const row = getJob(db, userId, job.id)!;
    expect(interviewPrepPanelData(db, userId, row, loadJobFit(db, userId, row)).stale).toBe(true);
  });
});
