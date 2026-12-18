import { profile, right } from "./scoring";

/** A candidate with real CV highlights, for CV, LinkedIn and cover-letter tests. */
export const HIGHLIGHTS = {
  harbour: ["Led the rebuild of the merchant dashboard in React and TypeScript, cutting page load time by 40%.", "Mentored 4 engineers."],
  koala: ["Built checkout flows in React used by 2 million monthly customers."],
};

export function tailoringProfile(rights = [right("AU", "permanent_resident", "au_pr")]) {
  const base = profile({}, rights);
  base.basics = { ...base.basics, name: "Jamie Park", email: "jamie@example.com", phone: "0400 000 000", city: "Sydney", country: "AU" };
  base.experience[0].highlights = HIGHLIGHTS.harbour;
  base.experience[1].highlights = HIGHLIGHTS.koala;
  base.skills = [
    { name: "React", category: "framework" },
    { name: "TypeScript", category: "language" },
    { name: "GraphQL", category: "tool" },
  ];
  return base;
}
