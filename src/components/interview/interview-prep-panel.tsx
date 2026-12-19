"use client";

import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { Download, Loader2, MessagesSquare, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/badge";
import { DemoOutputBadge } from "@/components/ui/demo-output-badge";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useTask } from "@/components/tasks/use-task";
import { useJobTask } from "@/components/tasks/use-job-task";
import { TaskErrorAlert, taskStopped } from "@/components/tasks/task-error";
import { generateInterviewPrepAction } from "@/app/cv/actions";
import type { TaskRef } from "@/shared/job-tasks";
import type { InterviewPrepView, InterviewQuestionView } from "@/server/interview/view";
import { InterviewNote } from "./interview-note";
import { DeleteVersion } from "./delete-version";

const KNOWN_START_ERRORS = ["not_found", "no_profile", "not_analyzed", "invalid"];

function Outline({ outline, language }: { outline: NonNullable<InterviewQuestionView["outline"]>; language: string }) {
  const t = useTranslations("interviewPrep");
  const tCv = useTranslations("cv");
  return (
    <div className="flex flex-col gap-2 rounded-md border border-border p-3" data-outline>
      <p className="text-xs text-muted">{outline.role ? t("exampleFrom", { role: outline.role }) : t("exampleOther")}</p>
      <dl className="flex flex-col gap-2 text-sm" lang={language}>
        {outline.points.map((p) => {
          const blocked = p.flags.some((f) => f.severity === "block");
          return (
            <div key={p.id} data-point={p.id} className={blocked ? "rounded bg-warning-soft p-1" : undefined}>
              <dt className="text-xs font-medium uppercase text-muted">{t(`part.${p.part}`)}</dt>
              <dd>{p.text}</dd>
              {p.flags.map((f) => (
                <dd key={f.id} className={f.severity === "block" ? "text-xs text-warning" : "text-xs text-muted"}>
                  {tCv(`flag.${f.kind}`, f.params)}
                </dd>
              ))}
            </div>
          );
        })}
      </dl>
      {outline.missingParts.length > 0 && (
        <p className="text-xs text-muted">{t("missingParts", { parts: outline.missingParts.map((part) => t(`part.${part}`)).join(", ") })}</p>
      )}
    </div>
  );
}

/** A job's interview prep: likely questions from the posting, and STAR answer outlines from the user's own record. */
export function InterviewPrepPanel({ jobId, task, view }: { jobId: number; task: TaskRef; view: InterviewPrepView }) {
  const t = useTranslations("interviewPrep");
  const tErrors = useTranslations("errors");
  const locale = useLocale();
  const router = useRouter();
  const [taskId, setTaskId] = useJobTask(jobId, "interviewPrep", task);
  const followed = useTask(taskId);
  const writing = taskId !== null && !taskStopped(followed);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const { doc } = view;
  const stage = (followed?.progress as { stage?: string } | null | undefined)?.stage === "outlines" ? "outlines" : "questions";

  useEffect(() => {
    if (followed?.status === "succeeded") router.refresh();
  }, [followed?.status, router]);

  return (
    <div className="flex flex-col gap-4" data-interview-prep>
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            {t("title")} <DemoOutputBadge simulated={doc?.simulated} />
          </CardTitle>
          <CardDescription>{t("description")}</CardDescription>
        </CardHeader>
        <div className="flex flex-col gap-3">
          {view.interview && (
            <p className="text-sm" data-interview-when>
              {[view.interview.date ? t("interviewOn", { date: new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${view.interview.date}T00:00:00Z`)) }) : null, view.interview.round]
                .filter(Boolean)
                .join(" · ")}
            </p>
          )}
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
                    const result = await generateInterviewPrepAction(jobId);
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
              {t(`writing.${stage}`)}
            </p>
          )}
          {taskStopped(followed) && <TaskErrorAlert task={followed} />}
          {error && <Alert tone="danger">{KNOWN_START_ERRORS.includes(error) ? tErrors(error) : tErrors("generic", { message: error })}</Alert>}
          {doc && view.blocking > 0 && <Alert>{t("blocking", { count: view.blocking })}</Alert>}
          {doc && view.uncovered.length > 0 && <Alert>{t("uncovered", { terms: view.uncovered.join(", ") })}</Alert>}
        </div>
      </Card>

      {doc && (
        <Card data-interview-questions>
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-medium">{t("listTitle", { version: doc.version, count: view.questions.length })}</h3>
              <div className="flex flex-wrap items-center gap-2">
              <Button asChild size="sm" variant="secondary">
                <a href={`/jobs/${jobId}?tab=chat`} data-rehearse>
                  <MessagesSquare className="size-3.5" aria-hidden />
                  {t("rehearse")}
                </a>
              </Button>
              <Button asChild size="sm" variant="secondary">
                <a href={`/api/jobs/${jobId}/interview-prep/export`} download>
                  <Download className="size-3.5" aria-hidden />
                  {t("download")}
                </a>
              </Button>
              </div>
            </div>
            <p className="text-xs text-muted">{t("rehearseHint")}</p>
            <div>
              <DeleteVersion kind="interview" jobId={jobId} id={doc.id} version={doc.version} />
            </div>
            <p className="text-xs text-muted" data-practised-count>
              {t("practisedCount", { practised: view.practised, count: view.questions.length })}
            </p>
            <ol className="flex flex-col gap-4">
              {view.questions.map((q, i) => (
                <li key={q.id} data-question={q.id} className="flex flex-col gap-2">
                  <p className="text-sm font-medium" lang={doc.language}>
                    {`${i + 1}. ${q.question}`}
                  </p>
                  <p className="text-xs text-muted">
                    <span className="font-medium">{t(`kind.${q.kind}`)}</span>
                    {q.requirements.length > 0 && ` · ${q.requirements.join(", ")}`}
                    {q.why && <span lang={doc.language}> · {q.why}</span>}
                  </p>
                  {q.outline ? (
                    <Outline outline={q.outline} language={doc.language} />
                  ) : (
                    <p className="text-xs text-muted">{q.kind === "motivation" ? t("ownWords") : t("noOutline")}</p>
                  )}
                  <InterviewNote key={`${q.question}:${q.note}:${q.practised}`} jobId={jobId} question={q.question} note={q.note} practised={q.practised} />
                </li>
              ))}
            </ol>
            {view.earlierNotes.length > 0 && (
              <details className="rounded-md border border-border p-3" data-earlier-notes>
                <summary className="cursor-pointer text-sm font-medium">{t("earlierNotes.title", { count: view.earlierNotes.length })}</summary>
                <p className="mt-2 text-xs text-muted">{t("earlierNotes.hint")}</p>
                <ul className="mt-2 flex flex-col gap-3">
                  {view.earlierNotes.map((n) => (
                    <li key={n.question} className="flex flex-col gap-1" data-earlier-note>
                      <p className="text-sm font-medium">{n.question}</p>
                      <p className="whitespace-pre-wrap text-sm">{n.note}</p>
                      {n.practised && <p className="text-xs text-muted">{t("earlierNotes.practised")}</p>}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        </Card>
      )}
    </div>
  );
}
