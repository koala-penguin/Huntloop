import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEMO_SCREENSHOT_POSTING } from "@/server/ai/fake/generators/jobs";
import { saveProfileVersion, savePreferences } from "@/server/repo/profile";
import { createJob } from "@/server/repo/jobs";
import { processJob } from "@/server/jobs/pipeline";
import { assembleCoverLetter, coverLetterText, validateCoverLetter, writeCoverLetterForJob } from "@/server/cv/cover-letter";
import { buildProvenanceContext } from "@/server/cv/provenance";
import { blockingFlags, type CoverLetterOutput } from "@/shared/schemas/cv";
import { defaultPreferences } from "@/shared/schemas/preferences";
import { testDb } from "../helpers/db";
import { CV_TEXT } from "../helpers/scoring";
import { HIGHLIGHTS, tailoringProfile } from "../helpers/tailoring";

const original = process.env.HUNTLOOP_DATA_DIR;
beforeAll(() => {
  process.env.HUNTLOOP_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "huntloop-letter-"));
});
afterAll(() => {
  process.env.HUNTLOOP_DATA_DIR = original;
});

const SUMMARY = "Frontend engineer with seven years of React and TypeScript experience building payment products.";

async function setup() {
  const { db, userId } = testDb();
  saveProfileVersion(db, userId, { cvText: `${CV_TEXT}\n${SUMMARY}`, data: tailoringProfile() });
  savePreferences(db, userId, { ...defaultPreferences(), targetTitles: ["Senior Frontend Engineer"] });
  const ctx = { db, userId };
  const job = await processJob(ctx, createJob(db, userId, { source: "paste", rawText: DEMO_SCREENSHOT_POSTING }));
  return { ctx, job };
}

describe("cover letter (demo mode)", () => {
  it("writes a letter from the profile with nothing that blocks", async () => {
    const { ctx, job } = await setup();
    const draft = await writeCoverLetterForJob(ctx, job.id);
    expect(draft.simulated).toBe(true);
    expect(draft.doc.language).toBe("en");
    const sentences = draft.doc.paragraphs.flatMap((p) => p.sentences);
    expect(sentences[0].about).toBe("employer");
    expect(sentences.at(-1)!.about).toBe("closing");
    expect(sentences.filter((s) => s.about === "candidate").map((s) => s.text)).toContain(HIGHLIGHTS.harbour[0]);
    expect(sentences.filter((s) => s.about === "candidate").every((s) => s.sourceRefs.every((r) => r.verified))).toBe(true);
    expect(blockingFlags(draft.flags)).toEqual([]);
    expect(coverLetterText(draft.doc).split("\n\n").length).toBe(draft.doc.paragraphs.length);
  });
});

describe("cover letter checks", () => {
  const profileData = tailoringProfile();
  const cvText = `${CV_TEXT}\n${SUMMARY}`;
  const posting = "Senior Frontend Engineer. Join a team of 12 engineers. Must have Kubernetes. Nice to have GraphQL.";
  const pctx = {
    ...buildProvenanceContext({ cvText, data: profileData }, { analysis: null, score: null, plan: null }),
    doNotClaim: ["Kubernetes"],
    postingTerms: ["Kubernetes", "GraphQL", "Vue"],
  };
  const sentence = (text: string, about: "candidate" | "employer" | "closing", quotes: string[] = []) => ({
    text,
    about,
    requirementIds: [],
    sourceRefs: quotes.map((quote) => ({ source: "cv" as const, quote, factId: null })),
  });
  const check = (...sentences: ReturnType<typeof sentence>[]) => {
    const doc = assembleCoverLetter({ paragraphs: [{ sentences }] } satisfies CoverLetterOutput, "en");
    return validateCoverLetter(doc, pctx, posting).filter((f) => f.kind !== "letter_length");
  };

  it("holds candidate sentences to the CV's truthfulness rules", () => {
    expect(check(sentence(HIGHLIGHTS.harbour[0], "candidate", [HIGHLIGHTS.harbour[0]]))).toEqual([]);
    expect(check(sentence("I led a team of 30 engineers.", "candidate")).map((f) => [f.kind, f.severity])).toEqual([
      ["unsourced", "block"],
      ["number", "block"],
    ]);
    expect(check(sentence("I cut page load time by 60%.", "candidate", [HIGHLIGHTS.harbour[0]])).map((f) => f.params.number)).toEqual(["60%"]);
  });

  it("lets employer and closing sentences go without a source, but not invent numbers or claims", () => {
    expect(check(sentence("I would like to apply for the Senior Frontend Engineer role.", "employer"), sentence("Thank you for your time.", "closing"))).toEqual([]);
    // A number from the posting is fine; one that isn't there blocks.
    expect(check(sentence("I'd enjoy joining your team of 12 engineers.", "employer"))).toEqual([]);
    expect(check(sentence("I'd enjoy joining your team of 40 engineers.", "employer")).map((f) => [f.kind, f.severity])).toEqual([["number", "block"]]);
    // Naming a posting keyword is only worth a look; a do-not-claim term still blocks.
    expect(check(sentence("Your move to Vue sounds exciting.", "employer")).map((f) => [f.kind, f.severity])).toEqual([["term", "warn"]]);
    expect(check(sentence("I bring deep Kubernetes experience.", "employer")).map((f) => [f.kind, f.severity])).toEqual([["do_not_claim", "block"]]);
  });

  it("warns when the letter is too short or too long", () => {
    const doc = assembleCoverLetter({ paragraphs: [{ sentences: [sentence("Thank you for your time.", "closing")] }] }, "en");
    expect(validateCoverLetter(doc, pctx, posting)).toEqual([
      { id: "letter_length:doc:0", lineId: null, kind: "letter_length", severity: "warn", params: { words: 5, min: 200, max: 400 } },
    ]);
  });
});
