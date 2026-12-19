import { expect, test } from "./fixtures";

const KO_POSTING = `시니어 프론트엔드 개발자
한빛물류 · 서울

자격 요건
• React와 TypeScript 경험 5년 이상
• GraphQL 경험 우대

한빛물류는 물류 플랫폼을 만드는 회사입니다. 서울 본사에서 근무합니다.`;

test("interview prep and practice for a Korean posting, in Korean", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/jobs");
  await page.getByRole("textbox", { name: "Job link or posting text" }).fill(KO_POSTING);
  await page.getByRole("button", { name: "Add job" }).click();
  await expect(page.getByRole("tab", { name: "Interview Chance" })).toBeVisible({ timeout: 30_000 });
  const jobUrl = page.url().replace(/\?.*$/, "");
  await page.context().addCookies([{ name: "NEXT_LOCALE", value: "ko", url: jobUrl }]);

  // Likely questions in Korean, with STAR outlines from the profile and a note box under each.
  await page.goto(`${jobUrl}?tab=interview`);
  await page.getByRole("button", { name: "면접 준비하기" }).click();
  const prep = page.locator("[data-interview-questions]");
  await expect(prep.getByRole("heading", { name: /예상 질문 \d+개 \(버전 1\)/ })).toBeVisible({ timeout: 45_000 });
  await expect(prep.getByText(/한빛물류에 지원하신 이유는 무엇인가요\?/)).toBeVisible();
  await expect(prep.locator("[data-outline]").first().getByText("상황")).toBeVisible();
  await expect(prep.getByRole("textbox", { name: "내 메모" }).first()).toBeVisible();

  // Practice in Korean, worked answers hidden until opened.
  await page.goto(`${jobUrl}?tab=practice`);
  await page.getByRole("button", { name: "연습 문제 만들기" }).click();
  const practice = page.locator("[data-practice-questions]");
  await expect(practice.getByRole("heading", { name: /연습 문제 \d+개 \(버전 1\)/ })).toBeVisible({ timeout: 45_000 });
  const answer = practice.locator("details").first();
  await expect(answer.getByText("평가자가 보는 점")).toBeHidden();
  await answer.getByText("풀이 보기").click();
  await expect(answer.getByText("평가자가 보는 점")).toBeVisible();
});
