---
name: setlist-process
description: セットリー（/setlist）の「読み取り待ち」の投稿を、画像・本文・リンク先の Spotify プレイリストから読み取ってセトリとして登録・公開する。「セトリ処理して」「セットリーの読み取り待ちを処理して」と頼まれたとき、または定期実行で使う。
---

# セットリー: 読み取り待ちの投稿を処理する

共有ボタンから届いた X の投稿は、サイトでは保存だけされ（`status = 'queued'`、`extraction` が空）、ここで Claude Code が画像と本文（本文のリンク先が Spotify のプレイリストならその曲順も）を読んで登録する。OpenAI API は使わない。

## 前提

- Supabase の MCP（このリポジトリの `.mcp.json` の `supabase`、本番プロジェクト `oslpycadjyhnldloxvyl`）につながっていること。つながっていなければ、ユーザーに `/mcp` で supabase を認証してもらう。
- DB は `execute_sql` で操作する。**テーブルを直接 insert / update / delete しない。** 書き込みは下の `imd.setlist_*` 関数だけを使う（SELECT は自由）。
- 画像は `curl` でダウンロードして Read で見る。

## 手順

### 1. 読み取り待ちを取得する

```sql
select id, source_url, author_handle, author_name, submitted_by, posted_at,
       raw_text, image_urls, forced_group_id
  from imd.setlist_submissions
 where status = 'queued' and extraction is null
 order by created_at
 limit 20;
```

0件なら「読み取り待ちはありません」と報告して終わる。

`status = 'queued'` で `extraction` がある投稿（チャットでグループを指定して再処理待ちにしたもの）は、読み直さずに `select imd.setlist_publish_pending('<id>');` で公開してよい。

### 2. 投稿を読む（1件ずつ）

```bash
mkdir -p /tmp/setlist/<id> && cd /tmp/setlist/<id>
curl -sL -o 1.jpg "<image_urls[0]>?name=large"   # 画像の数だけ
```

`raw_text`（本文）と全画像を見る。画像も本文も無い投稿は `fetch_failed` で保留にする（手順 6）。

#### Spotify のプレイリストにセトリがある場合

本文や画像に曲目が無く、本文にリンクがあるときは、リンク先を確かめる。X の本文のリンクは `https://t.co/...` に短縮されているので、行き先を調べる（`spotify.link/...` も同じ方法で開ける）:

```bash
curl -sIL -o /dev/null -w '%{url_effective}\n' "https://t.co/xxxx"
```

行き先が `https://open.spotify.com/playlist/<playlist id>`（`/intl-ja/playlist/...` なども同じ）なら、埋め込みページから曲順を取り出す（ログインも API キーも要らない）:

```bash
curl -sL "https://open.spotify.com/embed/playlist/<playlist id>" -o playlist.html
python3 - <<'PY'
import json, re
html = open("playlist.html", encoding="utf-8").read()
data = json.loads(re.search(r'<script id="__NEXT_DATA__"[^>]*>(.*?)</script>', html, re.S).group(1))
entity = data["props"]["pageProps"]["state"]["data"]["entity"]
print("playlist:", entity.get("name") or entity.get("title"))
for i, t in enumerate(entity["trackList"], 1):
    print(i, t.get("title"), "/", t.get("subtitle"))
PY
```

構造が変わって取り出せないときは、`playlist.html` を `"trackList"` や `"title"` で検索して読む。それでも曲順が取れなければ `fetch_failed` で保留にし、「プレイリストを読めなかった」とひとこと残す。

- プレイリストの並び順をそのまま披露順として `songs` に入れる（`kind: "song"`）。曲名は Spotify の表記のまま写す。
- `sources.songs = "spotify_playlist"` にする。
- アンコールの区切り、SE・MC はプレイリストからは分からないので、本文や画像に書かれている場合だけ反映する（書かれていなければ全曲 `is_encore: false`）。
- プレイリストに複数の出演者の曲が混ざっていて、イベント全体のまとめと分かるときは、そのグループの曲（`subtitle` がグループ名のもの）だけを入れる。
- 本文や画像にも曲目があるときは、そちらを正とする（プレイリストは曲名の確認に使ってよいが、書き換えない）。食い違いがあれば報告する。
- イベント名・日付・会場は、本文・画像に書かれていればそれを使う。プレイリスト名に書かれていれば使ってよい（sources は `"text"`）。無ければ手順 5 で補う。
- 報告では、プレイリストから読んだことを書く。

### 3. 読み取りのルール

次の形の JSON を作る（`setlist_save_extraction` に渡す）。

```json
{
  "is_setlist": true,
  "performer_name": "投稿の表記のままのグループ名",
  "imdb_group_name": "imd.groups.name_ja の表記、または null",
  "event_name": "イベント名 または null",
  "event_date": "YYYY-MM-DD または null",
  "venue_name": "会場 または null",
  "performances": [
    {
      "label": "昼の部 / 夜の部 / 1部 など。公演が1つなら null",
      "start_time": "HH:MM または null",
      "songs": [{ "title": "曲名", "kind": "song", "is_encore": false }]
    }
  ],
  "costars": ["共演者名"],
  "sources": {
    "event_name": "text|image|ticketdive|null", "event_date": "text|image|ticketdive|null",
    "start_time": "text|image|null", "venue_name": "text|image|ticketdive|null",
    "songs": "text|image|spotify_playlist|null", "costars": "text|image|null"
  }
}
```

- 書かれていない情報は推測せず null。`event_date` は本文か画像に日付が明記されている場合だけ（月日だけなら投稿日から年を補ってよい）。投稿日そのものを開催日にしない。
- 曲名は書かれている表記をそのまま写す。補正・翻訳・推測をしない。「M1.」などの番号は除く。
- SE・overture・登場曲は `kind: "se"`、MC は `"mc"`、曲でないその他は `"other"`。「EN」「アンコール」以降は `is_encore: true`。
- 1日に昼の部・夜の部、1部・2部などがあり別々のセットリストなら、`performances` を公演ごとに分け、`label` に投稿の表記を入れる。
- **同じイベントの中でグループが複数回ステージに立った**とき（フェスの「ライブ①」「ライブ②」、メインステージとサブステージ、時間を空けた2回目の出番など）は、公演を分けずに **1つの `performances` の中を `sections` に分ける**。1ページの中に「1回目のライブ」「2回目のライブ」の見出しで並ぶ。
  ```json
  "performances": [{
    "label": null, "start_time": null,
    "sections": [
      { "label": null, "start_time": "10:00", "venue_name": "代々木公園イベント広場 特設ステージ", "songs": [ … ] },
      { "label": null, "start_time": "15:20", "venue_name": "代々木公園野外ステージ", "songs": [ … ] }
    ]
  }]
  ```
  - `sections` を使うときは `songs` を書かない（各 section の `songs` に入れる）。曲番号は section ごとに 01 から振られる。
  - section の `label` は通常 null（ページでは「1回目のライブ」「2回目のライブ」と出る）。「特典会ステージ」のように出番に固有の名前があるときだけ入れる。「①」「ライブ②」のような番号だけの表記は入れない。
  - section ごとの時刻・ステージ（会場）は section の `start_time` / `venue_name` に入れる。トップの `venue_name` は全ステージ共通の会場（例: 「代々木公園」と明記されている）があるときだけ。無ければ null（ページでは各ステージ名を並べて表示する）。performance の `start_time` は null にする。
  - 見分け方: 別料金・入れ替え制の「昼の部」「夜の部」「1部」「2部」は別公演（`performances` を分ける。別ページ）。1つのイベント（フェス・対バン）の中での出番の繰り返しは `sections`（同じページ）。迷ったら `sections` にして報告する。
- 生誕コラボ・ソロコーナー・特別ユニットなど、グループの公演の中で行われたステージは、その公演の `songs` に披露順で含める。どの公演か判断できなければ、画像や本文の並び順で直前の公演に入れる。他の出演者だけのセトリは含めない。
- `costars` は同じ公演の他の出演者（対バン・フェス）。グループ自身は含めない。
- セトリが無い投稿（告知など）は保存せず、`no_setlist` で保留にする。

### 4. グループを決める

次の順で決める。どれでも決まらなければ保留（手順 6）。

1. `forced_group_id` があればそれ。
2. 投稿者が公式アカウント:
   ```sql
   select group_id from imd.external_ids
    where service = 'x'
      and (lower(regexp_replace(coalesce(external_id,''), '^@', '')) = lower('<author_handle>')
           or lower(regexp_replace(coalesce(url,''), '/+$', '')) like '%/' || lower('<author_handle>'));
   ```
3. 学習済みのメンバー・スタッフのアカウント:
   `select group_id from imd.setlist_member_accounts where handle = lower('<author_handle>');`
4. `submitted_by = 'owner'`（運営者の送信）のときだけ、グループ名で IMDB から探す。略称・愛称・ハッシュタグ・投稿者の表示名（「名前(グループ略称)」など）も手がかりにしてよいが、**IMDB に実在し、確信が持てる場合だけ**。
   ```sql
   select id, name_ja, slug from imd.groups
    where deleted_at is null and name_ja ilike '%<キーワード>%' limit 20;
   ```
   - 確信が持てない、または IMDB に無い → `group_unresolved` で保留（候補があれば `p_candidate_group_id` に入れる）。
   - `submitted_by` が owner 以外で、名前でしか決まらない → `unofficial_account` で保留。

### 5. 開催日を補う（`event_date` が null のときだけ）

投稿日（`posted_at` を JST にした日付）と前日に、そのグループのイベントがちょうど1件だけあれば使う。

```sql
select event_name, event_date, venue_name, event_url from public.events
 where group_id = '<group id>'
   and event_date in ('<投稿日 JST>', '<前日>');
```

- 1件だけ → `event_date` に入れて `sources.event_date = "ticketdive"`。`event_name` / `venue_name` が null ならそれも入れ、sources を `"ticketdive"` にする。
- 0件・2件以上 → null のまま（推測しない）。

### 6. 登録する

**同じイベントの別の出番が、別の投稿で届いたとき**（「ライブ①」のセトリが公開済みで、あとから「ライブ②」の投稿が来たなど）は、新しいページを作らず既存のセトリに出番を足す。同じグループ・同じ開催日のセトリを探し、イベント名が同じ（「（ライブ①）」などの番号を除いて一致する）ものがあれば使う:

```sql
select id, event_name, start_time, venue_name, sections from imd.setlists
 where group_id = '<group id>' and event_date = '<開催日>' and is_published
 order by created_at;
```

```sql
select imd.setlist_add_section('<既存の setlist id>',
  $json$ { "label": null, "start_time": "15:20", "venue_name": "…", "songs": [ … ] } $json$::jsonb,
  '<submission id>', $json$<手順3の JSON>$json$::jsonb);
```

既存のセトリに見出しが無ければ、元の曲目が「1回目のライブ」（元の開演時刻・会場もそちらへ移る）、足した分が「2回目のライブ」になる。曲目は手で直した扱い（自動で上書きされない）になる。足した出番は、時刻順になるよう `setlist_replace_sections` で並べ替えてよい（`docs/SETLIST_OPERATIONS.md`）。どれに足すか確信が持てなければ、通常どおり新しく公開し、「同じイベントの別の出番かもしれない」と報告する。

それ以外は、通常どおり公開する。

公開する（公演ごとにセトリができ、手で直した項目は上書きされない。Spotify リンクはキャッシュ済みの曲だけ即時、残りは毎朝 6:00 の定期処理で付く）:

```sql
select imd.setlist_save_extraction('<submission id>', $json$<手順3の JSON>$json$::jsonb, '<group id>');
```

保留にする（理由: `no_setlist` / `group_unresolved` / `unofficial_account` / `fetch_failed` / `extraction_failed`）:

```sql
select imd.setlist_hold_submission('<submission id>', '<理由>', '<運営者向けのひとこと>',
                                   $json$<読み取れた JSON。無ければ null>$json$::jsonb, <候補 group id または null>);
```

### 7. 報告する

1件ずつ、結果を短く報告する。

- 公開: グループ名、イベント名、公演数（ステージを分けたなら出番の数）、曲数、URL `https://www.musicite.net/setlist/<setlist id>`（公演が複数なら `select id, event_name from imd.setlists where submission_id = '<id>' order by part_index;` で全部）
- 保留: 理由と、運営者が判断すべきこと（例: 「IMDB に該当グループが無い」「昼夜の区切りが不明」）

読み取りに自信が無い箇所（かすれた曲名、区切りが曖昧など）があれば、公開したうえでその点を報告する（後でチャットから直せる。直し方は `docs/SETLIST_OPERATIONS.md`）。

作業後は `/tmp/setlist` を消してよい。
