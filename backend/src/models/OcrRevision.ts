import { Schema } from "mongoose";
import { defineModel, idField, schemaOptions, type RawDoc } from "./common";

export interface OcrRevisionDoc {
  id: string;
  cellId: string;
  pageId: string;
  assetId: string;
  rawText: string;
  value: string | null;
  confidence: number;
  bboxJson: string;
  cropAssetId: string | null;
  rowCropAssetId: string | null;
  processedAssetId: string | null;
  transformJson: string | null;
  purpose?: string;
  jobId?: string;
  provider: string;
  suggestion: string | null;
  createdAt: Date;
}

const OcrRevisionSchema = new Schema<RawDoc<OcrRevisionDoc>>(
  {
    _id: idField(),
    cellId: { type: String, required: true, index: true },
    pageId: { type: String, required: true, index: true },
    assetId: { type: String, required: true },
    rawText: { type: String, default: "" },
    value: { type: String, default: null },
    confidence: { type: Number, required: true },
    bboxJson: { type: String, required: true },
    cropAssetId: { type: String, default: null },
    rowCropAssetId: { type: String, default: null },
    processedAssetId: { type: String, default: null },
    transformJson: { type: String, default: null },
    purpose: String,
    jobId: String,
    provider: { type: String, default: "local" },
    suggestion: { type: String, default: null },
    createdAt: { type: Date, default: Date.now },
  },
  schemaOptions,
);

OcrRevisionSchema.index({ cellId: 1, createdAt: -1 });

export const OcrRevisionModel = defineModel<RawDoc<OcrRevisionDoc>>(
  "OcrRevision",
  OcrRevisionSchema,
  "ocr_revisions",
);
