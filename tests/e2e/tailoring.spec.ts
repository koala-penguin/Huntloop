import fs from "node:fs";
import path from "node:path";
import mammoth from "mammoth";
import { extractText } from "unpdf";
import { expect, test } from "./fixtures";

const POSTING = fs.readFileSync(path.join(__dirname, "../fixtures/postings/screenshot-posting.txt"), "utf8");

test("proceed → tailored CV with a flagged line → resolve → download DOCX and PDF; LinkedIn text", async ({ page }) => {
  // One long journey through five background tasks (CV twice, letter, interview prep, practice) plus LinkedIn.
  test.setTimeout(150_000);
  await page.goto("/jobs");
  await page.getByRole("textbox", { name: "Job link or posting text" }).fill(POSTING);
  await page.getByRole("button", { name: "Add job" }).click();
  await expect(page.getByRole("tab", { name: "Interview Chance" })).toBeVisible({ timeout: 30_000 });

  // Proceeding is the user's click: status → Applying, and the CV tab follows the draft being written.
  await page.getByRole("button", { name: "Proceed & tailor my CV" }).click();
  await expect(page).toHaveURL(/tab=cv/);
  await expect(page.getByRole("combobox", { name: "Status" })).toHaveValue("applying");
  await expect(page.getByRole("heading", { name: "Tailored CV — version 1" })).toBeVisible({ timeout: 45_000 });

  // The demo draft contains one bullet with numbers that aren't in the CV: downloads wait for the user.
  await expect(page.getByText("1 line needs your check before you can download.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Download Word (.docx)" })).toBeDisabled();
  const flagged = page.locator("[data-flagged-line]").filter({ hasText: "Improved release frequency by 25% across 3 squads." });
  await expect(flagged.getByText("The number 25% isn't in your CV or confirmed facts.")).toBeVisible();
  await expect(page.frameLocator('iframe[title="Preview"]').getByText("Harbour Payments").first()).toBeVisible();
  await flagged.getByRole("button", { name: "Remove" }).click();
  await expect(page.getByText("Every line is traced to your CV or facts you confirmed.")).toBeVisible();

  const docxDownload = page.waitForEvent("download");
  await page.getByRole("link", { name: "Download Word (.docx)" }).click();
  const docx = await docxDownload;
  expect(docx.suggestedFilename()).toMatch(/^Jamie-Park-CV-.*\.docx$/);
  const { value: docxText } = await mammoth.extractRawText({ path: await docx.path() });
  expect(docxText).toContain("Harbour Payments");
  expect(docxText).not.toContain("25%");

  const pdfDownload = page.waitForEvent("download");
  await page.getByRole("link", { name: "Download PDF" }).click();
  const pdf = await pdfDownload;
  expect(pdf.suggestedFilename()).toMatch(/\.pdf$/);
  const { text: pdfText } = await extractText(new Uint8Array(fs.readFileSync(await pdf.path())), { mergePages: true });
  expect(pdfText).toContain("Harbour Payments");
  expect(pdfText).not.toContain("25%");

  // Ask for a shorter version: a new, re-checked version appears.
  await page.getByRole("textbox", { name: "What should change?" }).fill("Make it shorter");
  await page.getByRole("button", { name: "Write a new version" }).click();
  await expect(page.getByRole("heading", { name: "Tailored CV — version 2" })).toBeVisible({ timeout: 45_000 });
  await expect(page.getByRole("navigation", { name: "Versions:" }).getByRole("link", { name: "v1" })).toBeVisible();

  // A cover letter for the same job, checked sentence by sentence; the demo letter has nothing that blocks copying.
  await page.goto(page.url().replace(/\?.*$/, "?tab=letter"));
  await page.getByRole("button", { name: "Write a cover letter" }).click();
  const letter = page.locator("[data-cover-letter-body]");
  await expect(letter.getByRole("heading", { name: "Letter (version 1)" })).toBeVisible({ timeout: 45_000 });
  await expect(letter.getByText("I would like to apply for the")).toBeVisible();
  await expect(letter.getByRole("button", { name: "Copy letter" })).toBeEnabled();
  const letterDocx = page.waitForEvent("download");
  await letter.getByRole("link", { name: "Download Word (.docx)" }).click();
  const letterFile = await letterDocx;
  expect(letterFile.suggestedFilename()).toMatch(/^Jamie-Park-Cover-Letter-.*\.docx$/);
  const { value: letterText } = await mammoth.extractRawText({ path: await letterFile.path() });
  expect(letterText).toContain("I would like to apply for the");
  expect(letterText).toContain("Kind regards,");
  const letterPdf = page.waitForEvent("download");
  await letter.getByRole("link", { name: "Download PDF" }).click();
  expect((await letterPdf).suggestedFilename()).toMatch(/Cover-Letter.*\.pdf$/);
  // Deleting the letter shown asks once more, then leaves the tab ready to write one again.
  await letter.getByRole("button", { name: "Delete version 1" }).click();
  const confirmDelete = letter.getByRole("group", { name: "Delete version 1?" });
  await expect(confirmDelete.getByText("Downloaded copies aren't touched.")).toBeVisible();
  await confirmDelete.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.locator("[data-cover-letter-body]")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Write a cover letter" })).toBeVisible();

  // Interview prep for the same job: likely questions, and STAR outlines from the profile for all but motivation.
  await page.goto(page.url().replace(/\?.*$/, "?tab=interview"));
  await page.getByRole("button", { name: "Prepare for the interview" }).click();
  const prep = page.locator("[data-interview-questions]");
  await expect(prep.getByRole("heading", { name: /likely questions \(version 1\)/ })).toBeVisible({ timeout: 45_000 });
  await expect(prep.getByText("Why do you want to work at")).toBeVisible();
  await expect(prep.locator("[data-outline]").first()).toBeVisible();
  await expect(prep.getByText("Situation").first()).toBeVisible();
  // The user's own notes on a question, kept after a reload.
  const firstQuestion = prep.locator("[data-question]").first();
  await firstQuestion.getByRole("textbox", { name: "Your notes" }).fill("Lead with the checkout rebuild.");
  await firstQuestion.getByRole("checkbox", { name: "Practised" }).check();
  await expect(prep.locator("[data-practised-count]")).toContainText(/^1 of \d+ practised/);
  await page.reload();
  await expect(page.locator("[data-question]").first().getByRole("textbox", { name: "Your notes" })).toHaveValue("Lead with the checkout rebuild.");
  // The prep sheet carries the notes.
  const sheetDownload = page.waitForEvent("download");
  await page.getByRole("link", { name: "Download prep sheet (.docx)" }).click();
  const sheet = await sheetDownload;
  expect(sheet.suggestedFilename()).toMatch(/Interview-Prep.*\.docx$/);
  const { value: sheetText } = await mammoth.extractRawText({ path: await sheet.path() });
  expect(sheetText).toContain("Lead with the checkout rebuild.");
  // Rehearse in the job chat: Claude asks the likely questions one at a time.
  await page.getByRole("link", { name: "Rehearse in the chat" }).click();
  await page.getByRole("button", { name: "Rehearse my interview with me" }).click();
  await expect(page.locator('[data-role="assistant"]').filter({ hasText: "Let's rehearse." })).toBeVisible({ timeout: 15_000 });

  // Practice for a technical test: questions on the posting's skills, worked answers hidden until opened.
  await page.goto(page.url().replace(/\?.*$/, "?tab=practice"));
  await page.getByRole("button", { name: "Write practice questions" }).click();
  const practice = page.locator("[data-practice-questions]");
  await expect(practice.getByRole("heading", { name: /practice questions? \(version 1\)/ })).toBeVisible({ timeout: 45_000 });
  // Try it first: the attempt is saved and counted.
  await practice.getByRole("textbox", { name: "Your attempt" }).first().fill("Explain the problem first, then an example.");
  await practice.getByRole("checkbox", { name: "Tried" }).first().check();
  await expect(practice.locator("[data-tried-count]")).toContainText(/^1 of \d+ tried/);
  const firstAnswer = practice.locator("details").first();
  await expect(firstAnswer.getByText("What a reviewer looks for")).toBeHidden();
  await firstAnswer.getByText("Show the worked answer").click();
  await expect(firstAnswer.getByText("What a reviewer looks for")).toBeVisible();
  const practiceDownload = page.waitForEvent("download");
  await practice.getByRole("link", { name: "Download practice sheet (.docx)" }).click();
  expect((await practiceDownload).suggestedFilename()).toMatch(/Practice.*\.docx$/);

  // LinkedIn profile text for the target roles, with character counters and copy buttons.
  await page.goto("/profile?tab=linkedin");
  await page.getByRole("button", { name: "Write my LinkedIn profile" }).click();
  const headline = page.locator('[data-linkedin-section="headline"]');
  await expect(headline).toBeVisible({ timeout: 45_000 });
  await expect(headline.getByText(/^\d+ \/ 220$/)).toBeVisible();
  await expect(headline.getByRole("button", { name: "Copy Headline" })).toBeEnabled();
  await expect(page.locator('[data-linkedin-section="about"]')).toBeVisible();
});
