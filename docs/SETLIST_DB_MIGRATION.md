# セットリー（/setlist）データベースのマイグレーション

セットリーのデータは、Supabase（プロジェクト `supabase-buzzttara`）の `imd` スキーマに置く。定義の正本は `supabase/migrations/20261211120000_setlist_mvp.sql`。新しいスキーマを作ると Supabase の API 公開設定の変更が必要になるため、既存の `imd` に `setlist` の接頭辞付きで置いている。

## 1. 本番への適用記録

| 日時（JST） | Supabase 側の履歴名（version） | 内容 |
| --- | --- | --- |
| 2026-12-11 20:49 | `setlist_mvp_tables`（20261211114937） | テーブル6つ、インデックス、RLS とポリシー、権限、`setlist_normalize_title` |
| 2026-12-11 20:50 | `setlist_mvp_functions`（20261211115017） | 照合関数と修正用の関数8つ、実行権限 |
| 2026-12-11 21:36 | `setlist_member_accounts`（20261211123651） | `imd.setlist_member_accounts` の追加、`setlist_submissions.author_name` の追加（`20261211123000_setlist_member_accounts.sql`） |
| 2026-12-11 21:39 | `setlist_publish_pending`（20261211123947） | 保留をその場で公開する関数 `imd.setlist_publish_pending` の追加（`20261211124500_setlist_publish_pending.sql`） |
| 2026-12-11 22:16 | `setlist_performances`（20261211131618） | `setlists.part_index` の追加、`setlist_publish_pending` の複数公演対応、`setlist_reextract_submission` の追加（`20261211140000_setlist_performances.sql`） |
| 2026-12-11 22:31 | `setlist_claude_reader`（20261211133135） | Claude Code での読み取り用に `setlist_save_extraction` と `setlist_hold_submission` を追加（`20261211150000_setlist_claude_reader.sql`） |
| 2026-12-11 23:48 | `setlist_match_newest_release` | `setlist_match_spotify` を、同じ曲名が複数あるとき一番新しいリリースに付けるよう変更（`20261211160000_setlist_match_newest_release.sql`） |
| 2026-12-13 00:45 | `setlist_sections` | `setlists.sections` と `setlist_songs.section` の追加、`setlist_publish_pending` の出番（sections）対応、`setlist_replace_songs` / `setlist_revert_edit` の更新、`setlist_replace_sections` と `setlist_add_section` の追加（`20261212160000_setlist_sections.sql`） |

最初のファイル（`20261211120000_setlist_mvp.sql`）は、本番では2回に分けて適用した。中身はファイルと同じ（コメントのみ省略）。そのため、Supabase 側の履歴名とリポジトリのファイル名は一致しない。新しい環境に作るときは、ファイル1本を適用すればよい。

## 2. テーブル

### `imd.setlist_submissions`：受け付けた URL・本文の全件

| カラム | 意味 |
| --- | --- |
| `id` | 受付 ID |
| `tweet_id` | X の投稿 ID（一意。同じ投稿の二重登録を防ぐ） |
| `source_url` / `source_kind` | 投稿 URL / `x` か `text`（本文の貼り付けのみ） |
| `author_handle` / `posted_at` | 投稿者の X アカウント / 投稿日時 |
| `raw_text` / `image_urls` | 本文 / 添付画像の URL |
| `extraction` | AI の読み取り結果（JSON）。空なら読み取り待ち。Claude Code が読んだときは `reader` = `claude` が入る |
| `status` | `processing` `queued`（再処理待ち） `published` `pending`（保留） `discarded` |
| `pending_reason` | 保留の理由: `unofficial_account` `group_unresolved` `no_setlist` `extraction_failed` `fetch_failed` |
| `candidate_group_id` | 公式以外の投稿で、名前から推定したグループ |
| `forced_group_id` | チャットで指定したグループ（投稿者に関係なくこのグループで公開） |
| `error` / `submitted_by` | エラー内容 / 送信者 |
| `setlist_id` | 公開したセトリ |

### `imd.setlists`：公開するセトリ 1 件

| カラム | 意味 |
| --- | --- |
| `group_id` | IMDB のグループ（必須） |
| `part_index` | 1投稿に複数公演があるときの順番（0から）。`submission_id` と組で一意 |
| `event_name` / `event_date` / `start_time` / `venue_name` | イベント名 / 開催日 / 開演時刻（HH:MM） / 会場。取れなければ null |
| `source_url` / `source_tweet_id` | 出典の投稿 |
| `ticketdive_event_url` | TicketDive で補完したときのイベント URL |
| `is_published` | 公開中か |
| `field_sources` | 各項目の出どころ（`text` `image` `ticketdive` `manual`） |
| `sections` | 同じイベントでの複数回の出番の見出し（`[{label, start_time, venue_name}]`）。null なら見出しなしの1つの曲目。`label` が null の出番は「N回目のライブ」と表示する |
| `locked_fields` | 手で直した項目。自動処理はここにある項目を上書きしない（`songs` は出番の分け方も含む） |

### `imd.setlist_songs`：曲目

`position`（曲順。出番をまたいで通し番号）、`section`（出番。`setlists.sections` の何番目か、0から）、`title`（原文のまま）、`kind`（`song` `se` `mc` `other`）、`is_encore`、`spotify_track_id`、`spotify_locked`（手で付け外ししたリンクは自動照合で変えない）。

### `imd.setlist_costars`：共演者

`position`、`name`（原文のまま）、`group_id`（IMDB にいれば）。

### `imd.setlist_spotify_tracks`：グループごとの Spotify 楽曲一覧

`group_id`、`track_id`、`name`、`normalized_name`（`setlist_normalize_title(name)` から自動生成）、`album_release_date`、`fetched_at`。7日ごとに取り直す。

### `imd.setlist_member_accounts`：公式以外でセトリを投稿するアカウント

`handle`（小文字）、`group_id`、`source`（`learned` = 公開時に自動で記録、`manual` = チャットで登録）、`created_at`。メンバーやスタッフの個人アカウントからの投稿を、次から自動でグループに紐づけるために使う。

### `imd.setlist_edits`：変更履歴

`setlist_id` または `submission_id`、`action`、`field`、`before`、`after`、`actor`、`created_at`。`setlist_revert_edit` はこの `before` に戻す。

## 3. アクセス権

- 匿名（`anon` / `authenticated`）が読めるのは、公開中（`is_published = true`）の `setlists`、`setlist_songs`、`setlist_costars` だけ。
- 受付・楽曲一覧・履歴のテーブルと、すべての関数（`setlist_normalize_title` を除く）は `service_role` だけが使える。
- 2026-12-11 の Supabase のセキュリティチェックで、新しい関数が匿名・ログインユーザーから呼べないことを確認した。

## 4. 関数

| 関数 | 用途 |
| --- | --- |
| `setlist_normalize_title(text)` | 曲名の正規化（NFKC、小文字化、空白と記号の除去。「ー」は残す） |
| `setlist_match_spotify(setlist_id)` | 正規化後に完全一致した曲にリンクを付ける。同じ曲名が複数のリリース（シングルとアルバムなど）にあるときは、一番新しいリリースの曲にする |
| `setlist_update_field` / `setlist_replace_songs` / `setlist_set_song_spotify` / `setlist_replace_costars` | チャットからの修正 |
| `setlist_replace_sections` / `setlist_add_section` | 出番（1回目のライブ・2回目のライブ）の分け直し / 既存のセトリに出番を足す |
| `setlist_section_meta(jsonb)` | 内部用。出番の見出し項目だけを取り出す |
| `setlist_publish_pending` | 保留を保存済みの抽出結果からその場で公開（メンバーアカウントも学習） |
| `setlist_requeue_submission` / `setlist_discard_submission` | 保留の再処理・破棄 |
| `setlist_reextract_submission` | 保存済みの AI 抽出結果を消して再処理待ちにする |
| `setlist_save_extraction` | Claude Code が読み取った結果を保存して公開する |
| `setlist_hold_submission` | Claude Code が判断できなかった投稿を保留にする |
| `setlist_revert_edit` | 修正の取り消し |

使い方は `docs/SETLIST_OPERATIONS.md` を参照。

## 5. 元に戻す手順

セットリーをすべて削除する場合（データも消える）。先に Vercel の Cron（`/api/setlist/process`）と環境変数 `SETLIST_INGEST_TOKEN` を外しておく。

```sql
drop function if exists
  imd.setlist_add_section(uuid, jsonb, uuid, jsonb, text),
  imd.setlist_replace_sections(uuid, jsonb, text),
  imd.setlist_section_meta(jsonb),
  imd.setlist_hold_submission(uuid, text, text, jsonb, uuid, text),
  imd.setlist_save_extraction(uuid, jsonb, uuid, text),
  imd.setlist_reextract_submission(uuid, uuid, text),
  imd.setlist_publish_pending(uuid, uuid, text),
  imd.setlist_revert_edit(bigint, text),
  imd.setlist_discard_submission(uuid, text),
  imd.setlist_requeue_submission(uuid, uuid, text),
  imd.setlist_replace_costars(uuid, jsonb, text),
  imd.setlist_set_song_spotify(uuid, int, text, text),
  imd.setlist_replace_songs(uuid, jsonb, text),
  imd.setlist_update_field(uuid, text, text, text),
  imd.setlist_match_spotify(uuid);

drop table if exists
  imd.setlist_member_accounts,
  imd.setlist_edits,
  imd.setlist_spotify_tracks,
  imd.setlist_costars,
  imd.setlist_songs;

alter table if exists imd.setlist_submissions drop constraint if exists setlist_submissions_setlist_fk;
drop table if exists imd.setlists, imd.setlist_submissions;

drop function if exists imd.setlist_normalize_title(text);
```

`setlist_spotify_tracks` の生成カラムが `setlist_normalize_title` を使うため、関数はテーブルの後に削除する。

## 6. 今後スキーマを変えるとき

新しいファイルを `supabase/migrations/` に追加し、このドキュメントの適用記録に1行足す。適用済みのファイルは書き換えない。
