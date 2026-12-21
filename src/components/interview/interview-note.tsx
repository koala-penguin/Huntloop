"use client";

import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label, Textarea } from "@/components/ui/form";
import { saveInterviewNoteAction, savePracticeAttemptAction } from "@/app/cv/actions";

/**
 * The user's own note under a likely interview question (or their attempt at a practice question), and a
 * "practised" (or "tried") mark. Never checked or sent anywhere.
 */
export function InterviewNote({ jobId, question, note, practised, kind = "interview" }: { jobId: number; question: string; note: string; practised: boolean; kind?: "interview" | "practice" }) {
  const t = useTranslations(kind === "practice" ? "practice.attempt" : "interviewPrep.notes");
  const tErrors = useTranslations("errors");
  const router = useRouter();
  const id = useId();
  const [text, setText] = useState(note);
  const [done, setDone] = useState(practised);
  const [saved, setSaved] = useState({ note, practised });
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const dirty = text.trim() !== saved.note || done !== saved.practised;

  const save = (next: { note: string; practised: boolean }) =>
    start(async () => {
      setError(null);
      const result = await (kind === "practice" ? savePracticeAttemptAction : saveInterviewNoteAction)({ jobId, question, ...next });
      if (!result.ok) {
        setError(result.error === "not_found" ? tErrors("not_found") : tErrors("generic", { message: result.error }));
        // Nothing was saved: show the mark as it's stored, not as it was clicked.
        setDone(saved.practised);
      } else {
        setSaved(result.value);
        setText(result.value.note);
        setDone(result.value.practised);
        // The tab's practised count is worked out on the server.
        router.refresh();
      }
    });

  return (
    <div className="flex flex-col gap-2" data-interview-note={kind}>
      <Label htmlFor={id} className="text-xs">
        {t("label")}
      </Label>
      <Textarea id={id} rows={3} value={text} maxLength={4000} placeholder={t("placeholder")} onChange={(e) => setText(e.target.value)} />
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-1.5 text-xs">
          <input
            type="checkbox"
            className="size-4"
            checked={done}
            disabled={pending}
            onChange={(e) => {
              setDone(e.target.checked);
              save({ note: text, practised: e.target.checked });
            }}
          />
          {t("practised")}
        </label>
        <Button type="button" size="sm" variant="secondary" disabled={pending || !dirty} onClick={() => save({ note: text, practised: done })}>
          {t("save")}
        </Button>
        {!dirty && saved.note && (
          <span className="flex items-center gap-1 text-xs text-muted" role="status">
            <Check className="size-3.5" aria-hidden />
            {t("saved")}
          </span>
        )}
        {error && <span className="text-xs text-danger">{error}</span>}
      </div>
    </div>
  );
}
