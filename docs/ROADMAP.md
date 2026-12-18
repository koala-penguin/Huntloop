# Roadmap

A short, prioritised list of what to build next. Each item is sized so a slice of it fits in one small pull request.
Tick an item only when it is finished, tested and documented. Built from the README, the [guide](guide.md) ("What's
next"), the code and the test suite as of 2026-12-18. There were no open issues then.

The lines in [CONTRIBUTING](../CONTRIBUTING.md) still apply to everything here: no new scraping of sites that forbid
it, no telemetry, made-up people in fixtures, every UI string in both `messages/en.json` and `messages/ko.json`, and a
demo-mode generator for every new AI task.

## 1. Keep the checks green

- [ ] **Search runs use one clock.** `runSearch` takes a `now` but screening and the deep pass call `processJob` with
  the real clock, so a posting's age is judged against today. `search.test.ts` started failing once its fixture
  posting passed the 30-day age limit. Pass the run's clock through `processJob` to analysis, assessment and scoring.
- [ ] **No other tests depend on today's date.** Check the tests that pin a fixed date (scheduler, watchlist,
  liveness, scoring, dismissed jobs, CV builder, provenance) for code paths that still read the real clock, and fix
  them the same way.

## 2. Check the tiers against real outcomes

The Pipeline page already counts, per tier, how many applications reached an interview or an offer
(`outcomeStats`). Next:

- [ ] **Say how much the numbers can be trusted.** Show each tier's interview rate with its sample size, and a
  "too few applications to tell yet" state below a minimum, in both languages.
- [ ] **Flag when the tiers are out of order.** When a lower tier leads to interviews more often than a higher one
  (with enough applications in both), say so on the Pipeline page. Worked out in code, no AI call.
- [ ] **Show which part of the score mattered.** For jobs with a known outcome, compare the score components
  (must-haves, seniority, relevance, nice-to-haves, keywords) between those that reached an interview and those that
  didn't. A report only: weights are never changed automatically.

## 3. Cover letters

Same rules as tailored CVs: every claim must rest on a quote from the profile or a fact the user confirmed, and a
flagged line blocks the download.

- [ ] **Generate and check a cover letter.** An AI task with its demo-mode generator, the provenance checks reused
  from the CV tailor, and unit tests.
- [ ] **Cover letter tab on a job.** Draft, check results, edit and regenerate, in English and Korean.
- [ ] **Download as Word and PDF**, with local conventions (salutation, length, paper size) handled in code.

## 4. Interview preparation

- [ ] **Likely questions for a job.** For a job in *Interviewing*, list likely questions from the posting's
  requirements and the gaps in the Interview Chance report. AI task, demo generator, tests.
- [ ] **Answer outlines from the user's own record.** For each question, a STAR outline that only uses the career
  record and confirmed facts, with the same quote checks.
- [ ] **Interview prep tab** on the job, in both languages.

## 5. Practice for technical tests

- [ ] **Practice questions from the posting's skills**, with worked answers, kept apart from the profile (practice
  answers never become profile facts).

## Done

Nothing yet. Finished items move here with the pull request that finished them.
