import { and, eq, sql } from "drizzle-orm";
import type { Db } from "../db/database";
import { interviewNotes } from "../db/schema";
import { getJob } from "../repo/jobs";
import { UserFacingError } from "../errors";

/**
 * The user's own practice notes on likely interview questions. They're the user's words for the user:
 * Huntloop doesn't check them, send them to a model or add them to the profile.
 */

export const MAX_NOTE_LENGTH = 4000;

/** Notes follow the question's text, so the same question keeps its note when the user prepares again. */
export function questionKey(question: string): string {
  return question.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

/** Practice attempts share the table; the colon can't appear in a question key, so the two never clash. */
export function practiceKey(question: string): string {
  const key = questionKey(question);
  return key ? `practice:${key}` : "";
}

export interface InterviewNote {
  note: string;
  practised: boolean;
}

export function notesForJob(db: Db, userId: number, jobId: number): Map<string, InterviewNote> {
  const rows = db
    .select()
    .from(interviewNotes)
    .where(and(eq(interviewNotes.userId, userId), eq(interviewNotes.jobId, jobId)))
    .all();
  return new Map(rows.map((r) => [r.questionKey, { note: r.note, practised: r.practised }]));
}

/** Saves (or, when empty and not practised, removes) the user's note on one likely interview question. */
export function saveInterviewNote(db: Db, userId: number, jobId: number, question: string, value: InterviewNote): InterviewNote {
  return saveNote(db, userId, jobId, questionKey(question), value);
}

/** Saves the user's own attempt at a practice question, and whether they've tried it. */
export function savePracticeAttempt(db: Db, userId: number, jobId: number, question: string, value: InterviewNote): InterviewNote {
  return saveNote(db, userId, jobId, practiceKey(question), value);
}

function saveNote(db: Db, userId: number, jobId: number, key: string, value: InterviewNote): InterviewNote {
  if (!getJob(db, userId, jobId)) throw new UserFacingError("not_found");
  if (!key) throw new UserFacingError("invalid");
  const note = value.note.replace(/\r\n/g, "\n").trim().slice(0, MAX_NOTE_LENGTH);
  const owner = and(eq(interviewNotes.userId, userId), eq(interviewNotes.jobId, jobId), eq(interviewNotes.questionKey, key));
  if (!note && !value.practised) {
    db.delete(interviewNotes).where(owner).run();
    return { note: "", practised: false };
  }
  db.insert(interviewNotes)
    .values({ userId, jobId, questionKey: key, note, practised: value.practised })
    .onConflictDoUpdate({
      target: [interviewNotes.userId, interviewNotes.jobId, interviewNotes.questionKey],
      set: { note, practised: value.practised, updatedAt: sql`(unixepoch('subsec') * 1000)` },
    })
    .run();
  return { note, practised: value.practised };
}
