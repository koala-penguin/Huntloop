import { NextResponse } from "next/server";
import { appContext } from "@/server/context";
import { exportPractice } from "@/server/practice/sheet";
import { errorCodeOf } from "@/server/errors";

export const runtime = "nodejs";

/** Download a job's newest practice set as a Word file, worked answers at the end. */
export async function GET(_request: Request, ctx: RouteContext<"/api/jobs/[id]/practice/export">) {
  const { id } = await ctx.params;
  const jobId = Number(id);
  if (!Number.isInteger(jobId) || jobId <= 0) return NextResponse.json({ error: "invalid" }, { status: 400 });
  const { db, user } = appContext();
  try {
    const file = await exportPractice(db, user.id, jobId);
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
