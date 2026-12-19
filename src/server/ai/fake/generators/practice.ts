import { registerFakeGenerator } from "../transport";
import { between, json, textOf } from "./jobs";

/** Demo-mode practice: a concept question for every skill, plus a warmup for each one the candidate hasn't shown. */

interface Skill {
  id: string;
  kind: string;
  term: string;
  status: string;
}

const TEXT = {
  en: {
    concept: (term: string) => `Explain the core ideas of ${term} to a teammate who hasn't used it, with one example from a typical project.`,
    conceptAnswer: (term: string) => `Start with the problem ${term} solves, then name its two or three main ideas, then walk through one small example and when you would not use it.`,
    warmup: (term: string) => `What would you check first when something built with ${term} stops working?`,
    warmupAnswer: (term: string) => `Reproduce it, read the error or logs, check what changed most recently, then narrow it down to the smallest piece of ${term} that still fails.`,
    points: ["Clear structure", "A concrete example", "Knows the limits"],
  },
  ko: {
    concept: (term: string) => `${term}을(를) 써 보지 않은 동료에게 핵심 개념을 실제 프로젝트 예시 하나와 함께 설명해 보세요.`,
    conceptAnswer: (term: string) => `${term}이(가) 해결하는 문제부터 말하고, 핵심 개념 두세 가지를 짚은 뒤, 작은 예시 하나와 쓰지 않는 편이 나은 경우를 설명합니다.`,
    warmup: (term: string) => `${term}로 만든 기능이 동작하지 않을 때 가장 먼저 무엇을 확인하시겠어요?`,
    warmupAnswer: (term: string) => `문제를 재현하고, 오류나 로그를 읽고, 최근 바뀐 것을 확인한 다음, 여전히 실패하는 가장 작은 ${term} 부분까지 범위를 좁힙니다.`,
    points: ["구조가 분명한가", "구체적인 예시", "한계를 아는가"],
  },
};

registerFakeGenerator("practiceQuestions", (req) => {
  const text = textOf(req);
  const language: "en" | "ko" = /Practice language: [^(]*\((\w+)\)/.exec(text)?.[1] === "ko" ? "ko" : "en";
  const t = TEXT[language];
  let skills: Skill[] = [];
  try {
    skills = (JSON.parse(between(text, "job") ?? "{}") as { skills?: Skill[] }).skills ?? [];
  } catch {
    skills = [];
  }
  const questions = skills.flatMap((s) => [
    ...(s.status === "met" ? [] : [{ requirementIds: [s.id], format: "scenario", level: "warmup", question: t.warmup(s.term), workedAnswer: t.warmupAnswer(s.term), keyPoints: t.points }]),
    { requirementIds: [s.id], format: "concept", level: "core", question: t.concept(s.term), workedAnswer: t.conceptAnswer(s.term), keyPoints: t.points },
  ]);
  return json({ questions: questions.slice(0, 10) });
});
