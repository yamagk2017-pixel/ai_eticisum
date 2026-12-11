export type ExtractedSong = {
  title: string;
  kind: "song" | "se" | "mc" | "other";
  is_encore: boolean;
};

export type ExtractedPerformance = {
  /** e.g. 昼の部 / 夜の部 / 1部. null when the post has a single show */
  label: string | null;
  start_time: string | null;
  songs: ExtractedSong[];
};

export type SetlistExtraction = {
  is_setlist: boolean;
  performer_name: string | null;
  /** exact name from the IMDB list given in the prompt, or null */
  imdb_group_name: string | null;
  event_name: string | null;
  event_date: string | null;
  start_time: string | null;
  venue_name: string | null;
  /** first show only; kept for extractions saved before performances existed */
  songs: ExtractedSong[];
  /** one entry per show (昼の部・夜の部 etc.); absent in old extractions */
  performances?: ExtractedPerformance[];
  costars: string[];
  /** where each field came from: "text" or "image" */
  sources: {
    event_name: "text" | "image" | null;
    event_date: "text" | "image" | null;
    start_time: "text" | "image" | null;
    venue_name: "text" | "image" | null;
    songs: "text" | "image" | null;
    costars: "text" | "image" | null;
  };
};

const DEFAULT_MODEL = "gpt-5.4-mini";

const nullableString = { type: ["string", "null"] };
const sourceEnum = { anyOf: [{ type: "string", enum: ["text", "image"] }, { type: "null" }] };

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "is_setlist",
    "performer_name",
    "imdb_group_name",
    "event_name",
    "event_date",
    "venue_name",
    "performances",
    "costars",
    "sources",
  ],
  properties: {
    is_setlist: { type: "boolean" },
    performer_name: nullableString,
    imdb_group_name: nullableString,
    event_name: nullableString,
    event_date: nullableString,
    venue_name: nullableString,
    performances: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["label", "start_time", "songs"],
        properties: {
          label: nullableString,
          start_time: nullableString,
          songs: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["title", "kind", "is_encore"],
              properties: {
                title: { type: "string" },
                kind: { type: "string", enum: ["song", "se", "mc", "other"] },
                is_encore: { type: "boolean" },
              },
            },
          },
        },
      },
    },
    costars: { type: "array", items: { type: "string" } },
    sources: {
      type: "object",
      additionalProperties: false,
      required: ["event_name", "event_date", "start_time", "venue_name", "songs", "costars"],
      properties: {
        event_name: sourceEnum,
        event_date: sourceEnum,
        start_time: sourceEnum,
        venue_name: sourceEnum,
        songs: sourceEnum,
        costars: sourceEnum,
      },
    },
  },
} as const;

function buildPrompt(params: {
  text: string;
  postedAtJst: string | null;
  authorHandle: string | null;
  authorName: string | null;
  groupNames: string[];
}) {
  return [
    "あなたはアイドルのライブのセットリスト投稿を読み取るアシスタントです。",
    "以下のX投稿の本文と添付画像から、ライブのセットリストと公演情報を抽出し、指定のJSONだけを返してください。",
    "",
    "ルール:",
    "- 書かれていない情報は推測せず null にする。特に event_date は本文か画像に日付が明記されている場合のみ入れる（月日だけの場合は投稿日から年を補ってよい）。投稿日そのものを開催日として使わない。",
    "- performances は、このグループ自身の公演ごとのセットリスト。1日に昼の部・夜の部、1部・2部などがあり別々のセットリストになっている場合は、公演ごとに分けて入れ、label に「昼の部」「夜の部」「1部」など投稿の表記を入れる。公演が1つだけなら1要素で label は null。",
    "- 生誕コラボ・ソロコーナー・特別ユニットなど、グループの公演の中で行われたステージは、その公演（昼の部なら昼の部）の songs に披露順で含める。どの公演か判断できない場合は、投稿の画像や本文の並び順で直前の公演に含める。他の出演者だけのセットリストは含めない。",
    "- start_time は各公演の開演時刻の HH:MM（24時間）。event_date は YYYY-MM-DD。",
    "- songs は披露順。曲名は書かれている表記をそのまま写し、補正・翻訳・推測をしない。番号や「M1.」などの接頭辞は除く。",
    "- SE・overture・登場曲は kind=se、MC は kind=mc、それ以外の曲でない項目は kind=other。",
    "- 「EN」「アンコール」以降の曲は is_encore=true。",
    "- costars は同じ公演に出演した他の出演者名（対バン・フェスの共演者）。セトリを披露したグループ自身は含めない。",
    "- performer_name はこのセットリストを披露したグループ名（投稿の表記のまま）。",
    "- imdb_group_name は、performer_name のグループを下の「IMDBのグループ一覧」から選んだ名前を一覧の表記どおりに入れる。略称・愛称・ハッシュタグ・投稿者の表示名（例: 「名前(グループ略称)」）も手がかりにしてよいが、確信が持てない場合や一覧にない場合は null。",
    "- セットリストが含まれない投稿なら is_setlist=false、performances は空配列。",
    "- sources には各項目を本文(text)と画像(image)のどちらから取ったかを入れる（start_time と songs は全公演をまとめて1つ）。値が null の項目は null。",
    "",
    `投稿者: ${params.authorHandle ? `@${params.authorHandle}` : "不明"}${params.authorName ? `（表示名: ${params.authorName}）` : ""}`,
    `投稿日時(JST): ${params.postedAtJst ?? "不明"}`,
    "本文:",
    params.text || "(本文なし)",
    "",
    "IMDBのグループ一覧:",
    params.groupNames.join(" / "),
  ].join("\n");
}

function toJst(iso: string | null) {
  if (!iso) return null;
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return null;
  return new Date(ts + 9 * 3600 * 1000).toISOString().replace("T", " ").slice(0, 16);
}

/** Reads text and images with OpenAI (OPENAI_API_KEY is already used by IAM). */
export async function extractSetlist(params: {
  text: string;
  imageUrls: string[];
  postedAt: string | null;
  authorHandle: string | null;
  authorName: string | null;
  groupNames: string[];
}): Promise<SetlistExtraction> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error("Missing OPENAI_API_KEY");
  const model = process.env.SETLIST_OPENAI_MODEL || DEFAULT_MODEL;

  const content: Array<Record<string, unknown>> = [
    {
      type: "input_text",
      text: buildPrompt({
        text: params.text,
        postedAtJst: toJst(params.postedAt),
        authorHandle: params.authorHandle,
        authorName: params.authorName,
        groupNames: params.groupNames,
      }),
    },
    ...params.imageUrls.map((url) => ({
      type: "input_image",
      image_url: url.includes("pbs.twimg.com") && !url.includes("name=") ? `${url}?name=large` : url,
      detail: "high",
    })),
  ];

  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model,
      input: [{ role: "user", content }],
      text: { format: { type: "json_schema", name: "setlist_extraction", strict: true, schema: SCHEMA } },
      max_output_tokens: 4000,
    }),
    cache: "no-store",
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`OpenAI error ${response.status}: ${body.slice(0, 300)}`);
  }

  const json = (await response.json()) as {
    output_text?: string;
    output?: Array<{ type?: string; content?: Array<{ type?: string; text?: string }> }>;
  };
  const text =
    json.output_text ??
    json.output
      ?.flatMap((item) => item.content ?? [])
      .find((c) => c.type === "output_text" && typeof c.text === "string")?.text;
  if (!text) throw new Error("OpenAI response has no text");

  const parsed = JSON.parse(text) as SetlistExtraction;
  if (parsed.event_date && !/^\d{4}-\d{2}-\d{2}$/.test(parsed.event_date)) parsed.event_date = null;
  parsed.performances = (parsed.performances ?? [])
    .map((p) => ({
      label: p.label?.trim() || null,
      start_time: p.start_time && /^\d{2}:\d{2}$/.test(p.start_time) ? p.start_time : null,
      songs: (p.songs ?? []).filter((s) => s.title?.trim()),
    }))
    .filter((p) => p.songs.length > 0);
  if (parsed.performances.length === 1) parsed.performances[0].label = null;
  parsed.songs = parsed.performances[0]?.songs ?? [];
  parsed.start_time = parsed.performances[0]?.start_time ?? null;
  parsed.costars = (parsed.costars ?? []).map((c) => c.trim()).filter(Boolean);
  return parsed;
}

/** One entry per show. Extractions saved before performances existed become a single show. */
export function performancesOf(extraction: SetlistExtraction): ExtractedPerformance[] {
  if (extraction.performances && extraction.performances.length > 0) return extraction.performances;
  return extraction.songs.length > 0
    ? [{ label: null, start_time: extraction.start_time, songs: extraction.songs }]
    : [];
}
