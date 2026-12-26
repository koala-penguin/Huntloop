import { sql } from "drizzle-orm";
import { index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

const createdAt = () =>
  integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch('subsec') * 1000)`);

export const users = sqliteTable("users", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  locale: text("locale").notNull().default("en"),
  /** Language the AI writes explanations in; null = follow the UI language. */
  aiLanguage: text("ai_language"),
  createdAt: createdAt(),
});

export const appSettings = sqliteTable("app_settings", {
  userId: integer("user_id")
    .notNull()
    .references(() => users.id),
  key: text("key").notNull(),
  value: text("value", { mode: "json" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
}, (t) => [primaryKey({ columns: [t.userId, t.key] })]);

export const usageLog = sqliteTable(
  "usage_log",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id),
    task: text("task").notNull(),
    model: text("model").notNull(),
    servedModel: text("served_model"),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    cacheReadTokens: integer("cache_read_tokens").notNull().default(0),
    cacheWriteTokens: integer("cache_write_tokens").notNull().default(0),
    webSearches: integer("web_searches").notNull().default(0),
    costUsd: real("cost_usd").notNull().default(0),
    simulated: integer("simulated", { mode: "boolean" }).notNull().default(false),
    /** "api" (billed per token) or "claude_code" (the user's Claude subscription; cost is the API-equivalent, not billed). */
    via: text("via").notNull().default("api"),
    createdAt: createdAt(),
  },
  (t) => [index("usage_log_created").on(t.createdAt)],
);

export const tasks = sqliteTable(
  "tasks",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id),
    kind: text("kind").notNull(),
    /** queued | running | needs_user_action | succeeded | failed | cancelled */
    status: text("status").notNull().default("queued"),
    payload: text("payload", { mode: "json" }).$type<unknown>(),
    progress: text("progress", { mode: "json" }).$type<unknown>(),
    result: text("result", { mode: "json" }).$type<unknown>(),
    error: text("error"),
    attempts: integer("attempts").notNull().default(0),
    parentId: integer("parent_id"),
    /** The user's answer while the task waits for them (needs_user_action): continue | skip. */
    userAction: text("user_action"),
    heartbeatAt: integer("heartbeat_at", { mode: "timestamp_ms" }),
    startedAt: integer("started_at", { mode: "timestamp_ms" }),
    finishedAt: integer("finished_at", { mode: "timestamp_ms" }),
    createdAt: createdAt(),
  },
  // tasks_user_kind: a job page looks up its newest task of each kind (src/server/jobs/job-tasks.ts).
  (t) => [index("tasks_status").on(t.status, t.createdAt), index("tasks_user_kind").on(t.userId, t.kind)],
);

export type TaskRow = typeof tasks.$inferSelect;

/** Append-only: every edit or new CV creates a new version, so analyses stay tied to what they saw. */
export const profileVersions = sqliteTable(
  "profile_versions",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id),
    version: integer("version").notNull(),
    cvFileName: text("cv_file_name"),
    cvFilePath: text("cv_file_path"),
    /** Canonical CV text — every evidence quote is checked against it. */
    cvText: text("cv_text").notNull(),
    data: text("data", { mode: "json" }).notNull(),
    /** Written by the demo simulator (true), a real model (false), or before this was recorded (null = unknown). */
    simulated: integer("simulated", { mode: "boolean" }),
    createdAt: createdAt(),
  },
  (t) => [index("profile_versions_user_version").on(t.userId, t.version)],
);

export const preferences = sqliteTable("preferences", {
  userId: integer("user_id")
    .primaryKey()
    .references(() => users.id),
  data: text("data", { mode: "json" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
});

export const companies = sqliteTable(
  "companies",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id),
    name: text("name").notNull(),
    normalizedName: text("normalized_name").notNull(),
    domain: text("domain"),
    atsType: text("ats_type"),
    atsSlug: text("ats_slug"),
    country: text("country"),
    createdAt: createdAt(),
  },
  (t) => [index("companies_user_name").on(t.userId, t.normalizedName)],
);

export interface JobIntake {
  hints?: Record<string, string | null>;
  /** The text may contain page noise around the posting (pastes, readable-text extraction). */
  noisy?: boolean;
  /** Why the app couldn't read the posting itself (needs_content). */
  reason?: string;
  site?: string | null;
  illegible?: string[];
  /** The text is only a snippet (e.g. from a search API), so the analysis is provisional. */
  partial?: boolean;
  /** The uploaded screenshots/PDFs have been transcribed into rawText (a retry needn't read them again). */
  transcribed?: boolean;
}

export const jobs = sqliteTable(
  "jobs",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id),
    companyId: integer("company_id").references(() => companies.id),
    source: text("source").notNull(),
    sourceUrl: text("source_url"),
    applyUrl: text("apply_url"),
    title: text("title"),
    companyName: text("company_name"),
    locationText: text("location_text"),
    city: text("city"),
    country: text("country"),
    workplace: text("workplace"),
    employmentType: text("employment_type"),
    postedAt: integer("posted_at", { mode: "timestamp_ms" }),
    closesAt: integer("closes_at", { mode: "timestamp_ms" }),
    /** Raw input before cleaning (paste, fetched page text). */
    rawText: text("raw_text"),
    /** Canonical posting text — every posting quote is checked against it. */
    description: text("description"),
    descriptionIsFull: integer("description_is_full", { mode: "boolean" }).notNull().default(true),
    descriptionHash: text("description_hash"),
    /** processing | needs_content | ready | failed */
    intakeStatus: text("intake_status").notNull().default("processing"),
    intakeError: text("intake_error"),
    /** How the content was obtained: structured hints, noise flag, why more content is needed. */
    intake: text("intake", { mode: "json" }).$type<JobIntake>(),
    analysisId: integer("analysis_id"),
    assessmentId: integer("assessment_id"),
    /** User answers to Yes/No questions: { [requirementId]: "yes" | "no" } */
    answers: text("answers", { mode: "json" }).$type<Record<string, "yes" | "no">>(),
    status: text("status").notNull().default("new"),
    score: real("score"),
    tier: text("tier"),
    eligibility: text("eligibility"),
    confidence: text("confidence"),
    scoreData: text("score_data", { mode: "json" }),
    notes: text("notes"),
    dedupeKey: text("dedupe_key"),
    /** When the user applied (from the outcome they recorded, else when the status became "applied"). */
    appliedAt: integer("applied_at", { mode: "timestamp_ms" }),
    /** When the pipeline status last changed — for "days in this stage" and follow-up nudges. */
    statusChangedAt: integer("status_changed_at", { mode: "timestamp_ms" }),
    createdAt: createdAt(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }),
  },
  (t) => [index("jobs_user_status").on(t.userId, t.status), index("jobs_user_dedupe").on(t.userId, t.dedupeKey)],
);
export type JobRow = typeof jobs.$inferSelect;

/**
 * Jobs the user deleted, remembered so searches and "Assess matches" don't bring them back.
 * Matched by the listing's canonical link (jobs.source_url) only: a repost gets a new link and
 * shows again, as does the same job cross-posted on another site. Importing the link by hand
 * clears the entry (the user asked for it again). Title and company are kept for display.
 */
export const dismissedJobs = sqliteTable(
  "dismissed_jobs",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id),
    sourceUrl: text("source_url").notNull(),
    title: text("title"),
    companyName: text("company_name"),
    deletedAt: integer("deleted_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch('subsec') * 1000)`),
  },
  (t) => [index("dismissed_jobs_user_source_url").on(t.userId, t.sourceUrl)],
);
export type DismissedJobRow = typeof dismissedJobs.$inferSelect;

export const jobAttachments = sqliteTable("job_attachments", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  jobId: integer("job_id")
    .notNull()
    .references(() => jobs.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(),
  path: text("path").notNull(),
  mime: text("mime").notNull(),
  fileName: text("file_name"),
  sort: integer("sort").notNull().default(0),
  createdAt: createdAt(),
});

export const jobEvents = sqliteTable(
  "job_events",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    jobId: integer("job_id")
      .notNull()
      .references(() => jobs.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    fromValue: text("from_value"),
    toValue: text("to_value"),
    note: text("note"),
    /** Structured details, e.g. the outcome recorded with a status change and the tier at that moment. */
    data: text("data", { mode: "json" }),
    createdAt: createdAt(),
  },
  (t) => [index("job_events_job").on(t.jobId)],
);

/** Profile-independent posting analysis, cached by posting text hash + prompt version + model. */
export const postingAnalyses = sqliteTable(
  "posting_analyses",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    textHash: text("text_hash").notNull(),
    promptVersion: integer("prompt_version").notNull(),
    model: text("model").notNull(),
    effort: text("effort").notNull(),
    data: text("data", { mode: "json" }).notNull(),
    /** Written by the demo simulator (true), a real model (false), or before this was recorded (null = unknown). */
    simulated: integer("simulated", { mode: "boolean" }),
    createdAt: createdAt(),
  },
  (t) => [index("posting_analyses_key").on(t.textHash, t.promptVersion, t.model)],
);

/**
 * Profile × posting assessment, cached by analysis + profile content hash + prompt version + model + effort.
 * The hash covers only what the assessment reads (CV text, experience, skills, facts…), so answering a
 * work-rights question creates a new profile version without invalidating assessments.
 */
export const assessments = sqliteTable(
  "assessments",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    analysisId: integer("analysis_id")
      .notNull()
      .references(() => postingAnalyses.id),
    profileVersion: integer("profile_version").notNull(),
    profileHash: text("profile_hash").notNull(),
    promptVersion: integer("prompt_version").notNull(),
    model: text("model").notNull(),
    effort: text("effort").notNull(),
    kind: text("kind").notNull().default("deep"),
    language: text("language").notNull(),
    data: text("data", { mode: "json" }).notNull(),
    /** Written by the demo simulator (true), a real model (false), or before this was recorded (null = unknown). */
    simulated: integer("simulated", { mode: "boolean" }),
    createdAt: createdAt(),
  },
  (t) => [index("assessments_key").on(t.analysisId, t.profileHash, t.promptVersion, t.model, t.effort, t.kind)],
);

/** AI-written prose translated into another language (owner = e.g. an assessment). */
export const aiTexts = sqliteTable(
  "ai_texts",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    ownerType: text("owner_type").notNull(),
    ownerId: integer("owner_id").notNull(),
    lang: text("lang").notNull(),
    data: text("data", { mode: "json" }).notNull(),
    /** Written by the demo simulator (true), a real model (false), or before this was recorded (null = unknown). */
    simulated: integer("simulated", { mode: "boolean" }),
    createdAt: createdAt(),
  },
  (t) => [index("ai_texts_owner").on(t.ownerType, t.ownerId, t.lang)],
);

/**
 * A chat about one job. Its system prompt, tools, model and effort are frozen at creation so every
 * request is a strict extension of the previous one (prompt caching, preserved thinking).
 */
export const conversations = sqliteTable(
  "conversations",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id),
    jobId: integer("job_id").references(() => jobs.id, { onDelete: "cascade" }),
    kind: text("kind").notNull().default("job"),
    model: text("model").notNull(),
    effort: text("effort").notNull(),
    toolsetVersion: integer("toolset_version").notNull(),
    system: text("system").notNull(),
    /** Tool definitions as first sent (part of the cached prefix). */
    tools: text("tools", { mode: "json" }).notNull(),
    /** Snapshot of the job state last told to the model; a change is sent as a context update. */
    stateDigest: text("state_digest"),
    /** "api" or "subscription" (Claude Code CLI); frozen like the model. */
    provider: text("provider").notNull().default("api"),
    /** The Claude Code session holding this thread (subscription threads). */
    providerSession: text("provider_session"),
    createdAt: createdAt(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }),
  },
  (t) => [index("conversations_job").on(t.userId, t.jobId)],
);
export type ConversationRow = typeof conversations.$inferSelect;

/** Messages exactly as sent to / received from the API (content blocks verbatim, in order). */
export const chatMessages = sqliteTable(
  "chat_messages",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    conversationId: integer("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    seq: integer("seq").notNull(),
    role: text("role").notNull(),
    /** context | user | tool_results | assistant */
    kind: text("kind").notNull(),
    content: text("content", { mode: "json" }).notNull(),
    /** What the user typed (user rows), for display. */
    text: text("text"),
    stopReason: text("stop_reason"),
    servedModel: text("served_model"),
    usage: text("usage", { mode: "json" }),
    createdAt: createdAt(),
  },
  (t) => [index("chat_messages_conversation").on(t.conversationId, t.seq)],
);
export type ChatMessageRow = typeof chatMessages.$inferSelect;

/** Things the AI proposed that only the user's click can apply (profile facts, proceeding). */
export const chatActions = sqliteTable("chat_actions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  conversationId: integer("conversation_id")
    .notNull()
    .references(() => conversations.id, { onDelete: "cascade" }),
  messageId: integer("message_id"),
  toolUseId: text("tool_use_id").notNull(),
  kind: text("kind").notNull(),
  payload: text("payload", { mode: "json" }).notNull(),
  /** pending | accepted | dismissed */
  status: text("status").notNull().default("pending"),
  createdAt: createdAt(),
  resolvedAt: integer("resolved_at", { mode: "timestamp_ms" }),
});
export type ChatActionRow = typeof chatActions.$inferSelect;

/** Employer research, shared by every job at the company and reused until it expires (30 days). */
export const companyReports = sqliteTable(
  "company_reports",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    companyId: integer("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    language: text("language").notNull(),
    model: text("model").notNull(),
    data: text("data", { mode: "json" }).notNull(),
    /** Written by the demo simulator (true), a real model (false), or before this was recorded (null = unknown). */
    simulated: integer("simulated", { mode: "boolean" }),
    createdAt: createdAt(),
    expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [index("company_reports_company").on(t.companyId)],
);

/** A job search: the user's words, the filters used, and when it last ran. */
export const searches = sqliteTable("searches", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id),
  query: text("query").notNull(),
  /** null until parse-search has turned the query into filters. */
  filters: text("filters", { mode: "json" }),
  sources: text("sources", { mode: "json" }).$type<string[]>().notNull(),
  lastRunAt: integer("last_run_at", { mode: "timestamp_ms" }),
  lastSummary: text("last_summary", { mode: "json" }),
  /** Saved searches are kept in their own list, with a name and an optional daily check. */
  saved: integer("saved", { mode: "boolean" }).notNull().default(false),
  name: text("name"),
  /** "off" | "daily" — daily checks use API sources only (never the browser). */
  schedule: text("schedule").notNull().default("off"),
  nextRunAt: integer("next_run_at", { mode: "timestamp_ms" }),
  /** Why the last scheduled check didn't run, e.g. "budget". */
  scheduleNote: text("schedule_note"),
  createdAt: createdAt(),
});
export type SearchRow = typeof searches.$inferSelect;

/** Each time a source showed a job (per search run), for "new since last run" and attribution. */
export const jobSightings = sqliteTable(
  "job_sightings",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    jobId: integer("job_id")
      .notNull()
      .references(() => jobs.id, { onDelete: "cascade" }),
    searchId: integer("search_id").references(() => searches.id, { onDelete: "cascade" }),
    taskId: integer("task_id"),
    source: text("source").notNull(),
    sourceId: text("source_id"),
    url: text("url"),
    rank: integer("rank"),
    seenAt: createdAt(),
  },
  (t) => [index("job_sightings_search").on(t.searchId, t.taskId), index("job_sightings_job").on(t.jobId)],
);

/** Calls to rate-limited job APIs (Adzuna: 25/min, 250/day, 2,500/month). */
export const sourceCalls = sqliteTable(
  "source_calls",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    source: text("source").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("source_calls_source").on(t.source, t.createdAt)],
);

/**
 * Tailored CVs (per job), LinkedIn profile drafts and base CVs (jobId null). Each generation or revision is a
 * new version; flags are recomputed after every user edit, and exports are rendered on demand.
 */
export const cvDocuments = sqliteTable(
  "cv_documents",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id),
    jobId: integer("job_id").references(() => jobs.id, { onDelete: "cascade" }),
    /** "cv" | "linkedin" | "base" (the base CV from the CV-builder session; jobId null) | "cover_letter" | "interview_prep" | "practice" */
    kind: text("kind").notNull(),
    version: integer("version").notNull(),
    profileVersion: integer("profile_version").notNull(),
    profileHash: text("profile_hash").notNull(),
    analysisId: integer("analysis_id"),
    language: text("language").notNull(),
    market: text("market"),
    model: text("model").notNull(),
    promptVersion: integer("prompt_version").notNull(),
    plan: text("plan", { mode: "json" }),
    content: text("content", { mode: "json" }).notNull(),
    flags: text("flags", { mode: "json" }).notNull(),
    checks: text("checks", { mode: "json" }),
    edits: text("edits", { mode: "json" }).notNull().default(sql`'[]'`),
    /** Written by the demo simulator (true), a real model (false), or before this was recorded (null = unknown). */
    simulated: integer("simulated", { mode: "boolean" }),
    createdAt: createdAt(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch('subsec') * 1000)`),
  },
  (t) => [index("cv_documents_owner").on(t.userId, t.kind, t.jobId, t.version)],
);

/**
 * The user's own practice notes on a likely interview question, keyed by the question's text so they
 * survive preparing again. Never checked, never sent to a model, never fed into the profile.
 */
export const interviewNotes = sqliteTable(
  "interview_notes",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id),
    jobId: integer("job_id")
      .notNull()
      .references(() => jobs.id, { onDelete: "cascade" }),
    /** The question's text, lower-cased with punctuation and spacing squeezed out. */
    questionKey: text("question_key").notNull(),
    note: text("note").notNull().default(""),
    practised: integer("practised", { mode: "boolean" }).notNull().default(false),
    createdAt: createdAt(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch('subsec') * 1000)`),
  },
  (t) => [uniqueIndex("interview_notes_question").on(t.userId, t.jobId, t.questionKey)],
);

/** Employers whose own job boards (Greenhouse, Lever, Ashby) the user watches for new openings. */
export const watchedBoards = sqliteTable(
  "watched_boards",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id),
    companyId: integer("company_id").references(() => companies.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    /** greenhouse | lever | ashby */
    atsType: text("ats_type").notNull(),
    board: text("board").notNull(),
    eu: integer("eu", { mode: "boolean" }).notNull().default(false),
    /** Check once a day while Huntloop is running (free API calls; no AI). */
    autoCheck: integer("auto_check", { mode: "boolean" }).notNull().default(true),
    lastCheckedAt: integer("last_checked_at", { mode: "timestamp_ms" }),
    nextCheckAt: integer("next_check_at", { mode: "timestamp_ms" }),
    lastError: text("last_error"),
    createdAt: createdAt(),
  },
  (t) => [index("watched_boards_user").on(t.userId)],
);
export type WatchedBoardRow = typeof watchedBoards.$inferSelect;

/** Roles seen on a watched board. Matching is code-only; importing one makes it a Huntloop job. */
export const boardOpenings = sqliteTable(
  "board_openings",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    watchId: integer("watch_id")
      .notNull()
      .references(() => watchedBoards.id, { onDelete: "cascade" }),
    externalId: text("external_id").notNull(),
    title: text("title").notNull(),
    location: text("location"),
    department: text("department"),
    url: text("url").notNull(),
    atsUrl: text("ats_url").notNull(),
    postedAt: integer("posted_at", { mode: "timestamp_ms" }),
    firstSeenAt: integer("first_seen_at", { mode: "timestamp_ms" }).notNull(),
    lastSeenAt: integer("last_seen_at", { mode: "timestamp_ms" }).notNull(),
    /** Set when the role disappears from the board. */
    closedAt: integer("closed_at", { mode: "timestamp_ms" }),
    /** Passes the code checks against the user's preferences (title, place, age, exclusions). */
    matched: integer("matched", { mode: "boolean" }).notNull().default(false),
    matchScore: real("match_score"),
    matchReason: text("match_reason"),
    jobId: integer("job_id").references(() => jobs.id, { onDelete: "set null" }),
  },
  (t) => [uniqueIndex("board_openings_external").on(t.watchId, t.externalId)],
);
export type BoardOpeningRow = typeof boardOpenings.$inferSelect;

/**
 * The guided CV builder: one CV-builder session per run. Form answers live in `form`; chat answers in
 * cv_builder_answers. Generating saves a profile version and a base CV (cv_documents kind "base").
 */
export const cvBuilders = sqliteTable(
  "cv_builders",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id),
    /** in_progress | completed | abandoned */
    status: text("status").notNull().default("in_progress"),
    /** full | quick */
    depth: text("depth").notNull().default("full"),
    personas: text("personas", { mode: "json" }).$type<string[]>().notNull().default(sql`'[]'`),
    targetCountry: text("target_country"),
    language: text("language").notNull().default("en"),
    /** The stage the user is on (CV_BUILDER_STAGES). */
    stage: text("stage").notNull().default("setup"),
    /** Per stage (and "role:<exp-N>"): pending | done | skipped. */
    stages: text("stages", { mode: "json" }).$type<Record<string, string>>().notNull().default(sql`'{}'`),
    /** The form stages' data (cvBuilderFormSchema). */
    form: text("form", { mode: "json" }).notNull().default(sql`'{}'`),
    /** Set once generated: the profile version and base CV it produced. */
    profileVersion: integer("profile_version"),
    baseDocId: integer("base_doc_id"),
    createdAt: createdAt(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch('subsec') * 1000)`),
    completedAt: integer("completed_at", { mode: "timestamp_ms" }),
  },
  (t) => [index("cv_builders_user_status").on(t.userId, t.status)],
);
export type CvBuilderRow = typeof cvBuilders.$inferSelect;

/** Which CV-builder session, stage and role a chat conversation (kind "cv_builder") belongs to. */
export const cvBuilderConversations = sqliteTable(
  "cv_builder_conversations",
  {
    conversationId: integer("conversation_id")
      .primaryKey()
      .references(() => conversations.id, { onDelete: "cascade" }),
    cvBuilderId: integer("cv_builder_id")
      .notNull()
      .references(() => cvBuilders.id, { onDelete: "cascade" }),
    stage: text("stage").notNull(),
    /** The role ("exp-N") a role_deep conversation is about; null otherwise. */
    experienceRef: text("experience_ref"),
  },
  (t) => [index("cv_builder_conversations_builder").on(t.cvBuilderId)],
);
export type CvBuilderConversationRow = typeof cvBuilderConversations.$inferSelect;

/**
 * What the CV-builder session recorded: the candidate's own words, verbatim. Chat answers point at the
 * assistant message that recorded them, so a rolled-back turn takes its answers with it.
 */
export const cvBuilderAnswers = sqliteTable(
  "cv_builder_answers",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    cvBuilderId: integer("cv_builder_id")
      .notNull()
      .references(() => cvBuilders.id, { onDelete: "cascade" }),
    stage: text("stage").notNull(),
    /** scope | responsibility | achievement | tool | skill | context | gap | extra | other */
    topic: text("topic").notNull(),
    /** The role ("exp-N") the answer is about; null = a fact about the candidate. */
    experienceRef: text("experience_ref"),
    /** The question as asked (display only). */
    question: text("question").notNull().default(""),
    /** The candidate's words, exactly as typed. */
    quote: text("quote").notNull(),
    /** The user-accepted revision of `quote` (their claim once accepted); null = use quote verbatim. */
    polished: text("polished"),
    /** Never used for the profile or CV. */
    private: integer("private", { mode: "boolean" }).notNull().default(false),
    /** chat | user_edit | form */
    origin: text("origin").notNull(),
    messageId: integer("message_id").references(() => chatMessages.id, { onDelete: "cascade" }),
    /** The answer that replaced this one (an edit). */
    supersededBy: integer("superseded_by"),
    createdAt: createdAt(),
  },
  (t) => [index("cv_builder_answers_builder").on(t.cvBuilderId)],
);
export type CvBuilderAnswerRow = typeof cvBuilderAnswers.$inferSelect;
