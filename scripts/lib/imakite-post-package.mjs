import fs from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";

const PNG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");

/** Create the ready manifest last, so incomplete captures cannot be used for posting. */
export async function writeImakitePostPackage({ announcement, drafts, capture, outDir }) {
  if (announcement.status !== "ready") throw new Error(`告知文に未確認の情報があります: ${announcement.issues.join(" / ")}`);
  const directory = path.resolve(outDir);
  const text1 = drafts?.post1 ?? announcement.post1;
  const text2 = drafts?.post2 ?? announcement.post2;
  if (![text1, text2].every((text) => typeof text === "string" && text.trim())) throw new Error("2件の本文が必要です。");
  const imageNames = ["imakite-top1.png", "imakite-top12.png"];
  // Only accept the files produced by this run in its own directory.
  const images = await Promise.all(imageNames.map(async (name) => {
    const file = path.join(directory, name);
    if (!capture.files.includes(file)) throw new Error(`今回のキャプチャがありません: ${name}`);
    const data = await fs.readFile(file);
    if (data.length <= 24 || !data.subarray(0, PNG.length).equals(PNG)) throw new Error(`画像が不正です: ${name}`);
    return { path: file, sha256: hash(data), width: data.readUInt32BE(16), height: data.readUInt32BE(20) };
  }));
  const posts = [];
  for (const [index, text] of [text1, text2].entries()) {
    const textFile = path.join(directory, `post${index + 1}.txt`);
    await fs.writeFile(textFile, `${text}\n`, "utf8");
    posts.push({ key: `post${index + 1}`, text, textFile, textSha256: hash(Buffer.from(`${text}\n`)),
      image: images[index], replyTo: index === 1 ? "post1" : null });
  }
  const manifest = { version: 1, status: "ready", publicationDate: announcement.publicationDate,
    snapshotDate: announcement.snapshotDate, groupId: announcement.groupId, groupName: announcement.groupName,
    preparedAt: new Date().toISOString(), captureUrl: capture.url, posts };
  const manifestPath = path.join(directory, "manifest.json");
  await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2) + "\n", "utf8");
  return { manifest, manifestPath };
}

/** Must be run immediately before the browser attaches the prepared local files. */
export async function verifyImakitePostPackage(manifestPath, publicationDate) {
  const manifest = JSON.parse(await fs.readFile(manifestPath, "utf8"));
  if (manifest.version !== 1 || manifest.status !== "ready" || manifest.publicationDate !== publicationDate ||
    manifest.posts?.length !== 2 || manifest.posts[0].key !== "post1" || manifest.posts[0].replyTo !== null ||
    manifest.posts[1].key !== "post2" || manifest.posts[1].replyTo !== "post1") throw new Error("投稿用ファイルの日付・構成が不正です。");
  for (const post of manifest.posts) {
    const directory = path.dirname(path.resolve(manifestPath));
    const imageName = post.key === "post1" ? "imakite-top1.png" : "imakite-top12.png";
    if (post.textFile !== path.join(directory, `${post.key}.txt`) || post.image.path !== path.join(directory, imageName)) {
      throw new Error("本文・画像の保存先と投稿の対応が不正です。");
    }
    const text = await fs.readFile(post.textFile);
    const image = await fs.readFile(post.image.path);
    if (hash(text) !== post.textSha256 || text.toString("utf8") !== `${post.text}\n` ||
      hash(image) !== post.image.sha256) throw new Error("準備後に本文または画像が変更されています。再準備してください。");
  }
  return manifest;
}

/** Publish verified images to the operator's existing capture directory. */
export async function saveImakiteCaptureImages(manifestPath, publicationDate, outputDir) {
  const manifest = await verifyImakitePostPackage(manifestPath, publicationDate);
  const directory = path.resolve(outputDir);
  await fs.mkdir(directory, { recursive: true });
  const pending = [];
  try {
    for (const post of manifest.posts) {
      const target = path.join(directory, path.basename(post.image.path));
      const temporary = `${target}.${randomUUID()}.tmp`;
      pending.push({ temporary, target, post: post.key });
      await fs.copyFile(post.image.path, temporary);
    }
    for (const file of pending) await fs.rename(file.temporary, file.target);
    return pending.map((file) => ({ post: file.post, path: file.target }));
  } finally {
    await Promise.all(pending.map((file) => fs.unlink(file.temporary).catch(() => {})));
  }
}
