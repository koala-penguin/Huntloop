import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { chatActions } from "@/server/db/schema";
import { saveProfileVersion, savePreferences, getCurrentProfile } from "@/server/repo/profile";
import { createJob, getJob, setJobStatus } from "@/server/repo/jobs";
import { latestInterview, setInterviewDetails } from "@/server/pipeline/outcomes";
import { processJob } from "@/server/jobs/pipeline";
import { createJobConversation, describeStateChange, listChatActions, listChatMessages, runJobChatTurn, toApiMessages, type ChatEvent } from "@/server/ai/chat/harness";
import { resolveChatAction } from "@/server/ai/chat/actions";
import { transcript } from "@/server/ai/chat/render";
import type { ChatMessageRow } from "@/server/db/schema";
import { getFakeGenerator, registerFakeGenerator, type FakeGenerator, type FakeRequest } from "@/server/ai/fake/transport";
import { DEMO_SCREENSHOT_POSTING } from "@/server/ai/fake/generators/jobs";
import "@/server/ai/fake/generators/chat";
import { defaultPreferences } from "@/shared/schemas/preferences";
import { activeTaskForJob } from "@/server/jobs/intake";
import { tailorCvForJob } from "@/server/cv/tailor";
import { getTask } from "@/server/tasks/runner";
import { testDb } from "../helpers/db";
import { CV_TEXT, profile, right } from "../helpers/scoring";

const original = process.env.HUNTLOOP_DATA_DIR;
beforeAll(() => {
  process.env.HUNTLOOP_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "huntloop-chat-"));
});
afterAll(() => {
  process.env.HUNTLOOP_DATA_DIR = original;
});

// Capture what the chat sends, while still answering with the demo generator (or a test override).
const requests: FakeRequest["body"][] = [];
let override: FakeGenerator | null = null;
const demoChat = getFakeGenerator("chat")!;
registerFakeGenerator("chat", (req) => {
  requests.push(JSON.parse(JSON.stringify(req.body)));
  return (override ?? demoChat)(req);
});

afterEach(() => {
  override = null;
  requests.length = 0;
});

async function setup() {
  const { db, userId } = testDb();
  const ctx = { db, userId };
  saveProfileVersion(db, userId, { cvText: CV_TEXT, data: profile({}, [right("AU", "citizen", "au_citizen")]) });
  savePreferences(db, userId, defaultPreferences());
  const job = await processJob(ctx, createJob(db, userId, { source: "paste", rawText: DEMO_SCREENSHOT_POSTING, intake: { noisy: false } }));
  const conversation = createJobConversation(ctx, job);
  return { db, userId, ctx, job, conversation };
}

async function turn(ctx: Parameters<typeof runJobChatTurn>[0], conversationId: number, text: string) {
  const events: ChatEvent[] = [];
  await runJobChatTurn(ctx, conversationId, text, (e) => events.push(e));
  return events;
}

describe("job chat", () => {
  it("has the demo generator available", () => {
    expect(demoChat).toBeTypeOf("function");
  });

  it("answers from the fit analysis and stores every message verbatim", async () => {
    const { ctx, conversation } = await setup();
    const events = await turn(ctx, conversation.id, "Am I a good fit?");
    expect(events[0]).toEqual({ type: "start", conversationId: conversation.id });
    expect(events.at(-1)).toEqual({ type: "done" });
    const text = events.filter((e) => e.type === "text").map((e) => (e as { delta: string }).delta).join("");
    expect(text).toContain("Senior Frontend Engineer");
    expect(events.some((e) => e.type === "progress")).toBe(true);

    const rows = listChatMessages(ctx, conversation.id);
    expect(rows.map((r) => r.kind)).toEqual(["context", "user", "assistant"]);
    const assistant = rows[2].content as Array<{ type: string; signature?: string }>;
    expect(assistant[0]).toMatchObject({ type: "thinking", signature: "fake-signature" });
  });

  it("each request extends the previous one byte for byte", async () => {
    const { ctx, conversation } = await setup();
    await turn(ctx, conversation.id, "Explain this posting");
    await turn(ctx, conversation.id, "What should I lead with?");
    expect(requests).toHaveLength(2);
    const [a, b] = requests;
    expect(b.system).toEqual(a.system);
    expect(JSON.stringify(b.tools)).toBe(JSON.stringify(a.tools));
    const prefix = JSON.stringify(a.messages).slice(0, -1);
    expect(JSON.stringify(b.messages).startsWith(prefix)).toBe(true);
    expect(b.messages).toHaveLength(3);
  });

  it("runs client tools in a loop: saving a note", async () => {
    const { db, userId, ctx, job, conversation } = await setup();
    const events = await turn(ctx, conversation.id, "Please remember: call the recruiter on Monday");
    expect(events).toContainEqual(expect.objectContaining({ type: "tool", name: "save_job_note" }));
    expect(getJob(db, userId, job.id)!.notes).toContain("call the recruiter on Monday");
    expect(listChatMessages(ctx, conversation.id).map((r) => r.kind)).toEqual(["context", "user", "assistant", "tool_results", "assistant"]);
    // The tool result went back to Claude before the final answer.
    const last = requests.at(-1)!.messages.at(-1) as { role: string; content: Array<{ type: string }> };
    expect(last.role).toBe("user");
    expect(last.content[0].type).toBe("tool_result");
  });

  it("profile facts need the user's click; the outcome reaches the model next turn", async () => {
    const { ctx, db, userId, conversation } = await setup();
    const events = await turn(ctx, conversation.id, "I have run accessibility audits against WCAG 2.2 for two years");
    const card = events.find((e) => e.type === "card") as { actionId: number };
    expect(card).toBeDefined();
    expect(getCurrentProfile(db, userId)!.data.facts).toHaveLength(0);

    resolveChatAction(ctx, card.actionId, "accept");
    const facts = getCurrentProfile(db, userId)!.data.facts;
    expect(facts).toEqual([expect.objectContaining({ source: "chat", text: expect.stringContaining("WCAG 2.2") })]);
    expect(listChatActions(ctx, conversation.id)[0].status).toBe("accepted");

    await turn(ctx, conversation.id, "Thanks. What next?");
    const lastUser = requests.at(-1)!.messages.at(-1) as { content: Array<{ type: string; text?: string }> };
    const update = lastUser.content.find((b) => b.text?.startsWith("<context_update>"));
    expect(update?.text).toContain("accepted the profile fact");
  });

  it("proceeding sets the job to Applying only after confirmation", async () => {
    const { ctx, db, userId, job, conversation } = await setup();
    const events = await turn(ctx, conversation.id, "Let's apply for this one");
    const card = events.find((e) => e.type === "card") as { actionId: number };
    expect(getJob(db, userId, job.id)!.status).toBe("new");
    resolveChatAction(ctx, card.actionId, "accept");
    expect(getJob(db, userId, job.id)!.status).toBe("applying");
    // Accepting also starts the tailored CV draft.
    expect(activeTaskForJob(db, userId, "tailor-cv", job.id)).not.toBeNull();
    resolveChatAction(ctx, card.actionId, "dismiss");
    expect(db.select().from(chatActions).all()[0].status).toBe("accepted");
  });

  it("revises the CV draft only once one exists, and tells the model when a version is ready", async () => {
    const { db, userId, ctx, job, conversation } = await setup();
    const results: Array<{ content: string; is_error?: boolean }> = [];
    let step = 0;
    override = (req) => {
      const last = req.body.messages.at(-1) as { content: unknown };
      if (Array.isArray(last.content)) for (const b of last.content as Array<{ type: string; content: string; is_error?: boolean }>) if (b.type === "tool_result") results.push(b);
      step++;
      return step % 2 === 1
        ? { content: [{ type: "tool_use", id: `toolu_revise_${step}`, name: "revise_cv_draft", input: { instructions: "Make it shorter" } }], stop_reason: "tool_use" }
        : { content: [{ type: "text", text: "Done." }] };
    };
    await turn(ctx, conversation.id, "Make my CV shorter");
    expect(results[0]).toMatchObject({ is_error: true, content: expect.stringContaining("no tailored CV draft") });

    const draft = await tailorCvForJob(ctx, job.id);
    await turn(ctx, conversation.id, "Make my CV shorter, please");
    expect(results[1].is_error).toBeUndefined();
    const taskId = activeTaskForJob(db, userId, "tailor-cv", job.id)!;
    expect(getTask(db, taskId)!.payload).toEqual({ jobId: job.id, revise: { fromDocId: draft.id, instructions: "Make it shorter" } });
    const update = (requests.at(-2)!.messages.at(-1) as { content: Array<{ text?: string }> }).content.find((b) => b.text?.startsWith("<context_update>"));
    expect(update?.text).toContain("Tailored CV draft version 1 is ready");
  });

  it("knows the recorded interview day, and hears when it's added or changed elsewhere", async () => {
    const { db, userId, ctx, job } = await setup();
    setJobStatus(db, userId, job.id, "interviewing", undefined, { date: "2027-03-03", channel: null, round: "Panel", stage: null, note: null });
    const conversation = createJobConversation(ctx, getJob(db, userId, job.id)!);
    await turn(ctx, conversation.id, "When is my interview?");
    expect(JSON.stringify(requests.at(-1)!.messages[0])).toContain('\\"date\\": \\"2027-03-03\\"');

    // The candidate moves it on the prep tab: the next turn says so.
    setInterviewDetails(db, userId, job.id, { date: "2027-03-10", round: "Final panel" });
    await turn(ctx, conversation.id, "Anything to prepare?");
    const lastUser = requests.at(-1)!.messages.at(-1) as { content: Array<{ type: string; text?: string }> };
    expect(lastUser.content.find((b) => b.text?.startsWith("<context_update>"))?.text).toContain("The interview is now recorded for 2027-03-10 (Final panel).");
  });

  it("records the interview day the candidate gives, once the job is in Interviewing, and never a made-up date", async () => {
    const { db, userId, ctx, job, conversation } = await setup();
    const results: Array<{ content: string; is_error?: boolean }> = [];
    let input: Record<string, unknown> = {};
    let step = 0;
    override = (req) => {
      const last = req.body.messages.at(-1) as { content: unknown };
      if (Array.isArray(last.content)) for (const b of last.content as Array<{ type: string; content: string; is_error?: boolean }>) if (b.type === "tool_result") results.push(b);
      step++;
      return step % 2 === 1 ? { content: [{ type: "tool_use", id: `toolu_date_${step}`, name: "set_interview_date", input }], stop_reason: "tool_use" } : { content: [{ type: "text", text: "Noted." }] };
    };

    // Still New: nothing is recorded.
    input = { date: "2027-03-03", round: "Panel" };
    await turn(ctx, conversation.id, "My interview is on 3 March.");
    expect(results[0]).toMatchObject({ is_error: true, content: expect.stringContaining("isn't in Interviewing") });

    setJobStatus(db, userId, job.id, "interviewing", undefined, { date: null, channel: null, round: null, stage: null, note: null });
    const events = await turn(ctx, conversation.id, "It's a panel on 3 March.");
    expect(results[1].is_error).toBeUndefined();
    expect(latestInterview(db, job.id)).toMatchObject({ date: "2027-03-03", round: "Panel" });
    expect(events).toContainEqual(expect.objectContaining({ type: "tool", name: "set_interview_date", detail: "2027-03-03 · Panel" }));

    // Telling only the round keeps the recorded day.
    input = { date: "", round: "Technical" };
    await turn(ctx, conversation.id, "It's the technical round.");
    expect(latestInterview(db, job.id)).toMatchObject({ date: "2027-03-03", round: "Technical" });
    results.splice(2, 1);

    // A day that doesn't exist is refused before anything is saved.
    input = { date: "2027-02-30", round: "" };
    await turn(ctx, conversation.id, "Actually it moved.");
    expect(results[2].is_error).toBe(true);
    expect(latestInterview(db, job.id)).toMatchObject({ date: "2027-03-03" });
  });

  it("keeps nothing from a refused turn", async () => {
    const { ctx, conversation } = await setup();
    override = () => ({ content: [], stop_reason: "refusal" });
    const events = await turn(ctx, conversation.id, "Something the model declines");
    expect(events.at(-1)).toMatchObject({ type: "error", code: "refusal" });
    expect(listChatMessages(ctx, conversation.id).map((r) => r.kind)).toEqual(["context"]);
  });

  it("answers dangling tool calls on the next turn", async () => {
    const { ctx, conversation } = await setup();
    override = () => ({ content: [{ type: "tool_use", id: "toolu_cut", name: "save_job_note", input: { note: "x" } }], stop_reason: "max_tokens" });
    const events = await turn(ctx, conversation.id, "Write a very long answer");
    expect(events).toContainEqual({ type: "error", code: "max_tokens" });
    override = null;
    await turn(ctx, conversation.id, "Shorter please");
    const lastUser = requests.at(-1)!.messages.at(-1) as { content: Array<{ type: string; tool_use_id?: string; is_error?: boolean }> };
    expect(lastUser.content[0]).toMatchObject({ type: "tool_result", tool_use_id: "toolu_cut", is_error: true });
  });

  it("replies in Korean to a Korean question", async () => {
    const { ctx, conversation } = await setup();
    const events = await turn(ctx, conversation.id, "이 공고 나한테 맞을까?");
    const text = events.filter((e) => e.type === "text").map((e) => (e as { delta: string }).delta).join("");
    expect(text).toMatch(/[가-힣]/);
  });

  it("renders a transcript for the UI", async () => {
    const { ctx, conversation } = await setup();
    await turn(ctx, conversation.id, "Please note: ask about the team size");
    const items = transcript(listChatMessages(ctx, conversation.id), listChatActions(ctx, conversation.id));
    expect(items.map((i) => i.role)).toEqual(["user", "assistant"]);
    expect(items[1].activities).toEqual([{ name: "save_job_note", detail: "Please note: ask about the team size" }]);
    expect(items[1].text).toContain("I'll note that.");
  });
});

describe("chat helpers", () => {
  it("merges consecutive same-role rows into one message", () => {
    const row = (role: string, text: string) => ({ role, content: [{ type: "text", text }] }) as never;
    const merged = toApiMessages([row("user", "a"), row("user", "b"), row("assistant", "c"), row("assistant", "d"), row("user", "e")]);
    expect(merged.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    expect((merged[0].content as unknown[]).length).toBe(2);
  });

  it("describes what changed since the model last looked", () => {
    const before = { status: "new", tier: "good", eligibility: "verify", gates: [], statuses: { r1: "unknown" }, answers: {}, profileStale: false, researchReady: false, actions: {} };
    const after = { ...before, status: "applied", tier: "strong", eligibility: "eligible", statuses: { r1: "met" }, answers: { r1: "yes" } };
    const text = describeStateChange(before, after, [])!;
    expect(text).toContain('Job status is now "applied"');
    expect(text).toContain("Interview Chance is now strong (eligible)");
    expect(text).toContain("r1: unknown → met");
    expect(describeStateChange(before, before, [])).toBeNull();
  });
});

describe("toApiMessages", () => {
  it("leaves out a turn that ended with nothing to say, so no empty assistant message is sent", () => {
    const row = (id: number, role: string, content: unknown[]) => ({ id, role, content }) as unknown as ChatMessageRow;
    const messages = toApiMessages([
      row(1, "user", [{ type: "text", text: "Hi" }]),
      row(2, "assistant", [{ type: "text", text: "Question?" }, { type: "tool_use", id: "t1", name: "suggest_options", input: { options: ["A", "B"] } }]),
      row(3, "user", [{ type: "tool_result", tool_use_id: "t1", content: "Shown." }]),
      row(4, "assistant", []),
      row(5, "user", [{ type: "text", text: "My answer." }]),
    ]);
    expect(messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(messages.every((m) => (m.content as unknown[]).length > 0)).toBe(true);
    expect((messages[2].content as Array<{ type: string }>).map((b) => b.type)).toEqual(["tool_result", "text"]);
  });
});

describe("rehearsing the interview in the job chat", () => {
  const textOf = (events: ChatEvent[]) => events.filter((e) => e.type === "text").map((e) => (e as { delta: string }).delta).join("");

  it("sees new interview prep (never the user's notes) and runs a mock interview one question at a time", async () => {
    const { db, userId, ctx, job, conversation } = await setup();
    const { writeInterviewPrepForJob } = await import("@/server/interview/prep");
    const { saveInterviewNote } = await import("@/server/interview/notes");
    expect(conversation.system).toContain("Rehearsing:");

    // A conversation that started before the prep learns about it in the next turn.
    await turn(ctx, conversation.id, "Am I a good fit?");
    const prep = await writeInterviewPrepForJob(ctx, job.id);
    saveInterviewNote(db, userId, job.id, prep.content.questions[0].question, { note: "SECRET NOTE never for the model", practised: true });
    const first = textOf(await turn(ctx, conversation.id, "Rehearse my interview with me"));
    const sent = JSON.stringify(requests.at(-1));
    expect(sent).toContain("<interview_prep version=\\\"1\\\">");
    expect(sent).toContain("Interview prep version 1 is ready");
    expect(sent).not.toContain("SECRET NOTE");
    expect(first).toContain(`**Q1.** ${prep.content.questions[0].question}`);

    // An answer gets feedback and the next question; an answer that looks like experience isn't proposed as a fact.
    const second = textOf(await turn(ctx, conversation.id, "I led the checkout rebuild at my last job."));
    expect(second).toContain(`**Q2.** ${prep.content.questions[1].question}`);
    expect(listChatActions(ctx, conversation.id)).toEqual([]);
  });

  it("puts the interview prep in a new conversation's first message", async () => {
    const { ctx, job } = await setup();
    const { writeInterviewPrepForJob } = await import("@/server/interview/prep");
    await writeInterviewPrepForJob(ctx, job.id);
    const conversation = createJobConversation(ctx, getJob(ctx.db, ctx.userId, job.id)!);
    await turn(ctx, conversation.id, "Rehearse my interview with me");
    const firstMessage = JSON.stringify(requests.at(-1)!.messages[0]);
    expect(firstMessage).toContain("<interview_prep version=");
  });

  it("tells the chat when the interview prep is deleted", () => {
    expect(describeStateChange({ interviewPrep: 1 }, { interviewPrep: null }, [])).toMatch(/deleted the interview prep/);
    expect(describeStateChange({ interviewPrep: 2 }, { interviewPrep: 1 }, [])).toMatch(/Interview prep version 1 is ready/);
    expect(describeStateChange({}, { interviewPrep: null }, [])).toBeNull();
  });
});

describe("what a long-running job chat is told", () => {
  it("says what today's date is when the day changes", () => {
    expect(describeStateChange({ today: "2026-12-20" }, { today: "2026-12-21" }, [])).toBe("Today is 2026-12-21.");
    expect(describeStateChange({ today: "2026-12-21" }, { today: "2026-12-21" }, [])).toBeNull();
  });

  it("notices new interview prep even when it reuses a deleted version's number", () => {
    const update = describeStateChange({ interviewPrep: 2, interviewPrepId: 7 }, { interviewPrep: 2, interviewPrepId: 9 }, []);
    expect(update).toContain("Interview prep version 2 is ready");
  });

  it("asks how a passed interview went instead of rehearsing", () => {
    const update = describeStateChange({ interview: { date: "2027-03-03", round: null, passed: false } }, { interview: { date: "2027-03-03", round: null, passed: true } }, []);
    expect(update).toContain("has passed");
  });
});
