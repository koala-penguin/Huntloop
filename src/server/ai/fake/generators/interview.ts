import { registerFakeGenerator } from "../transport";
import { between, json } from "./jobs";
import { context, cvRef, roleLine } from "./tailoring";

/** Demo-mode interview questions: one per gate/must requirement, gaps first, plus motivation and one behavioural question. */

const TEXT = {
  en: {
    met: (term: string) => `Tell me about a time you used ${term} in your work.`,
    metWhy: (term: string) => `The posting asks for ${term}.`,
    gap: (term: string) => `The role needs ${term}. How would you get up to speed?`,
    gapWhy: (term: string) => `Your profile doesn't show ${term} yet, so expect to be asked about it.`,
    motivation: (company: string) => `Why do you want to work at ${company}?`,
    motivationWhy: "Almost every interview asks why this employer.",
    behavioural: "Tell me about a disagreement with a teammate and how you resolved it.",
    behaviouralWhy: "A common question for how you work with others.",
  },
  ko: {
    met: (term: string) => `${term} 경험을 업무에서 활용한 사례를 말씀해 주세요.`,
    metWhy: (term: string) => `공고에서 ${term}을(를) 요구합니다.`,
    gap: (term: string) => `이 직무에는 ${term}이(가) 필요합니다. 어떻게 익히실 계획인가요?`,
    gapWhy: (term: string) => `프로필에 아직 ${term} 경험이 보이지 않아 질문받을 가능성이 높습니다.`,
    motivation: (company: string) => `${company}에 지원하신 이유는 무엇인가요?`,
    motivationWhy: "거의 모든 면접에서 지원 동기를 묻습니다.",
    behavioural: "동료와 의견이 달랐던 경험과 어떻게 해결했는지 말씀해 주세요.",
    behaviouralWhy: "협업 방식을 확인하는 흔한 질문입니다.",
  },
};

registerFakeGenerator("interviewQuestions", (req) => {
  const { job, language } = context(req);
  const t = TEXT[language];
  const term = (r: { term: string }) => r.term.replace(/^\d+\+?\s*(years?|yrs?)\s*(of\s+)?/i, "").trim();
  const core = job.requirements.filter((r) => r.kind !== "nice");
  const gaps = core.filter((r) => r.status !== "met");
  const met = core.filter((r) => r.status === "met");
  const company = job.company ?? (language === "ko" ? "저희 회사" : "us");
  return json({
    questions: [
      ...gaps.map((r) => ({ question: t.gap(term(r)), kind: "gap", requirementIds: [r.id], why: t.gapWhy(term(r)) })),
      ...met.map((r) => ({ question: t.met(term(r)), kind: "requirement", requirementIds: [r.id], why: t.metWhy(term(r)) })),
      { question: t.motivation(company), kind: "motivation", requirementIds: [], why: t.motivationWhy },
      { question: t.behavioural, kind: "behavioural", requirementIds: [], why: t.behaviouralWhy },
    ].slice(0, 12),
  });
});

/**
 * Demo-mode answer outlines: for each non-motivation question, the role whose highlights mention the
 * requirement (else the most recent role), with its CV lines as the STAR points, quoted word for word.
 */
registerFakeGenerator("answerOutlines", (req) => {
  const { profile, job, text } = context(req);
  const questions = (() => {
    try {
      return JSON.parse(between(text, "questions") ?? "[]") as Array<{ id: string; kind: string; requirementIds: string[] }>;
    } catch {
      return [];
    }
  })();
  const termFor = (id: string) => job.requirements.find((r) => r.id === id)?.term.replace(/^\d+\+?\s*(years?|yrs?)\s*(of\s+)?/i, "").trim().toLowerCase() ?? "";
  const outlines = questions
    .filter((q) => q.kind !== "motivation")
    .flatMap((q) => {
      const terms = q.requirementIds.map(termFor).filter((t) => t.length > 1);
      const mentions = (h: string) => terms.some((t) => h.toLowerCase().includes(t));
      const role = profile.experience.find((e) => e.highlights.some(mentions)) ?? profile.experience[0];
      if (!role) return [];
      const ranked = [...role.highlights].sort((a, b) => Number(mentions(b)) - Number(mentions(a)));
      const withNumber = role.highlights.find((h) => /\d/.test(h) && h !== ranked[0]);
      const point = (part: string, line: string | undefined) => (line ? [{ part, text: line, sourceRefs: [cvRef(line)], requirementIds: mentions(line) ? q.requirementIds : [] }] : []);
      return [
        {
          questionId: q.id,
          experienceId: role.id,
          points: [...point("situation", roleLine(profile, role)), ...point("action", ranked[0]), ...point("result", withNumber)],
        },
      ];
    });
  return json({ outlines });
});
