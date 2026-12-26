# Contributing

Thanks for helping out. Here's what you need to know before opening a pull request.

## Setup

```bash
npm install
cp env.example .env.local
npm run dev   # http://127.0.0.1:3000
```

You don't need an API key. Without one the app runs in demo mode with simulated AI answers, and that's also what the
tests use.

## Before you push

```bash
npm run lint && npm run typecheck && npm test
npm run test:e2e   # if you changed anything in the UI (needs `npm run build` first)
```

The browser tests run in Chromium and, for an iPhone profile, in WebKit. Install both browsers once with
`npx playwright install chromium webkit`.

CI runs the same checks on every pull request.

CI runs in UTC, but people use Huntloop everywhere. If you touched dates, run the unit tests in a zone far from UTC
too, for example `TZ=Pacific/Auckland npm test` and `TZ=America/Los_Angeles npm test`. Show a moment (when you
applied, when a search ran) with `formatLocalDate`; keep `formatDate` for calendar dates stored as UTC midnight. For today's date in a prompt or a note, use `localDay()`, never `toISOString().slice(0, 10)`.

## How the code is organised

The conventions people trip over most:

- Every piece of text in the UI lives in both `messages/en.json` and `messages/ko.json`, with the same keys. The linter
  rejects hard-coded strings.
- Claude is only called through `src/server/ai/client.ts`.
- Every AI task needs a demo-mode generator in `src/server/ai/fake/`, so the app and the tests work without a key.
  A new task also goes in `AI_TASKS` and `DEFAULT_TASK_EFFORT` (`src/shared/ai-settings.ts`), gets a name and description
  under `aiTasks` in both message files, and its output schema is listed in `tests/unit/schema-limits.test.ts`.
  `tests/unit/ai-task-wiring.test.ts` fails if one of these is missing.
- Database changes go in `src/server/db/schema.ts`, followed by `npm run db:generate`.

## Lines we don't cross

These matter more than any code style. Pull requests that cross them won't be merged.

- **Job sites.** Huntloop reads SEEK, LinkedIn and other sites only when the user starts it, slowly, in a visible window.
  No CAPTCHA solving, no stealth plugins or fingerprint tricks, no proxy rotation, no unattended or scheduled runs on
  those sites. When a site asks for a check or a sign-in, pause and hand it to the user.
- **Claude sign-in.** Never read, store or pass on the user's Claude credentials. The subscription connection only runs
  the user's own `claude` command.
- **People.** Employer research is about companies. Don't build anything that profiles individual employees.
- **Privacy.** No telemetry. The user's data stays on their machine.
- **Test data.** Don't commit real CVs, personal details or API keys. Use made-up people and companies in fixtures.

## Pull requests

Keep them small and about one thing. Say what changed and how you tested it. For UI changes, add a screenshot (in both
languages if you touched any text).
