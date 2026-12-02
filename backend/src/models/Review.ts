import { Schema } from "mongoose";
import { defineModel, idField, schemaOptions, type RawDoc } from "./common";

export interface ReviewDoc {
  id: string;
  cellId: string;
  revisionId: string | null;
  reviewerId: string;
  confirmedValue: string | null;
  finalGrade: string | null;
  note: string;
  previousJson: string;
  createdAt: Date;
}

const ReviewSchema = new Schema<RawDoc<ReviewDoc>>(
  {
    _id: idField(),
    cellId: { type: String, required: true, index: true },
    revisionId: { type: String, default: null },
    reviewerId: { type: String, required: true },
    confirmedValue: { type: String, default: null },
    finalGrade: { type: String, default: null },
    note: { type: String, default: "" },
    previousJson: { type: String, required: true },
    createdAt: { type: Date, default: Date.now },
  },
  schemaOptions,
);

ReviewSchema.index({ cellId: 1, createdAt: -1 });

export const ReviewModel = defineModel<RawDoc<ReviewDoc>>(
  "Review",
  ReviewSchema,
  "reviews",
);
