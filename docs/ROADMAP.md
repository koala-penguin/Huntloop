# Roadmap

A short, prioritised list of what to build next. Each item is sized so a slice of it fits in one small pull request.
Tick an item only when it is finished, tested and documented. Built from the README, the [guide](guide.md) ("What's
next"), the code and the test suite as of 2026-12-18. There were no open issues then.

The lines in [CONTRIBUTING](../CONTRIBUTING.md) still apply to everything here: no new scraping of sites that forbid
it, no telemetry, made-up people in fixtures, every UI string in both `messages/en.json` and `messages/ko.json`, and a
demo-mode generator for every new AI task.

## 1. Keep the checks green

Every check passes on the sprint branch. Anything that breaks them comes first.

## 2. Check the tiers against real outcomes

The first round is done (see Done below): rates only from enough applications, a warning when tiers are out of
order, and a score-component comparison. Adjusting the weights from real outcomes waits until people have enough
recorded applications to learn from.

## 3. Cover letters

Same rules as tailored CVs: every claim must rest on a quote from the profile or a fact the user confirmed, and a
flagged line blocks the download.

All three cover-letter items are done (see below).

## 4. Interview preparation

All three interview-prep items are done (see below).

## 5. Practice for technical tests

Both practice items are done (see below).

## 6. Next round (planned 2026-12-19)

Sections 1 to 5 are done apart from tuning the tier weights, which waits until people have recorded enough
applications. All three follow-ups planned here are done too (see below).

## 7. Third round (planned 2026-12-19)

Small follow-ups on the new interview tools. Both are done (see below).

## 8. Fourth round (planned 2026-12-19)

- [ ] **Tier weights from real outcomes.** Still waits until people have recorded enough applications (section 2).

## 9. Fifth round (planned 2026-12-19)

Done (see below).

## 10. Sixth round (planned 2026-12-19)

Done (see below).

## Done

Finished items move here with the pull request that finished them.

- [x] **Add the interview date later.** The invitation often comes before the day is fixed. The Interview prep tab
  now lets you add or change the interview's date and round without moving the job, and the dashboard, pipeline
  and coach use it. The job chat and the coach can record it too when you tell them the day, and the pipeline card shows it; the Interviewing column puts the soonest interview first. (Sprint 2026-12-19 PR)
- [x] **Dates are right far from UTC.** Applied dates and when a search or watched board last ran were formatted in
  UTC, so in New Zealand they showed the day before. They now show the local day. Tests no longer depend on the
  time zone they run in (checked from UTC−12 to UTC+14). "Today" given to Claude (posting analysis, assessment,
  search, research, the coach and job chats, the CV-building interview) and the dates on saved notes are the local
  day too, so in a New Zealand morning Claude no longer thinks it's yesterday. (Sprint 2026-12-19 PR)
- [x] **Passed interviews on the dashboard.** "Interviews coming up" no longer puts an interview whose date has passed
  first: upcoming ones come first, then undated ones, then passed ones with "Interview was on…" and a link to
  record how it went. Once the date has passed, the job page and pipeline card stop offering prep, the prep tab says
  "Interview was on…", and the coach asks how it went instead of suggesting prep. The interview date in the status
  form now starts empty instead of today, and a date saved on the same day it was recorded (the old default) isn't
  taken as passed. (Sprint 2026-12-19 PR)
- [x] **Delete a cover letter version.** Like interview prep and practice, the Cover letter tab can delete the letter
  shown, and the one before it shows again. Each tab's confirm text now says what stays (notes, attempts or
  downloaded copies). The browser tests delete a letter end to end. (Sprint 2026-12-19 PR)
- [x] **Delete warnings name everything that goes.** Deleting a job (one or many) now says that its cover letters,
  interview prep, practice sets and your notes and attempts go with it, not only its CVs and chats; a test checks
  each of those is really removed. (Sprint 2026-12-19 PR)
- [x] **Notes on dropped questions stay visible.** When a newer interview prep version no longer asks a question
  you wrote a note on, the note is listed under the questions in the words the question was asked, instead of
  being kept out of sight. Practice attempts on questions a newer set dropped are listed the same way.
  (Sprint 2026-12-19 PR)
- [x] **Tabs open from their own list.** `?tab=…` now opens any tab the page actually shows, worked out from the tabs
  themselves instead of a separate list that had to be kept in step. It also fixes a blank page when a link asked for
  the Interview Chance tab before the job was scored. (Sprint 2026-12-19 PR)
- [x] **A check for new AI tasks.** A unit test fails when an AI task lacks its default effort, its English or Korean
  label, or its demo generator, and CONTRIBUTING lists the pieces a new task needs. (Sprint 2026-12-19 PR)
- [x] **Interview dates for the coach and the job page.** The coach's get_job includes the recorded interview date and
  round so it can say how soon it is, and the job page's prep notice names the date. (Sprint 2026-12-19 PR)
- [x] **Practised counts on the pipeline.** Cards in Interviewing with interview prep show how many questions are
  practised, linking to the prep tab. (Sprint 2026-12-19 PR)
- [x] **The interview on the prep tab.** While a job is in Interviewing, its Interview prep tab shows the interview
  date and round recorded with the status change. (Sprint 2026-12-19 PR)
- [x] **Interview dates on the dashboard.** Interviews coming up show the date and round recorded when the job moved
  to Interviewing, soonest first. (Sprint 2026-12-19 PR)
- [x] **No prep offer without a profile.** Pipeline cards offer interview prep only once there's a profile to outline
  answers from. (Sprint 2026-12-19 PR)
- [x] **Practice in the coach's view too.** The coach's get_job lists the must-have skills the candidate hasn't shown
  yet, and the coach suggests the job's Practice tab for them when no practice set exists. (Sprint 2026-12-19 PR)
- [x] **Interviews on the dashboard.** The dashboard lists jobs in Interviewing with how far their prep has got
  (not prepared yet, or how many questions are practised) and a link to prepare, in both languages.
  (Sprint 2026-12-19 PR)
- [x] **Review of the new interview tools.** Practice no longer crashes or stores a set when its job is deleted while
  Claude writes it, and the job chat is told when the interview prep it saw is deleted. (Sprint 2026-12-19 PR)
- [x] **Clear out old versions.** The Interview prep and Practice tabs can delete the version shown, after a second
  press to confirm; the version before it shows again and notes stay. Only the user's own version of that kind for
  that job can be deleted. (Sprint 2026-12-19 PR)
- [x] **The coach knows what's prepared.** The coach's get_job now reports the newest tailored CV, cover letter,
  interview prep and practice set for a job, with counts of items to check, practised questions and tried practice
  (never the notes themselves), and the coach suggests preparing or rehearsing for jobs in Interviewing.
  (Sprint 2026-12-19 PR)
- [x] **Rehearse in the job chat.** The job chat gets the newest interview prep (questions and outlines, never the
  user's notes) in a new conversation's first message or as a context update when prep is written mid-conversation,
  and runs a mock interview on request: one question at a time, feedback against the outline. The Interview prep tab
  links to it and the chat offers it as a suggestion; demo mode rehearses too. (Sprint 2026-12-19 PR)
- [x] **Practice sheet download.** The Practice tab downloads a Word file with the questions first, each with room to
  write or the user's saved attempt, and the worked answers on a page at the end. (Sprint 2026-12-19 PR)
- [x] **Your own attempt on practice questions.** Each practice question has a box for the user's own answer and a
  "tried" mark, saved in the same notes table under a separate key, so it never mixes with interview notes and is
  never checked or added to the profile. (Sprint 2026-12-19 PR)
- [x] **Interview prep sheet download.** The Interview prep tab downloads a Word file of the likely questions, outlines
  and the user's notes, in the posting's language and the market's paper size. Untraced outline points are kept but
  marked, since the sheet is for the user alone. (Sprint 2026-12-19 PR)
- [x] **Prep and practice in the job's history.** Each interview prep or practice set written for a job shows in its
  History tab with the number of questions and the version, in both languages. (Sprint 2026-12-19 PR)
- [x] **Interview prep in Korean end to end.** A browser test runs a Korean posting through the interview prep and
  practice tabs with the app in Korean, and a unit test checks the demo questions, outlines and practice come back
  in Korean. (Sprint 2026-12-19 PR)
- [x] **Practice notes on interview questions.** Under each likely question the user can keep their own notes and mark
  it practised (new `interview_notes` table, migration 0017). Notes follow the question's text across new versions,
  go with the job when it's deleted, and are never checked, sent to a model or added to the profile.
  (Sprint 2026-12-19 PR)
- [x] **Prepare when an interview is booked.** A job in *Interviewing* with no interview prep shows a notice on its
  page and a "Prepare for the interview" link on its pipeline card, in both languages, until prep is written.
  (Sprint 2026-12-19 PR)
- [x] **Practice tab.** Each job has a Practice tab in English and Korean that writes practice sets in the background
  (no profile needed), keeps every version, hides worked answers until opened, lists must-have skills left
  unpractised, and says when the posting has been analysed again since. (Sprint 2026-12-19 PR)
- [x] **Practice questions from the posting's skills.** A `practiceQuestions` AI task with a demo generator writes up
  to 10 questions with worked answers and key points for the posting's skills, domains and certifications, with
  warmups for skills the candidate hasn't shown. Only the posting goes to the model, never the profile, so practice
  answers can't become profile facts. Code drops unknown skills and repeats and reports must-have skills left
  unpractised. (Sprint 2026-12-19 PR)
- [x] **Interview prep tab.** Each job has an Interview prep tab in English and Korean that prepares questions and
  outlines in the background, keeps every version, highlights answer points that couldn't be traced, lists
  must-have requirements no question covers, and says when the profile or posting has changed since.
  (Sprint 2026-12-19 PR)
- [x] **Answer outlines from the user's own record.** An `answerOutlines` AI task with a demo generator outlines a
  STAR answer for each question but motivation ones. Every point goes through the tailored-CV checks (quotes,
  numbers, other roles, do-not-claim terms), and missing STAR parts are listed for the user to fill in.
  (Sprint 2026-12-19 PR)
- [x] **Likely questions for a job.** An `interviewQuestions` AI task with a demo generator lists up to 12 questions
  from the posting's requirements, gaps and motivation. Code keeps only real requirement ids, calls a question a
  gap only when the score agrees, drops repeats and reports must-have requirements no question covers.
  (Sprint 2026-12-19 PR)
- [x] **Search runs use one clock.** `runSearch` took a `now` but screening and the deep pass judged a posting's age
  against the real clock, so `search.test.ts` failed once its fixture posting was more than 30 days old. The run's
  clock now goes through `processJob` to analysis, assessment and scoring. (Sprint 2026-12-19 PR)
- [x] **No other tests depend on today's date.** Ran the unit tests with the clock faked to June 2028: apart from
  the search run, the only failures came from SQLite's own `unixepoch()` defaults disagreeing with the faked
  JavaScript clock, which can't happen with a real clock. Nothing else to fix. (Sprint 2026-12-19 PR)
- [x] **Say how much the numbers can be trusted.** The Pipeline page shows a tier's interview rate only once it has
  five applications (`MIN_APPLICATIONS_FOR_RATE`), and "too few to tell" before that, in both languages.
  (Sprint 2026-12-19 PR)
- [x] **Flag when the tiers are out of order.** `tierOrderFlags` finds every lower tier that led to interviews more
  often than a higher one, both with enough applications, and the Pipeline page says so in both languages.
  (Sprint 2026-12-19 PR)
- [x] **Show which part of the score mattered.** `componentOutcomes` averages each score component for applications
  that reached an interview against those turned down without one (pending ones left out), and the Pipeline page shows
  it once both groups have five. A report only. (Sprint 2026-12-19 PR)
- [x] **Generate and check a cover letter.** A `coverLetter` AI task (with its demo-mode generator) writes the body;
  code assembles it and checks every sentence. Sentences about the candidate follow the CV's truthfulness rules;
  sentences about the employer and the closing need no source, but may only use numbers from the posting and
  still can't claim do-not-claim terms. A length hint appears outside 200–400 words. Drafts aren't stored yet:
  that comes with the cover letter tab. (Sprint 2026-12-19 PR)
- [x] **Cover letter tab on a job.** Write and rewrite in the background, check results with remove/edit/confirm,
  highlighted sentences, a length hint, and copying once nothing blocks, in English and Korean. Each letter is a
  stored version, re-checked after every edit. (Sprint 2026-12-19 PR)
- [x] **Download a cover letter as Word and PDF.** Code adds the sender's details, the date, the salutation and the
  sign-off in the letter's language and the market's conventions (paper size, date format, "Sincerely" in the US),
  refuses while a sentence is flagged, and records the download in the job's history. (Sprint 2026-12-19 PR)
