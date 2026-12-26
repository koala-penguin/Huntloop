/**
 * The tab to open: the one the address asks for (?tab=…) when the page has it, otherwise the page's
 * default. Deriving this from the tabs themselves means a new tab can be linked to without updating a
 * separate list (a link to ?tab=interview once fell back to the default tab this way).
 */
export function pickTab(tabs: ReadonlyArray<{ value: string }>, requested: string | null | undefined, fallback: string): string {
  return requested && tabs.some((t) => t.value === requested) ? requested : fallback;
}
