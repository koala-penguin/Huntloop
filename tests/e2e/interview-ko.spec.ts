import { expect, test } from "./fixtures";

// Long enough for Add job, which turns away pasted text under 200 characters.
const KO_POSTING = `시니어 프론트엔드 개발자
한빛물류 · 서울 · 정규직

주요 업무
• 화주와 기사님이 쓰는 배송 관리 웹 애플리케이션을 설계하고 개발합니다.
• 디자이너, 백엔드 개발자와 함께 새 기능을 기획부터 배포까지 맡습니다.
• 프론트엔드 코드 리뷰와 테스트 문화를 함께 만들어 갑니다.

자격 요건
• React와 TypeScript 경험 5년 이상
• GraphQL 경험 우대

한빛물류는 물류 플랫폼을 만드는 회사입니다. 서울 본사에서 근무합니다.`;

test("interview prep and practice for a Korean posting, in Korean", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/jobs");
  await page.getByRole("textbox", { name: "Job link or posting text" }).fill(KO_POSTING);
  await page.getByRole("button", { name: "Add job" }).click();
  await expect(page).toHaveURL(/\/jobs\/\d+$/);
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

  // Deleting the only practice set takes the tab back to the start.
  await practice.getByRole("button", { name: "버전 1 삭제" }).click();
  await practice.getByRole("button", { name: "삭제", exact: true }).click();
  await expect(page.getByRole("button", { name: "연습 문제 만들기" })).toBeVisible();
  await expect(page.locator("[data-practice-questions]")).toHaveCount(0);
});
