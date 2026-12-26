/**
 * The calendar day as YYYY-MM-DD where Huntloop runs (the user's own computer). Use it for "today" in
 * prompts, notes and stored days: toISOString() gives the UTC day, which is a day behind in the mornings in
 * New Zealand or Australia and a day ahead in the evenings in the Americas.
 */
export function localDay(d: Date = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
