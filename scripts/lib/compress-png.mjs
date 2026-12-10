import { crc32, deflateSync, inflateSync } from "node:zlib";

/** Recompress the PNG image stream without changing a single decoded pixel. */
export function compressPng(buffer) {
  if (buffer.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") throw new Error("PNG形式ではありません。");
  const chunks = [];
  const imageData = [];
  let offset = 8;
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString("ascii", offset + 4, offset + 8);
    const chunk = buffer.subarray(offset, offset + 12 + length);
    if (chunk.length !== length + 12) throw new Error("PNGチャンクが不正です。");
    chunks.push({ type, chunk });
    if (type === "IDAT") imageData.push(chunk.subarray(8, 8 + length));
    offset += length + 12;
  }
  if (!imageData.length) throw new Error("PNG画像データがありません。");
  const compressed = deflateSync(inflateSync(Buffer.concat(imageData)), { level: 9 });
  const encoded = Buffer.alloc(compressed.length + 12);
  encoded.writeUInt32BE(compressed.length);
  encoded.write("IDAT", 4, "ascii");
  compressed.copy(encoded, 8);
  encoded.writeUInt32BE(crc32(encoded.subarray(4, -4)), encoded.length - 4);
  let inserted = false;
  const result = Buffer.concat([buffer.subarray(0, 8), ...chunks.flatMap(({ type, chunk }) => {
    if (type !== "IDAT") return [chunk];
    if (inserted) return [];
    inserted = true;
    return [encoded];
  })]);
  return result.length < buffer.length ? result : buffer;
}
