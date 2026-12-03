import { Schema } from "mongoose";
import { defineModel, idField, schemaOptions, type RawDoc } from "./common";

export interface ScoreCellDoc {
  id: string;
  classId: string;
  studentId: string;
  columnKey: string;
  columnRole: string | null;
  pendingVerification?: boolean;
  ocrFilledBlank?: boolean;
  expectedValue: string | null;
  expectedAddress: string | null;
  finalGrade: string | null;
}

const ScoreCellSchema = new Schema<RawDoc<ScoreCellDoc>>(
  {
    _id: idField(),
    classId: { type: String, required: true, index: true },
    studentId: { type: String, required: true, index: true },
    columnKey: { type: String, required: true },
    columnRole: { type: String, default: null },
    pendingVerification: Boolean,
    ocrFilledBlank: Boolean,
    expectedValue: { type: String, default: null },
    expectedAddress: { type: String, default: null },
    finalGrade: { type: String, default: null },
  },
  schemaOptions,
);

ScoreCellSchema.index({ studentId: 1, columnKey: 1 }, { unique: true });

export const ScoreCellModel = defineModel<RawDoc<ScoreCellDoc>>(
  "ScoreCell",
  ScoreCellSchema,
  "score_cells",
);
