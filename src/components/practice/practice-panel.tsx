"use client";

import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { Download, Loader2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/badge";
import { DemoOutputBadge } from "@/components/ui/demo-output-badge";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useTask } from "@/components/tasks/use-task";
import { useJobTask } from "@/components/tasks/use-job-task";
import { TaskErrorAlert, taskStopped } from "@/components/tasks/task-error";
import { generatePracticeAction } from "@/app/cv/actions";
import type { TaskRef } from "@/shared/job-tasks";
import type { PracticeView } from "@/server/practice/view";
import { InterviewNote } from "@/components/interview/interview-note";
import { DeleteVersion } from "@/components/interview/delete-version";
import { EarlierNotes } from "@/components/interview/earlier-notes";

const KNOWN_START_ERRORS = ["not_found", "not_analyzed", "invalid"];

/** A job's practice for technical tests: questions on the posting's skills, with worked answers hidden until asked. */
export function PracticePanel({ jobId, task, view }: { jobId: number; task: TaskRef; view: PracticeView }) {
  const t = useTranslations("practice");
  const tErrors = useTranslations("errors");
  const router = useRouter();
  const [taskId, setTaskId] = useJobTask(jobId, "practice", task);
  const followed = useTask(taskId);
  const writing = taskId !== null && !taskStopped(followed);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const { doc } = view;

  useEffect(() => {
    if (followed?.status === "succeeded") router.refresh();
  }, [followed?.status, router]);

  return (
    <div className="flex flex-col gap-4" data-practice>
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
                    const result = await generatePracticeAction(jobId);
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
            <p className="text-sm text-muted">{t("needsAnalysis")}</p>
          )}
          {writing && (
            <p className="flex items-center gap-2 text-sm text-muted" role="status" aria-live="polite">
              <Loader2 className="size-4 animate-spin" aria-hidden />
              {t("writing")}
            </p>
          )}
          {taskStopped(followed) && <TaskErrorAlert task={followed} />}
          {error && <Alert tone="danger">{KNOWN_START_ERRORS.includes(error) ? tErrors(error) : tErrors("generic", { message: error })}</Alert>}
          {doc && view.unpractised.length > 0 && <Alert>{t("unpractised", { terms: view.unpractised.join(", ") })}</Alert>}
        </div>
      </Card>

      {doc && (
        <Card data-practice-questions>
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-medium">{t("listTitle", { version: doc.version, count: view.questions.length })}</h3>
              <Button asChild size="sm" variant="secondary">
                <a href={`/api/jobs/${jobId}/practice/export`} download>
                  <Download className="size-3.5" aria-hidden />
                  {t("download")}
                </a>
              </Button>
            </div>
            <p className="text-xs text-muted">{t("listHint")}</p>
            <div>
              <DeleteVersion kind="practice" jobId={jobId} id={doc.id} version={doc.version} />
            </div>
            <p className="text-xs text-muted" data-tried-count>
              {t("triedCount", { tried: view.tried, count: view.questions.length })}
            </p>
            <ol className="flex flex-col gap-4">
              {view.questions.map((q, i) => (
                <li key={q.id} data-practice-question={q.id} className="flex flex-col gap-2">
                  <p className="text-xs text-muted">
                    <span className="font-medium">{t(`level.${q.level}`)}</span>
                    {` · ${t(`format.${q.format}`)}`}
                    {q.skills.length > 0 && ` · ${q.skills.join(", ")}`}
                  </p>
                  <p className="whitespace-pre-wrap text-sm font-medium" lang={doc.language}>
                    {`${i + 1}. ${q.question}`}
                  </p>
                  <InterviewNote key={`${q.question}:${q.attempt}:${q.tried}`} kind="practice" jobId={jobId} question={q.question} note={q.attempt} practised={q.tried} />
                  <details className="rounded-md border border-border p-3 text-sm">
                    <summary className="cursor-pointer text-xs font-medium">{t("showAnswer")}</summary>
                    <div className="mt-2 flex flex-col gap-2" lang={doc.language}>
                      <p className="whitespace-pre-wrap">{q.workedAnswer}</p>
                      {q.keyPoints.length > 0 && (
                        <>
                          <p className="text-xs font-medium text-muted">{t("keyPoints")}</p>
                          <ul className="list-disc pl-5 text-xs">
                            {q.keyPoints.map((k) => (
                              <li key={k}>{k}</li>
                            ))}
                          </ul>
                        </>
                      )}
                    </div>
                  </details>
                </li>
              ))}
            </ol>
            <EarlierNotes
              items={view.earlierAttempts.map((n) => ({ question: n.question, note: n.attempt, done: n.tried }))}
              title={t("earlierAttempts.title", { count: view.earlierAttempts.length })}
              hint={t("earlierAttempts.hint")}
              doneLabel={t("earlierAttempts.tried")}
            />
          </div>
        </Card>
      )}
    </div>
  );
}
