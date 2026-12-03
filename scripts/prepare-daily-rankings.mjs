import { execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";
import { fileURLToPath } from "node:url";

const execFileAsync = promisify(execFile);
const projectDirectory = fileURLToPath(new URL("../", import.meta.url));

async function execute(kind) {
  const args = kind === "imakite"
    ? ["--env-file=.env.local", "--experimental-strip-types", "scripts/prepare-imakite-posts.mts"]
    : ["--experimental-strip-types", "scripts/prepare-nandatte-post.mts"];
  const { stdout } = await execFileAsync(process.execPath, args, {
    cwd: projectDirectory, timeout: 300000, maxBuffer: 1024 * 1024,
  });
  return JSON.parse(stdout);
}

/** Attempt both services independently, keeping successful work if one needs research. */
export async function prepareDailyRankings(run = execute, now = new Date()) {
  const publicationDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" }).format(now);
  const kinds = ["imakite", "nandatte"];
  const outcomes = await Promise.allSettled(kinds.map(async (kind) => {
    const result = await run(kind);
    if (result?.ok !== true || result.publicationDate !== publicationDate) {
      throw new Error("当日分の生成結果を確認できませんでした。");
    }
    return result;
  }));
  const results = Object.fromEntries(outcomes.map((outcome, index) => [kinds[index],
    outcome.status === "fulfilled" ? outcome.value : {
      ok: false, error: outcome.reason?.stderr?.trim() || outcome.reason?.message || "生成に失敗しました。",
    },
  ]));
  return { ok: outcomes.every((outcome) => outcome.status === "fulfilled"), publicationDate, ...results };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length > 2) {
    console.error("使用方法: npm run prepare:daily-rankings");
    process.exitCode = 1;
  } else {
    prepareDailyRankings().then((result) => {
      console.log(JSON.stringify(result, null, 2));
      if (!result.ok) process.exitCode = 1;
    }).catch((error) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    });
  }
}
