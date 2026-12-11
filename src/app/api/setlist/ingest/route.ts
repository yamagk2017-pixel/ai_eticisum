import { NextResponse } from "next/server";
import { isAuthorized } from "@/lib/setlist/auth";
import { createSubmission, processSubmission } from "@/lib/setlist/process";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

const REASON_LABEL: Record<string, string> = {
  unofficial_account: "公式アカウント以外の投稿のため保留しました",
  group_unresolved: "IMDBのグループを特定できず保留しました",
  no_setlist: "セットリストが見つからず保留しました",
  extraction_failed: "読み取りに失敗したため保留しました",
  fetch_failed: "投稿を取得できず保留しました（本文を貼り付けて再送できます）",
};

async function readBody(request: Request): Promise<Record<string, string>> {
  const type = request.headers.get("content-type") ?? "";
  try {
    if (type.includes("application/json")) {
      const json = (await request.json()) as Record<string, unknown>;
      return Object.fromEntries(Object.entries(json).map(([k, v]) => [k, typeof v === "string" ? v : ""]));
    }
    if (type.includes("form")) {
      const form = await request.formData();
      return Object.fromEntries(Array.from(form.entries()).map(([k, v]) => [k, typeof v === "string" ? v : ""]));
    }
    const text = await request.text();
    return { text };
  } catch {
    return {};
  }
}

/**
 * POST /api/setlist/ingest  (Authorization: Bearer SETLIST_INGEST_TOKEN)
 * body: { "url": "https://x.com/.../status/...", "text": "optional pasted text" }
 * Saves the post and answers with a one-line Japanese message for the share sheet. With
 * SETLIST_AI_EXTRACTION=openai it is read and published right away; otherwise it waits for
 * Claude Code (.claude/skills/setlist-process).
 */
export async function POST(request: Request) {
  const body = await readBody(request);
  if (!isAuthorized(request, body.token)) {
    return NextResponse.json({ ok: false, message: "認証に失敗しました" }, { status: 401 });
  }

  try {
    const submission = await createSubmission({
      url: body.url ?? null,
      text: body.text ?? null,
      submittedBy: body.by || "owner",
    });
    if (submission.duplicate) {
      return NextResponse.json({
        ok: true,
        submissionId: submission.id,
        status: submission.status,
        message: submission.status === "published" ? "この投稿は登録済みです" : "この投稿は破棄済みです",
      });
    }

    const result = await processSubmission(submission.id);
    const base = process.env.NEXT_PUBLIC_SITE_URL ?? "https://www.musicite.net";
    const message =
      result.status === "published"
        ? `公開しました：${result.groupName ?? ""}${(result.setlistCount ?? 1) > 1 ? ` ${result.setlistCount}公演` : ""}（${result.songs}曲、Spotifyリンク${result.spotifyLinked}曲）`
        : result.status === "queued"
          ? "受け付けました（読み取り待ち）"
          : REASON_LABEL[result.pendingReason ?? ""] ?? "保留しました";
    return NextResponse.json({
      ok: true,
      ...result,
      url: result.setlistId ? `${base}/setlist/${result.setlistId}` : null,
      message,
    });
  } catch (error) {
    console.error("[api/setlist/ingest]", error);
    return NextResponse.json(
      { ok: false, message: error instanceof Error ? error.message : "処理に失敗しました" },
      { status: 500 },
    );
  }
}
