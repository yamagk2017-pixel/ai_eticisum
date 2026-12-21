<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## ランキング告知の生成

「今日のランキングを作って」などの生成依頼は、`.cursor/rules/daily-rankings.mdc` と `docs/DAILY_RANKINGS_GENERATION.md` に従い、イマキテのデイリーとナンダッテの最新アップデートの両方を対象にする。

## ニュース記事の編集

ニュース記事の作成・取り込み・編集には、`.cursor/rules/news-editorial.mdc` を共通で適用する。原稿内のオフィシャル情報のリンク集は、右カラムと重複するため記事本文に掲載しない。

## セットリー（/setlist）

セットリストの確認・修正・保留の処理を頼まれたら、`docs/SETLIST_OPERATIONS.md` の手順に従う。テーブルを直接書き換えず、`imd.setlist_*` の関数だけを使う。「セトリ処理して」と頼まれたら、`.claude/skills/setlist-process/SKILL.md` に従って読み取り待ちの投稿を処理する。「Grok用の質問を作って」と頼まれたら、`.claude/skills/setlist-grok-prompts/SKILL.md` に従う。
