import { timingSafeEqual } from "crypto";

function same(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Accepts SETLIST_INGEST_TOKEN (share button) or CRON_SECRET (Vercel cron). */
export function isAuthorized(request: Request, bodyToken?: string | null, allowCron = false) {
  const header = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim() ?? "";
  const query = new URL(request.url).searchParams.get("token") ?? "";
  const given = [header, bodyToken ?? "", query].filter(Boolean);
  const accepted = [process.env.SETLIST_INGEST_TOKEN, allowCron ? process.env.CRON_SECRET : undefined].filter(
    (v): v is string => !!v && v.length >= 16,
  );
  return given.some((g) => accepted.some((a) => same(g, a)));
}
