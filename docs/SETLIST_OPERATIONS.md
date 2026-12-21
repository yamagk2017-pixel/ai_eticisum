# セットリー（/setlist）運用手順

テーブル定義・適用記録・元に戻す手順は `docs/SETLIST_DB_MIGRATION.md` を参照。

セットリーは、X のセトリ投稿の URL を送るだけで、IMDB 登録グループのセットリストを公開する機能。画像・本文の読み取りは、運営者の Mac で動く Claude Code が行う（OpenAI API は既定で使わない。5章）。Sanity は使わず、データはすべて Supabase の `imd.setlist*` にある。管理画面はなく、修正はチャットで AI に指示して行う。

## 1. 仕組み

1. 共有ボタンから `POST /api/setlist/ingest` に URL が届く（合言葉 `SETLIST_INGEST_TOKEN` 必須）。
2. 投稿の本文と画像を取得する（react-tweet の公開埋め込み用エンドポイント。X API は使わない）。
3. サイトは受け付けた投稿を「読み取り待ち」（`status = 'queued'`、`extraction` が空）として保存するだけ。運営者の Mac の Claude Code に「セトリ処理して」と頼むと、スキル `.claude/skills/setlist-process/SKILL.md` に沿って本文と画像からセトリ・イベント名・日時・会場・共演者を読み取る。本文や画像に曲目が無く、本文のリンク先が Spotify のプレイリストなら、その曲順をセトリとして使う（埋め込みページから読むので API キーは不要。アンコールの区切りや SE・MC は本文・画像に書かれている場合だけ反映）。昼の部・夜の部など1投稿に複数公演があれば公演ごとに別のセトリにし、イベント名の後ろに「（昼の部）」のように付ける（`setlists.part_index` で区別）。フェスなどで同じイベントに複数回出演したとき（「ライブ①」「ライブ②」など）は、1ページの中を「1回目のライブ」「2回目のライブ」の見出し（セクション。各回の時刻・ステージ付き）で分ける（`setlists.sections` と `setlist_songs.section`。別の投稿で届いた2回目は `setlist_add_section` で既存のページに足す）。生誕コラボやソロコーナーなど公演内のステージは、その公演のセトリに含める（他の出演者だけのセトリは載せない）。昼夜公演や特別企画のような変則的な投稿は、AI の読み取りが完全でない前提で、公開後にチャットから直す。読み取った結果は `imd.setlist_save_extraction` で保存・公開する（以下 4〜6 の判定はスキルの手順と関数が行う）。環境変数 `SETLIST_AI_EXTRACTION=openai` を Vercel に設定したときだけ、以前のように OpenAI（`SETLIST_OPENAI_MODEL`、既定 `gpt-5.4-mini`）がその場で読み取る。
4. グループを次の順で決める。決まれば公開、決まらなければ保留。
   1. チャットで指定したグループ
   2. 投稿者が `imd.external_ids`（service = `x`）に登録された公式アカウント
   3. 以前に覚えたメンバー・スタッフのアカウント（`imd.setlist_member_accounts`）
   4. 運営者（合言葉）が送った投稿に限り、AI が IMDB のグループ一覧から選んだグループ（略称や表示名も手がかりにする）
   公式以外のアカウントで公開したときは、そのアカウントを `imd.setlist_member_accounts` に覚え、次から 3 で判定する。
5. 開催日が書かれていなければ、TicketDive で同グループの投稿日当日か前日のイベントが 1 件だけ見つかった場合に補完する。
6. Spotify の楽曲一覧（`imd.setlist_spotify_tracks`、7日ごとに更新）と、表記ゆれを揃えたうえで完全一致した曲だけリンクする。同じ曲名がシングルとアルバムなど複数のリリースにあるときは、一番新しいリリースにリンクする。
7. 毎朝 6:00 JST の Cron（`/api/setlist/process`）が、最近のセトリの Spotify リンクを更新する（取得失敗の再処理もここで行い、読み取りは Claude Code 待ちに回す）。

## 2. 環境変数（Vercel）

| 変数 | 用途 |
| --- | --- |
| `SETLIST_INGEST_TOKEN` | 送信用の合言葉（16文字以上のランダム文字列）。新規 |
| `SETLIST_AI_EXTRACTION` | 任意。`openai` のときだけ OpenAI でその場で読み取る。未設定なら Claude Code 待ち（既定） |
| `SETLIST_OPENAI_MODEL` | 任意。OpenAI を使うときのモデル |
| `OPENAI_API_KEY` / `SPOTIFY_CLIENT_ID` / `SPOTIFY_CLIENT_SECRET` / `SUPABASE_SERVICE_ROLE_KEY` / `CRON_SECRET` | 既存のものを使う |

## 3. 共有ボタンの設定

### iPhone（ショートカット）

1. 「ショートカット」アプリで新規ショートカットを作り、名前を「セットリーに送る」にする。
2. 詳細設定で「共有シートに表示」をオンにし、入力の種類を「URL」と「テキスト」にする。
3. アクション「URLの内容を取得」を追加し、次のように設定する。
   - URL: `https://www.musicite.net/api/setlist/ingest`
   - 方法: POST
   - ヘッダ: `Authorization` = `Bearer <SETLIST_INGEST_TOKEN>`
   - 本文を要求: JSON、キー `url` = 「ショートカットの入力」
4. アクション「辞書の値を取得」でキー `message` を取り出し、「通知を表示」で表示する。

X アプリで投稿の共有ボタン →「セットリーに送る」をタップすると、「受け付けました（読み取り待ち）」と通知される。公開されるのは、次に Claude Code で「セトリ処理して」を実行したとき。

### Android

1. Chrome で https://www.musicite.net を開き、「ホーム画面に追加」でインストールする。
2. https://www.musicite.net/setlist/share を一度開き、合言葉を保存する。
3. X アプリの共有メニューから「IDOL CROSSING」を選ぶと、自動で送信される。

### PC など

`https://www.musicite.net/setlist/share?url=<投稿URL>` を開く。投稿が取得できないときは、本文を貼り付けて送れる。

X の投稿 URL が2つ以上入った文章（Grok の回答など）を貼って送信すると、URL だけを取り出して1件ずつ読み取り待ちに入れる（同じ投稿は1回だけ。登録済みの投稿は「登録済みです」と出て飛ばされる）。

### Grok でセトリ投稿を探す

1. 毎週土曜にプレイリスト「イマキテアイドル：ジャパン」が更新されたら、Claude Code に「Grok用の質問を作って」と頼む（`.claude/skills/setlist-grok-prompts`）。掲載の約50組を IMDB の公式・メンバーの X アカウント付きで、10組ずつの質問文にする。
2. X アプリの Grok に質問文を1つずつ貼る。
3. Grok の回答をそのまま上の共有フォームに貼って送信する。
4. 「セトリ処理して」で読み取り・公開する。

## 4. チャットでの確認・修正（AI 向け手順）

Supabase（プロジェクト `supabase-buzzttara`）に SQL で接続して作業する。**テーブルを直接 update / delete しない。必ず下の関数を使う。** 関数は変更履歴（`imd.setlist_edits`）を残し、手で直した項目に印（`locked_fields`）を付けて自動処理による上書きを防ぐ。反映はページのキャッシュ更新後、1分以内。

### 探す

```sql
-- 最近のセトリ
select s.id, g.name_ja, s.event_date, s.event_name, s.venue_name
from imd.setlists s join imd.groups g on g.id = s.group_id
order by s.created_at desc limit 20;

-- 1件の曲目（section は出番。setlists.sections の何番目か）
select position, section, title, kind, is_encore, spotify_track_id
from imd.setlist_songs where setlist_id = '<id>' order by position;

-- 保留一覧
select id, pending_reason, author_handle, source_url, candidate_group_id,
       extraction->>'performer_name' as performer, error, created_at
from imd.setlist_submissions where status = 'pending' order by created_at desc;
```

保留の理由: `unofficial_account`（IMDB のグループだが公式アカウント以外の投稿）、`group_unresolved`（IMDB 未登録、または判定不能）、`no_setlist`、`extraction_failed`、`fetch_failed`。

### 直す

| やりたいこと | 関数 |
| --- | --- |
| イベント名・開催日・開演時刻・会場・グループ・公開/非公開を変える | `select imd.setlist_update_field('<id>', 'venue_name', '渋谷WWW');`（項目: `event_name` `event_date`(YYYY-MM-DD) `start_time`(HH:MM) `venue_name` `group_id` `is_published`(true/false)。空文字でブランクに戻す） |
| 曲目を直す（追加・削除・並べ替え・表記） | `select imd.setlist_replace_songs('<id>', '[{"title":"曲名","kind":"song","is_encore":false}, ...]'::jsonb);` 曲目全体を送り直す。`spotify_track_id` を書かなければ自動照合。出番に分けたセトリでは各曲に `"section"`（0から）を付ける（無いと全曲 1回目に入る。分け方ごと直すなら `setlist_replace_sections`） |
| 1ページの中を「1回目のライブ」「2回目のライブ」に分ける・見出しや時刻・ステージを直す | `select imd.setlist_replace_sections('<id>', '[{"label":null,"start_time":"10:00","venue_name":"…","songs":[{"title":"曲名","kind":"song","is_encore":false}, ...]}, {"label":null,"start_time":"15:20","venue_name":"…","songs":[...]}]'::jsonb);` 出番ごとに曲目ごと送り直す。`label` が null なら「N回目のライブ」と表示し、曲番号は出番ごとに 01 から。`null` を送ると見出しを外して1つの曲目に戻す。分けたらページ上部の開演時刻は `setlist_update_field(..., 'start_time', '')` で空にする（各出番の時刻を出すため）。会場も空にすると、各出番のステージ名を並べて表示する |
| 別のセトリ（別ページ）の曲目を、出番として足す | `select imd.setlist_add_section('<残す setlist id>', '{"label":null,"start_time":"15:20","venue_name":"…","songs":[...]}'::jsonb);` のあと、足した側を `setlist_update_field('<もう一方>', 'is_published', 'false')` で非公開にする（削除しない） |
| 1曲の Spotify リンクを付ける・外す | `select imd.setlist_set_song_spotify('<id>', <曲順>, '<track id>');`（外すときは `null`） |
| 共演者を直す | `select imd.setlist_replace_costars('<id>', '[{"name":"…","group_id":null}]'::jsonb);` |
| 保留をグループに紐づけて今すぐ公開 | `select imd.setlist_publish_pending('<submission id>', '<group id>');` 保存済みの抽出結果からその場で公開し、新しい setlist id を返す。投稿者が公式以外なら `setlist_member_accounts` に覚える。開催日が投稿に無ければブランクのまま（TicketDive 補完はしない。必要なら `setlist_update_field` で入れる）。Spotify リンクはキャッシュ済みの曲だけ即時、残りは翌朝の Cron で付く |
| 保留を最初から処理し直す（取得失敗だった） | `select imd.setlist_requeue_submission('<submission id>', '<group id>');` → 翌朝の Cron、または同じ投稿を共有ボタンから送り直すと本文・画像を取り直し、読み取り待ちになる |
| AI の読み取りをやり直す（昼夜が混ざった、曲が抜けたなど） | `select imd.setlist_reextract_submission('<submission id>', '<group id>');` 保存済みの抽出結果を消して読み取り待ちにする。次の「セトリ処理して」で読み直し、公開済みのセトリを上書きする（手で直した項目はそのまま）。公演が減った場合、余ったセトリは残るので `setlist_update_field(..., 'is_published', 'false')` で非公開にする |
| メンバーのアカウントを登録・修正する | `insert into imd.setlist_member_accounts (handle, group_id, source) values (lower('<handle>'), '<group id>', 'manual') on conflict (handle) do update set group_id = excluded.group_id, source = 'manual';`（削除は `delete from imd.setlist_member_accounts where handle = lower('<handle>');`） |
| 保留を破棄 | `select imd.setlist_discard_submission('<submission id>');` |
| 修正を取り消す | `select id, action, field, before, after from imd.setlist_edits where setlist_id = '<id>' order by id desc;` で履歴を見て `select imd.setlist_revert_edit(<edit id>);` |

Spotify の track id は `imd.setlist_spotify_tracks`（`group_id` で絞る）から探す。

## 5. Claude Code での読み取り（Mac）

### 初回の準備

1. Mac でこのリポジトリを最新にし（`git pull`）、そのフォルダで Claude Code を開く。
2. リポジトリの `.mcp.json` にある Supabase の接続（`supabase`）を使うか聞かれたら許可する。
3. Claude Code で `/mcp` を開き、`supabase` を選んで Supabase にログインする（ブラウザが開く）。プロジェクト `oslpycadjyhnldloxvyl` のデータベース操作だけに絞ってある。

### 実行

- Claude Code に「セトリ処理して」と頼む。読み取り待ちを最大20件まとめて処理し、公開・保留の結果と URL を報告する。
- 画像の読み取りは Claude のプラン枠を使う。API 料金はかからない。
- 定期実行したい場合は、Claude デスクトップアプリの予定タスク（スケジュール）で、このフォルダを指定して「セトリ処理して」を登録する。Mac が起動していてアプリが動いているときだけ実行される。

### 読み取り結果の保存に使う関数

| 関数 | 用途 |
| --- | --- |
| `imd.setlist_save_extraction(submission_id, extraction jsonb, group_id, actor)` | 読み取り結果を保存して公開する。中で `setlist_publish_pending` を呼ぶので、公演ごとの分割・メンバーアカウントの学習・Spotify 照合も同じ動きになる。公開した最初の setlist id を返す |
| `imd.setlist_hold_submission(submission_id, reason, note, extraction, candidate_group_id, actor)` | セトリでない投稿、グループが決められない投稿などを保留にする。`reason` は保留の理由の5種類のどれか |
