---
name: setlist-grok-prompts
description: セットリー（/setlist）のセトリ投稿を X の Grok で探すための質問文を作る。毎週土曜に入れ替わる「イマキテアイドル：ジャパン」プレイリストの約50組を IMDB と照合し、公式・メンバーの X アカウントを添えて10組ずつの質問文にする。「Grok用の質問を作って」「Grokでセトリを探す質問文を作って」と頼まれたときに使う。
---

# セットリー: Grok 用のセトリ探し質問文を作る

X アプリ内の Grok（ユーザーの X アカウントで使える。API ではないので料金はかからない）に貼る質問文を作る。Grok にはセトリの中身ではなく **元の投稿 URL** を返させる。返ってきた URL は共有フォームにまとめて貼れば読み取り待ちに入り、あとは「セトリ処理して」（`setlist-process`）で読み取り・公開する。

## 前提

- Supabase の MCP（`.mcp.json` の `supabase`、本番プロジェクト `oslpycadjyhnldloxvyl`）につながっていること。このスキルは **SELECT だけ** で、DB には何も書き込まない。
- 対象グループの元データは、アイドルクロッシングのシステムが毎週更新している `ihc.release_playlist_projects`（slug `imakite-idol-japan`）。Spotify プレイリスト https://open.spotify.com/playlist/6ACBBRFex0KOvF1V82ppvH の中身と同じで、`current_tracks` の各曲に IMDB の `group_id` が入っている。

## 手順

### 1. 対象グループと X アカウントを取り出す

```sql
with p as (
  select updated_at, current_tracks from ihc.release_playlist_projects where slug = 'imakite-idol-japan'
), t as (
  select min(e.ord)::int as ord, e.v->>'group_id' as gid, min(e.v->>'group_name') as playlist_name
    from p, jsonb_array_elements(p.current_tracks) with ordinality e(v, ord)
   group by e.v->>'group_id'
)
select t.ord, coalesce(g.name_ja, t.playlist_name) as name, g.id as group_id,
       (select string_agg(distinct coalesce(nullif(regexp_replace(x.external_id, '^@', ''), ''),
                                            substring(x.url from '(?:x|twitter)\.com/([A-Za-z0-9_]{1,15})')), ' ')
          from imd.external_ids x where x.group_id = g.id and x.service = 'x') as official,
       (select string_agg(m.handle, ' ' order by m.handle)
          from imd.setlist_member_accounts m where m.group_id = g.id) as members,
       (select max(s.event_date) from imd.setlists s where s.group_id = g.id and s.is_published) as last_setlist_date,
       (select updated_at from p) as playlist_updated_at
  from t left join imd.groups g on g.id::text = t.gid and g.deleted_at is null
 order by t.ord;
```

- `playlist_updated_at` が7日以上前なら、プレイリストの更新が止まっているかもしれないとひとこと添える（そのまま作ってよい）。
- `group_id` が null のグループ（IMDB に無い・削除済み）は質問文から外し、報告で名前を挙げる。
- 1行も返らないときは、Spotify の埋め込みページから取り出す（ログイン・API キー不要）。アーティスト名（`subtitle`）で `imd.groups.name_ja` と照合する:
  ```bash
  curl -sL "https://open.spotify.com/embed/playlist/6ACBBRFex0KOvF1V82ppvH" -o /tmp/imakite.html
  python3 - <<'PY'
  import json, re
  html = open("/tmp/imakite.html", encoding="utf-8").read()
  data = json.loads(re.search(r'<script id="__NEXT_DATA__"[^>]*>(.*?)</script>', html, re.S).group(1))
  for t in data["props"]["pageProps"]["state"]["data"]["entity"]["trackList"]:
      print(t.get("subtitle"))
  PY
  ```

### 2. 期間を決める

- 既定は **今日（JST）を含む直近7日間**（例: 今日が 12/21 なら 12/15〜12/21）。ユーザーが期間や「先週末だけ」などを指定したらそれに従う。
- 日付は「12月15日〜12月21日」のように月日で書き、年もはっきりさせたいときは年を付ける。

### 3. 質問文を作る

グループをプレイリストの順に **10組ずつ** に分け、組ごとに次の質問文を1つ作る（50組なら5つ）。各質問文はそのままコピーできるように、それぞれコードブロック（```）に入れる。

```
次のアイドルグループについて、{開始日}〜{終了日}（日本時間）に行われたライブのセットリスト（曲目）が載っているX（旧Twitter）の投稿を探してください。

対象グループ（カッコ内はそのグループのXアカウント）:
1. SOMOSOMO（@somo2_official）
2. あくまで天使
3. UtaGe!（@info_UtaGe、メンバー @utage_papico）
…

条件:
- 本文か画像に曲目が載っている投稿だけ。告知・感想・チケット情報だけの投稿は除く
- 上のアカウントや、メンバー・運営スタッフの投稿を優先。無ければファンの投稿でもよい
- 1公演につき1投稿。同じ公演の投稿が複数あれば公式を優先
- 投稿URLは実際に存在するものだけを書き、推測で作らない
- 見つからなかったグループは「なし」と書く

回答の形式（1投稿1行、余計な説明は不要）:
グループ名 | 公演日 | イベント名 | 投稿URL（https://x.com/ユーザー名/status/数字）
```

- アカウントは、公式（`official`）とメンバー（`members`）があるときだけ添える。無いグループは名前だけにする（Grok が名前で探す）。
- グループ名は `imd.groups.name_ja` の表記のまま。

### 4. ユーザーへの出し方

1. ひとことの前置き（対象の組数、期間、プレイリストの更新日、IMDB に無くて外したグループ）。
2. 質問文（コードブロック）を順に。
3. 最後に使い方を短く:
   - X アプリの Grok に1つずつ貼る。
   - Grok の回答をそのまま全部コピーして、https://www.musicite.net/setlist/share に貼って「送信」。回答の中の X の投稿 URL だけが取り出され、まとめて読み取り待ちに入る（登録済みの投稿は自動で飛ばされる）。
   - 送り終えたら「セトリ処理して」。

参考情報として、`last_setlist_date` が期間内のグループ（セットリーに既にその週のセトリがある）は、前置きで「登録済み: ○○（12/20）」のように挙げてよい。質問文からは外さない（別の公演が見つかることがあるため）。

## 注意

- Grok は網羅的ではない。見つからない・古い投稿や実在しない URL が混ざることがある。実在しない URL は共有フォームでは受け付けられても、「セトリ処理して」で `fetch_failed` として保留になるだけなので、事前の確認は不要。
- ファンの投稿は、共有フォーム（運営者の送信）から送るとグループ名で IMDB と照合される（`setlist-process` の手順 4）。
