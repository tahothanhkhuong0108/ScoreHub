import { mkdirSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { AssetModel, cleanDoc, type AssetDoc } from "./db";

export const root = process.cwd();
export const storage = path.resolve(root, "storage");
for (const dir of ["", "files", "derived", "models", "tmp"])
  mkdirSync(path.join(storage, dir), { recursive: true });

const mimes: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".pdf": "application/pdf",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

export async function saveAsset(
  ownerId: string,
  name: string,
  buffer: Buffer,
): Promise<AssetDoc> {
  const ext = path.extname(name).toLowerCase(),
    mime = mimes[ext];
  if (!mime) throw new Error("Chỉ hỗ trợ JPG, PNG, PDF và XLSX.");
  const valid =
    ext === ".png"
      ? buffer
          .subarray(0, 8)
          .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
      : [".jpg", ".jpeg"].includes(ext)
        ? buffer[0] === 255 && buffer[1] === 216
        : ext === ".pdf"
          ? buffer.subarray(0, 5).toString() === "%PDF-"
          : buffer.subarray(0, 2).toString() === "PK";
  if (!valid) throw new Error(`Định dạng nội dung không hợp lệ: ${name}`);
  const hash = createHash("sha256").update(buffer).digest("hex");
  const originalName = path.basename(name).normalize("NFC");
  const existing = cleanDoc(
    await AssetModel.findOne({ ownerId, hash, originalName }).lean(),
  ) as AssetDoc | null;
  if (existing) return existing;
  const relativePath = path.join("files", ownerId, `${hash}${ext}`);
  mkdirSync(path.dirname(path.join(storage, relativePath)), {
    recursive: true,
  });
  await writeFile(path.join(storage, relativePath), buffer);
  const created = await AssetModel.create({
    ownerId,
    originalName,
    relativePath,
    mime,
    hash,
  });
  return cleanDoc(created)! as AssetDoc;
}

export const assetPath = (asset: { relativePath: string }) =>
  path.join(storage, asset.relativePath);

export async function saveDerived(ownerId: string, filename: string) {
  return saveAsset(ownerId, path.basename(filename), await readFile(filename));
}
