"use client";

import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { Check, Copy, Download, Loader2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/badge";
import { DemoOutputBadge } from "@/components/ui/demo-output-badge";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useTask } from "@/components/tasks/use-task";
import { useJobTask } from "@/components/tasks/use-job-task";
import { TaskErrorAlert, taskStopped } from "@/components/tasks/task-error";
import { generateCoverLetterAction } from "@/app/cv/actions";
import type { TaskRef } from "@/shared/job-tasks";
import type { CoverLetterView } from "@/server/cv/view";
import { FlagCard } from "./flag-card";
import { DeleteVersion } from "@/components/interview/delete-version";

const KNOWN_START_ERRORS = ["not_found", "no_profile", "not_analyzed", "invalid"];

function CopyLetter({ text, disabled }: { text: string; disabled: boolean }) {
  const t = useTranslations("coverLetter");
  const [copied, setCopied] = useState(false);
  return (
    <Button
      type="button"
      size="sm"
      variant="secondary"
      disabled={disabled}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        } catch {
          setCopied(false);
        }
      }}
    >
      {copied ? <Check className="size-3.5" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
      {copied ? t("copied") : t("copy")}
    </Button>
  );
}

/** A job's cover letter: written from the profile for this posting, checked sentence by sentence like a tailored CV. */
export function CoverLetterPanel({ jobId, task, view }: { jobId: number; task: TaskRef; view: CoverLetterView }) {
  const t = useTranslations("coverLetter");
  const tErrors = useTranslations("errors");
  const router = useRouter();
  const [taskId, setTaskId] = useJobTask(jobId, "coverLetter", task);
  const followed = useTask(taskId);
  const writing = taskId !== null && !taskStopped(followed);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const { doc } = view;

  useEffect(() => {
    if (followed?.status === "succeeded") router.refresh();
  }, [followed?.status, router]);

  return (
    <div className="flex flex-col gap-4" data-cover-letter>
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            {t("title")} <DemoOutputBadge simulated={doc?.simulated} />
          </CardTitle>
          <CardDescription>{t("description")}</CardDescription>
        </CardHeader>
        <div className="flex flex-col gap-3">
          {view.stale && doc && <Alert>{t("stale")}</Alert>}
          {view.canWrite ? (
            <div className="flex flex-wrap items-center gap-3">
              <Button
                type="button"
                size="sm"
                disabled={pending || writing}
                onClick={() =>
                  start(async () => {
                    setError(null);
                    const result = await generateCoverLetterAction(jobId);
                    if (!result.ok) setError(result.error);
                    else setTaskId(result.value.taskId);
                  })
                }
              >
                <Sparkles className="size-3.5" aria-hidden />
                {doc ? t("rewrite") : t("write")}
              </Button>
              <span className="text-xs text-muted">{t("costHint")}</span>
            </div>
          ) : (
            <p className="text-sm text-muted">{t("needsProfile")}</p>
          )}
          {writing && (
            <p className="flex items-center gap-2 text-sm text-muted" role="status" aria-live="polite">
              <Loader2 className="size-4 animate-spin" aria-hidden />
              {t("writing")}
            </p>
          )}
          {taskStopped(followed) && <TaskErrorAlert task={followed} />}
          {error && <Alert tone="danger">{KNOWN_START_ERRORS.includes(error) ? tErrors(error) : tErrors("generic", { message: error })}</Alert>}
          {doc && view.blocking > 0 && <Alert>{t("blocking", { count: view.blocking })}</Alert>}
        </div>
      </Card>

      {doc && view.flagged.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>{t("checkTitle")}</CardTitle>
            <CardDescription>{t("checkDescription")}</CardDescription>
          </CardHeader>
          <ul className="flex flex-col gap-3">
            {view.flagged.map((line) => (
              <FlagCard key={`${line.id}:${line.text}`} docId={doc.id} line={line} />
            ))}
          </ul>
        </Card>
      )}

      {doc && (
        <Card data-cover-letter-body>
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-medium">{t("bodyTitle", { version: doc.version })}</h3>
              <div className="flex flex-wrap items-center gap-2">
                <CopyLetter text={view.text} disabled={view.blocking > 0} />
                {(["docx", "pdf"] as const).map((format) =>
                  view.blocking > 0 ? (
                    <Button key={format} type="button" size="sm" variant="secondary" disabled>
                      <Download className="size-3.5" aria-hidden />
                      {t(`download.${format}`)}
                    </Button>
                  ) : (
                    <Button key={format} asChild size="sm" variant={format === "docx" ? "primary" : "secondary"}>
                      <a href={`/api/cv-documents/${doc.id}/export?format=${format}`} download>
                        <Download className="size-3.5" aria-hidden />
                        {t(`download.${format}`)}
                      </a>
                    </Button>
                  ),
                )}
              </div>
            </div>
            <div>
              <DeleteVersion kind="coverLetter" jobId={jobId} id={doc.id} version={doc.version} />
            </div>
            {view.length && <p className="text-xs text-muted">{t("length", view.length)}</p>}
            <p className="text-xs text-muted">{t("bodyHint")}</p>
            <div className="flex flex-col gap-3 text-sm" lang={doc.language}>
              {view.paragraphs.map((sentences, i) => (
                <p key={i}>
                  {sentences.map((s, j) => (
                    <span key={s.id} data-sentence={s.id} className={s.flagged === "block" ? "bg-warning-soft" : undefined}>
                      {j > 0 && " "}
                      {s.text}
                    </span>
                  ))}
                </p>
              ))}
            </div>
            {view.blocking > 0 && <p className="text-xs text-warning">{t("download.blocked")}</p>}
          </div>
        </Card>
      )}
    </div>
  );
}
