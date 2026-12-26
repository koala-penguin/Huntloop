/** The user's notes (or attempts) on questions a newer version no longer asks, so they stay in view. */
export function EarlierNotes({
  items,
  title,
  hint,
  doneLabel,
}: {
  items: Array<{ question: string; note: string; done: boolean }>;
  title: string;
  hint: string;
  doneLabel: string;
}) {
  if (!items.length) return null;
  return (
    <details className="rounded-md border border-border p-3" data-earlier-notes>
      <summary className="cursor-pointer text-sm font-medium">{title}</summary>
      <p className="mt-2 text-xs text-muted">{hint}</p>
      <ul className="mt-2 flex flex-col gap-3">
        {items.map((n) => (
          <li key={n.question} className="flex flex-col gap-1" data-earlier-note>
            <p className="text-sm font-medium">{n.question}</p>
            <p className="whitespace-pre-wrap text-sm">{n.note}</p>
            {n.done && <p className="text-xs text-muted">{doneLabel}</p>}
          </li>
        ))}
      </ul>
    </details>
  );
}
