import { Schema } from "mongoose";
import { defineModel, idField, schemaOptions, type RawDoc } from "./common";

export interface OcrReportRunDoc {
  id: string;
  ownerId: string;
  status: string;
  version: number | null;
  itemsJson: string;
  threshold: number;
  createdAt: Date;
}

const OcrReportRunSchema = new Schema<RawDoc<OcrReportRunDoc>>(
  {
    _id: idField(),
    ownerId: { type: String, required: true, index: true },
    status: { type: String, default: "queued" },
    version: { type: Number, default: null },
    itemsJson: { type: String, required: true },
    threshold: { type: Number, required: true },
    createdAt: { type: Date, default: Date.now },
  },
  schemaOptions,
);

OcrReportRunSchema.index(
  { version: 1 },
  { unique: true, partialFilterExpression: { version: { $type: "number" } } },
);
OcrReportRunSchema.index({ status: 1, createdAt: 1 });

export const OcrReportRunModel = defineModel<RawDoc<OcrReportRunDoc>>(
  "OcrReportRun",
  OcrReportRunSchema,
  "ocr_report_runs",
);
