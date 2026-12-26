"use client";

import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { deleteCoverLetterAction, deleteInterviewPrepAction, deletePracticeAction } from "@/app/cv/actions";

const ACTIONS = { interview: deleteInterviewPrepAction, practice: deletePracticeAction, coverLetter: deleteCoverLetterAction };

/** Deletes the version shown on the cover letter, interview prep or practice tab, after a second press to confirm. */
export function DeleteVersion({ kind, jobId, id, version }: { kind: keyof typeof ACTIONS; jobId: number; id: number; version: number }) {
  const t = useTranslations("versions");
  const tErrors = useTranslations("errors");
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (!confirming)
    return (
      <Button type="button" size="sm" variant="ghost" onClick={() => setConfirming(true)}>
        <Trash2 className="size-3.5" aria-hidden />
        {t("delete", { version })}
      </Button>
    );
  return (
    <span className="flex flex-wrap items-center gap-2" role="group" aria-label={t("confirmLabel", { version })}>
      <span className="text-xs text-muted">{t(`confirmText.${kind}`)}</span>
      <Button
        type="button"
        size="sm"
        variant="danger"
        disabled={pending}
        onClick={() =>
          start(async () => {
            setError(null);
            const result = await ACTIONS[kind]({ jobId, id });
            if (!result.ok) setError(result.error === "not_found" ? tErrors("not_found") : tErrors("generic", { message: result.error }));
            else {
              setConfirming(false);
              router.refresh();
            }
          })
        }
      >
        {t("confirm")}
      </Button>
      <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => setConfirming(false)}>
        {t("cancel")}
      </Button>
      {error && <span className="text-xs text-danger">{error}</span>}
    </span>
  );
}
