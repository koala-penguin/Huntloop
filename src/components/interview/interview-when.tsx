"use client";

import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/form";
import { setInterviewDetailsAction } from "@/app/jobs/[id]/actions";

/**
 * The interview's date and round on the prep tab, while the job is in Interviewing. The invitation often comes
 * before the day is fixed, so the date can be added or changed here without moving the job.
 */
export function InterviewWhen({ jobId, interview }: { jobId: number; interview: { date: string | null; round: string | null; passed: boolean } | null }) {
  const t = useTranslations("interviewPrep");
  const tErrors = useTranslations("errors");
  const locale = useLocale();
  const router = useRouter();
  const id = useId();
  const [editing, setEditing] = useState(false);
  const [date, setDate] = useState(interview?.date ?? "");
  const [round, setRound] = useState(interview?.round ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const line = interview
    ? [
        interview.date
          ? t(interview.passed ? "interviewWas" : "interviewOn", {
              date: new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${interview.date}T00:00:00Z`)),
            })
          : null,
        interview.round,
      ]
        .filter(Boolean)
        .join(" · ")
    : "";

  if (!editing)
    return (
      <div className="flex flex-wrap items-center gap-2 text-sm" data-interview-when>
        {line && <span>{line}</span>}
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => {
            // Start from what's recorded, not from an edit that was cancelled earlier.
            setDate(interview?.date ?? "");
            setRound(interview?.round ?? "");
            setError(null);
            setEditing(true);
          }}
        >
          {interview?.date ? t("when.change") : t("when.add")}
        </Button>
      </div>
    );
  return (
    <form
      className="flex flex-wrap items-end gap-3 text-sm"
      data-interview-when-form
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          setError(null);
          const result = await setInterviewDetailsAction(jobId, { date: date || null, round: round.trim() || null });
          if (!result.ok) setError(result.error === "not_found" || result.error === "invalid" ? tErrors(result.error) : tErrors("generic", { message: result.error }));
          else {
            setEditing(false);
            router.refresh();
          }
        });
      }}
    >
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-date`}>{t("when.date")}</Label>
        <Input id={`${id}-date`} type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-round`}>{t("when.round")}</Label>
        <Input id={`${id}-round`} value={round} maxLength={80} placeholder={t("when.roundPlaceholder")} onChange={(e) => setRound(e.target.value)} />
      </div>
      <Button type="submit" size="sm" disabled={pending}>
        {t("when.save")}
      </Button>
      <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => setEditing(false)}>
        {t("when.cancel")}
      </Button>
      {error && <span className="text-xs text-danger">{error}</span>}
    </form>
  );
}
