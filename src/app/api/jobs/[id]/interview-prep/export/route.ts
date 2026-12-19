import { NextResponse } from "next/server";
import { appContext } from "@/server/context";
import { exportInterviewPrep } from "@/server/interview/sheet";
import { errorCodeOf } from "@/server/errors";

export const runtime = "nodejs";

/** Download a job's newest interview prep as a Word file, with the user's notes. */
export async function GET(_request: Request, ctx: RouteContext<"/api/jobs/[id]/interview-prep/export">) {
  const { id } = await ctx.params;
  const jobId = Number(id);
  if (!Number.isInteger(jobId) || jobId <= 0) return NextResponse.json({ error: "invalid" }, { status: 400 });
  const { db, user } = appContext();
  try {
    const file = await exportInterviewPrep(db, user.id, jobId);
    return new NextResponse(new Uint8Array(file.bytes), {
      headers: {
        "content-type": file.mime,
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
        "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
      },
    });
  } catch (error) {
    const code = errorCodeOf(error);
    if (!code) throw error;
    return NextResponse.json({ error: code }, { status: code === "not_found" ? 404 : 400 });
  }
}
