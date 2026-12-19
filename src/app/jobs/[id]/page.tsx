import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { ArrowLeft, ExternalLink } from "lucide-react";
import { appContext } from "@/server/context";
import { findDuplicates, getJob, listAttachments } from "@/server/repo/jobs";
import { loadJobFit } from "@/server/jobs/fit";
import { canRetryIntake } from "@/server/jobs/intake";
import { jobTaskRefs } from "@/server/jobs/job-tasks";
import { getSourceSettings } from "@/server/repo/settings";
import { FindOnEmployerSite } from "@/components/jobs/find-on-employer";
import { applyCompanyReportProse, applyProse, getCachedReportTranslation, getCachedTranslation, missingGlosses } from "@/server/jobs/prose";
import { parseTaskError } from "@/server/errors";
import { simulatedForSync } from "@/server/ai/client";
import { placeLabel } from "@/shared/countries";
import { Alert, Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { SimpleTabs } from "@/components/ui/tabs";
import { PostingInput } from "@/components/jobs/posting-input";
import { JobProgress } from "@/components/jobs/job-progress";
import { FitReport } from "@/components/jobs/fit-report";
import { formatDate, PostingOverview } from "@/components/jobs/posting-overview";
import { DeleteJobButton, PostingTextEditor, ReadFullPostingButton, ReassessButton, RetryIntakeButton, TranslateReport } from "@/components/jobs/job-controls";
import { StatusSelect } from "@/components/pipeline/status-select";
import { JobHistory } from "@/components/pipeline/job-history";
import { jobHistory } from "@/server/pipeline/outcomes";
import { ChatPanel } from "@/components/jobs/chat-panel";
import { getJobConversation, listChatActions, listChatMessages } from "@/server/ai/chat/harness";
import { transcript } from "@/server/ai/chat/render";
import { EmployerReport } from "@/components/jobs/employer-report";
import { ResearchControls } from "@/components/jobs/research-controls";
import { getCompany, getLatestReport } from "@/server/research/company";
import { watchForCompany } from "@/server/watchlist/watchlist";
import { WatchEmployerButton } from "@/components/search/watchlist-controls";
import { coverLetterPanelData, cvWorkspaceData } from "@/server/cv/view";
import { CvWorkspace, ProceedButton } from "@/components/cv/cv-workspace";
import { CoverLetterPanel } from "@/components/cv/cover-letter-panel";
import { InterviewPrepPanel } from "@/components/interview/interview-prep-panel";
import { interviewPrepPanelData } from "@/server/interview/view";
import { PracticePanel } from "@/components/practice/practice-panel";
import { practicePanelData } from "@/server/practice/view";

import { AI_ERROR_CODES } from "@/shared/ai-errors";
import { resolveTaskModel, type Connection } from "@/shared/ai-settings";
const KNOWN_ERRORS = ["not_a_job_posting", "url_blocked", "interrupted", "missing_posting", "refusal", "budget", "invalid_output", "max_tokens", ...AI_ERROR_CODES];

export default async function JobPage({ params, searchParams }: PageProps<"/jobs/[id]">) {
  const { id } = await params;
  const query = await searchParams;
  const t = await getTranslations("job");
  const tErrors = await getTranslations("errors");
  const tEnum = await getTranslations("jobEnums");
  const locale = await getLocale();
  const { db, user, settings } = appContext();
  const job = getJob(db, user.id, Number(id));
  if (!job) notFound();
  const conversation = getJobConversation({ db, userId: user.id }, job.id);
  const chatItems = conversation ? transcript(listChatMessages({ db }, conversation.id), listChatActions({ db }, conversation.id)) : [];
  const report = job.companyId ? getLatestReport(db, job.companyId) : null;
  const agentEnabled = getSourceSettings(db, user.id).agent.enabled;
  const taskRefs = jobTaskRefs(db, user.id, job);
  const taskId = taskRefs.intake.active;
  const fit = loadJobFit(db, user.id, job);
  const attachments = listAttachments(db, job.id);
  const duplicates = findDuplicates(db, user.id, job);
  const error = parseTaskError(job.intakeError);
  const errorText = error.code && KNOWN_ERRORS.includes(error.code) ? tErrors(error.code) : error.message ? tErrors("generic", { message: error.message }) : null;

  // Prose in the reader's language (translated once, cached; demo translations only in demo mode).
  const demoTranslations = simulatedForSync({ db, userId: user.id, settings }, "translate");
  let assessment = fit?.assessment ?? null;
  let translating = false;
  if (fit?.assessment && fit.assessmentId) {
    const needs = fit.assessmentLanguage !== locale || missingGlosses(fit.analysis, fit.assessment, locale);
    if (needs) {
      const cached = getCachedTranslation(db, fit.assessmentId, locale, demoTranslations);
      if (cached) assessment = applyProse(fit.assessment, cached);
      else translating = true;
    }
  }

  // The employer report too, when it was written in another language.
  let employerReport = report?.report ?? null;
  let translatingEmployer = false;
  if (report && report.report.language !== locale) {
    const cached = getCachedReportTranslation(db, report.id, locale, demoTranslations);
    if (cached) employerReport = applyCompanyReportProse(report.report, cached);
    else translatingEmployer = true;
  }

  const company = job.companyId ? getCompany(db, user.id, job.companyId) : undefined;
  const watching = company ? watchForCompany(db, user.id, company) : undefined;
  const tWatch = await getTranslations("search.watch");
  const watchCard =
    company?.atsType && company.atsSlug && ["greenhouse", "lever", "ashby"].includes(company.atsType) ? (
      <Card>
        <CardHeader>
          <CardTitle>{tWatch("jobCardTitle")}</CardTitle>
          <CardDescription>{watching ? tWatch("jobCardWatching", { company: company.name }) : tWatch("jobCardDescription", { company: company.name })}</CardDescription>
        </CardHeader>
        {watching ? (
          <Link href="/search/watchlist" className="text-sm underline">
            {tWatch("manage")}
          </Link>
        ) : (
          <WatchEmployerButton jobId={job.id} />
        )}
      </Card>
    ) : null;
  const tCv = await getTranslations("cv");
  const selectedCv = typeof query.cv === "string" ? Number(query.cv) : undefined;
  const cv = cvWorkspaceData(db, user.id, job, fit, { selectedId: selectedCv, summaryLabel: tCv("where.summary") });
  const tLetter = await getTranslations("coverLetter");
  const letter = coverLetterPanelData(db, user.id, job, fit, { paragraphLabel: (number) => tLetter("paragraph", { number }) });
  const interviewPrep = interviewPrepPanelData(db, user.id, job, fit);
  const interviewWhen = interviewPrep.interview?.date ? formatDate(new Date(`${interviewPrep.interview.date}T00:00:00Z`), locale) : null;
  const practice = practicePanelData(db, user.id, job, fit);
  const proceeded = ["applying", "applied", "interviewing", "offer"].includes(job.status);
  const tabParam = typeof query.tab === "string" ? query.tab : null;

  const title = job.title ?? t("untitled");
  const where = [job.companyName, placeLabel(job.locationText ?? job.city, job.country, locale)].filter(Boolean).join(" · ");
  const processing = job.intakeStatus === "processing" || taskId !== null;

  const postingTab = (
    <div className="flex flex-col gap-4">
      {job.companyName && job.title && (agentEnabled || !job.descriptionIsFull) && (
        <Card>
          <CardHeader>
            <CardTitle>{t("findOnEmployer.title")}</CardTitle>
            <CardDescription>{t("findOnEmployer.description", { company: job.companyName })}</CardDescription>
          </CardHeader>
          <FindOnEmployerSite jobId={job.id} task={taskRefs.findEmployer} enabled={agentEnabled} />
        </Card>
      )}
      {fit && <PostingOverview analysis={fit.analysis} summary={assessment?.postingSummary ?? null} locale={locale} postedAt={job.postedAt} closesAt={job.closesAt} />}
      {attachments.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>{t("attachmentsTitle")}</CardTitle>
            <CardDescription>{t("attachmentsDescription")}</CardDescription>
          </CardHeader>
          <ul className="flex flex-wrap gap-3">
            {attachments.map((a) => (
              <li key={a.id}>
                <a href={`/api/jobs/${job.id}/attachments/${a.id}`} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-md border border-border">
                  {a.kind === "image" ? (
                    // eslint-disable-next-line @next/next/no-img-element -- local attachment
                    <img src={`/api/jobs/${job.id}/attachments/${a.id}`} alt={a.fileName ?? t("screenshot")} className="h-40 w-32 object-cover object-top" />
                  ) : (
                    <span className="flex h-40 w-32 items-center justify-center p-2 text-center text-xs break-all text-muted">{a.fileName}</span>
                  )}
                </a>
              </li>
            ))}
          </ul>
          {(job.intake?.illegible?.length ?? 0) > 0 && (
            <Alert className="mt-3">{t("illegible", { notes: job.intake!.illegible!.join("; ") })}</Alert>
          )}
        </Card>
      )}
      {job.description && (
        <Card>
          <CardHeader>
            <CardTitle>{t("postingTextTitle")}</CardTitle>
            <CardDescription>{attachments.length ? t("postingTextFromImages") : t("postingTextDescription")}</CardDescription>
          </CardHeader>
          <PostingTextEditor jobId={job.id} text={job.description} />
        </Card>
      )}
    </div>
  );

  return (
    <>
      <div>
        <Link href="/jobs" className="inline-flex items-center gap-1 text-sm text-muted hover:text-foreground">
          <ArrowLeft className="size-4" aria-hidden />
          {t("back")}
        </Link>
      </div>

      <header className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          {where && <p className="text-muted">{where}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {job.workplace && job.workplace !== "unknown" && <Badge tone="outline">{tEnum(`workplace.${job.workplace}`)}</Badge>}
          {job.employmentType && job.employmentType !== "unknown" && <Badge tone="outline">{tEnum(`employment.${job.employmentType}`)}</Badge>}
          <Badge tone="outline">{tEnum(`source.${job.source}`)}</Badge>
          {job.sourceUrl && (
            <Button asChild variant="ghost" size="sm">
              <a href={job.sourceUrl} target="_blank" rel="noreferrer">
                <ExternalLink className="size-3.5" aria-hidden />
                {t("openOriginal")}
              </a>
            </Button>
          )}
          {job.applyUrl && job.applyUrl !== job.sourceUrl && (
            <Button asChild variant="ghost" size="sm">
              <a href={job.applyUrl} target="_blank" rel="noreferrer">
                <ExternalLink className="size-3.5" aria-hidden />
                {t("openApply")}
              </a>
            </Button>
          )}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <StatusSelect jobId={job.id} status={job.status} />
            {!proceeded && cv.canTailor && job.intakeStatus === "ready" && <ProceedButton jobId={job.id} />}
          </div>
          <DeleteJobButton jobId={job.id} />
        </div>
      </header>

      {query.duplicate === "1" && <Alert tone="neutral">{t("alreadyAdded")}</Alert>}
      {duplicates.length > 0 && (
        <Alert tone="neutral">
          {t("possibleDuplicate")}{" "}
          {duplicates.map((d, i) => (
            <span key={d.id}>
              {i > 0 && ", "}
              <Link className="underline" href={`/jobs/${d.id}`}>
                {d.title ?? t("untitled")}
              </Link>
            </span>
          ))}
        </Alert>
      )}

      {processing && (
        <Card>
          <CardHeader>
            <CardTitle>{t("processingTitle")}</CardTitle>
            <CardDescription>{t("processingDescription")}</CardDescription>
          </CardHeader>
          {taskId ? <JobProgress taskId={taskId} /> : <p className="text-sm text-muted">{t("stage.queued")}</p>}
        </Card>
      )}

      {!processing && job.intakeStatus === "needs_content" && (
        <Card>
          <CardHeader>
            <CardTitle>{t("needsContentTitle")}</CardTitle>
            <CardDescription>{t(`needsContent.${job.intake?.reason ?? "fetch_failed"}`, { site: tEnum(`site.${job.intake?.site ?? "other"}`) })}</CardDescription>
          </CardHeader>
          <PostingInput jobId={job.id} autoFocus />
        </Card>
      )}

      {!processing && job.intakeStatus === "failed" && (
        <Card>
          <CardHeader>
            <CardTitle>{t("failedTitle")}</CardTitle>
          </CardHeader>
          {errorText && <Alert tone="danger" className="mb-4">{errorText}</Alert>}
          {canRetryIntake(job, attachments.length) && (
            <div className="mb-4">
              <RetryIntakeButton jobId={job.id} />
            </div>
          )}
          <PostingInput jobId={job.id} />
        </Card>
      )}

      {!processing && job.intakeStatus === "ready" && errorText && error.code !== "full_posting_unavailable" && <Alert tone="danger">{t("rerunFailed", { error: errorText })}</Alert>}

      {!processing && job.intakeStatus === "ready" && job.intake?.partial && (
        <Card data-provisional>
          <CardHeader>
            <CardTitle>
              {error.code === "full_posting_unavailable" ? t("fullPostingUnavailableTitle") : fit?.assessment ? t("provisionalTitle") : t("excerptTitle")}
            </CardTitle>
            <CardDescription>
              {error.code === "full_posting_unavailable"
                ? t(`needsContent.${job.intake?.reason ?? "fetch_failed"}`, { site: tEnum(`site.${job.intake?.site ?? "other"}`) })
                : fit?.assessment
                  ? t("provisionalDescription", { source: tEnum(`source.${job.source}`) })
                  : t("excerptDescription", { source: tEnum(`source.${job.source}`) })}
            </CardDescription>
          </CardHeader>
          <div className="flex flex-col gap-3">
            {job.sourceUrl && error.code !== "full_posting_unavailable" && (
              <div>
                <ReadFullPostingButton jobId={job.id} />
              </div>
            )}
            <details open={error.code === "full_posting_unavailable"}>
              <summary className="cursor-pointer text-sm text-muted">{t("pasteFullPosting")}</summary>
              <div className="mt-3">
                <PostingInput jobId={job.id} />
              </div>
            </details>
          </div>
        </Card>
      )}

      {!processing && job.intakeStatus === "ready" && fit && (
        <>
          {!fit.hasProfile && (
            <Alert tone="neutral">
              {t("needsProfile")}{" "}
              <Link href="/profile" className="underline">
                {t("needsProfileLink")}
              </Link>
            </Alert>
          )}
          {fit.hasProfile && !fit.assessment && (
            <Alert tone="neutral" className="flex flex-wrap items-center justify-between gap-3">
              {t("notAssessed")}
              <ReassessButton jobId={job.id} label={t("assessNow")} task={taskRefs.intake} />
            </Alert>
          )}
          {fit.profileStale && (
            <Alert className="flex flex-wrap items-center justify-between gap-3">
              {t("profileChanged")}
              <ReassessButton jobId={job.id} label={t("reassess")} task={taskRefs.intake} />
            </Alert>
          )}
          {translating && <TranslateReport jobId={job.id} />}
          {job.status === "interviewing" && !interviewPrep.doc && interviewPrep.canWrite && tabParam !== "interview" && (
            <Alert tone="neutral" data-prepare-interview>
              {interviewWhen ? t("prepareInterviewOn", { date: interviewWhen }) : t("prepareInterview")}{" "}
              <Link href={`/jobs/${job.id}?tab=interview`} className="underline">
                {t("prepareInterviewLink")}
              </Link>
            </Alert>
          )}
          <SimpleTabs
            key={tabParam ?? ""}
            defaultValue={tabParam && ["fit", "posting", "employer", "chat", "cv", "letter", "interview", "practice", "history"].includes(tabParam) ? tabParam : fit.score && assessment ? "fit" : "posting"}
            tabs={[
              ...(fit.score && assessment
                ? [
                    {
                      value: "fit",
                      label: t("tabFit"),
                      content: <FitReport jobId={job.id} locale={locale} analysis={fit.analysis} assessment={assessment} score={fit.score} answers={job.answers ?? {}} />,
                    },
                  ]
                : []),
              { value: "posting", label: t("tabPosting"), content: postingTab },
              {
                value: "employer",
                label: t("tabEmployer"),
                content: (
                  <div className="flex flex-col gap-4">
                    {!report && (
                      <Card>
                        <CardHeader>
                          <CardTitle>{t("employerTitle", { company: job.companyName ?? t("untitled") })}</CardTitle>
                          <CardDescription>{t("employerDescription")}</CardDescription>
                        </CardHeader>
                        <ResearchControls jobId={job.id} task={taskRefs.research} hasReport={false} connection={resolveTaskModel(settings, "companyResearch").connection} />
                      </Card>
                    )}
                    {report && employerReport && (
                      <>
                        {translatingEmployer && <TranslateReport jobId={job.id} what="employer" />}
                        <EmployerReport report={employerReport} companyName={job.companyName ?? ""} stale={report.stale} simulated={report.simulated} />
                        <ResearchControls key={report.id} jobId={job.id} task={taskRefs.research} hasReport connection={resolveTaskModel(settings, "companyResearch").connection} />
                      </>
                    )}
                    {watchCard}
                  </div>
                ),
              },
              {
                value: "chat",
                label: t("tabChat"),
                content: (
                  <Card>
                    <CardHeader>
                      <CardTitle>{t("chatTitle")}</CardTitle>
                      <CardDescription>{fit && !fit.hasProfile ? t("chatDescriptionNoProfile") : t("chatDescription")}</CardDescription>
                    </CardHeader>
                    <ChatPanel
                      scope={{ kind: "job", jobId: job.id, canRehearse: !!interviewPrep.doc }}
                      items={chatItems}
                      hasConversation={!!conversation}
                      provider={conversation ? (conversation.provider as Connection) : null}
                      activeConnection={resolveTaskModel(settings, "chat").connection}
                      hasProfile={fit?.hasProfile ?? true}
                    />
                  </Card>
                ),
              },
              {
                value: "cv",
                label: t("tabCv"),
                content: (
                  <CvWorkspace
                    key={`${cv.doc?.id ?? "none"}:${taskRefs.tailoring.active ?? ""}`}
                    jobId={job.id}
                    proceeded={proceeded}
                    canTailor={cv.canTailor}
                    task={taskRefs.tailoring}
                    doc={cv.doc}
                    versions={cv.versions}
                    previewHtml={cv.previewHtml}
                    doNotClaim={cv.doNotClaim}
                  />
                ),
              },
              {
                value: "letter",
                label: t("tabLetter"),
                content: <CoverLetterPanel key={`${letter.doc?.id ?? "none"}:${taskRefs.coverLetter.active ?? ""}`} jobId={job.id} task={taskRefs.coverLetter} view={letter} />,
              },
              {
                value: "interview",
                label: t("tabInterview"),
                content: (
                  <InterviewPrepPanel
                    key={`${interviewPrep.doc?.id ?? "none"}:${taskRefs.interviewPrep.active ?? ""}`}
                    jobId={job.id}
                    task={taskRefs.interviewPrep}
                    view={interviewPrep}
                  />
                ),
              },
              {
                value: "practice",
                label: t("tabPractice"),
                content: <PracticePanel key={`${practice.doc?.id ?? "none"}:${taskRefs.practice.active ?? ""}`} jobId={job.id} task={taskRefs.practice} view={practice} />,
              },
              {
                value: "history",
                label: t("tabHistory"),
                content: (
                  <JobHistory
                    entries={jobHistory(db, job.id)}
                    notes={job.notes}
                    requirementQuotes={Object.fromEntries(fit.analysis.requirements.map((r) => [r.id, r.postingQuote]))}
                    locale={locale}
                  />
                ),
              },
            ]}
          />
        </>
      )}
    </>
  );
}
