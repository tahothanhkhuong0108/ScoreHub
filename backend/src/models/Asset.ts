import { Schema } from "mongoose";
import { defineModel, idField, schemaOptions, type RawDoc } from "./common";

export interface AssetDoc {
  id: string;
  ownerId: string;
  originalName: string;
  relativePath: string;
  mime: string;
  hash: string;
  createdAt: Date;
}

const AssetSchema = new Schema<RawDoc<AssetDoc>>(
  {
    _id: idField(),
    ownerId: { type: String, required: true, index: true },
    originalName: { type: String, required: true },
    relativePath: { type: String, required: true },
    mime: { type: String, required: true },
    hash: { type: String, required: true },
    createdAt: { type: Date, default: Date.now },
  },
  schemaOptions,
);

AssetSchema.index(
  { ownerId: 1, hash: 1, originalName: 1 },
  { unique: true },
);

export const AssetModel = defineModel<RawDoc<AssetDoc>>(
  "Asset",
  AssetSchema,
  "assets",
);
