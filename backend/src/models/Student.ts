import { Schema } from "mongoose";
import { defineModel, idField, schemaOptions, type RawDoc } from "./common";

export interface StudentOcrMetaEntry {
  raw: string;
  status: "matched" | "mismatched" | "review";
}

export interface StudentDoc {
  id: string;
  classId: string;
  externalId: string;
  name: string;
  homeroom: string;
  birthDate: string;
  sheetCount: number | null;
  ordinal: number;
  extraFields: Record<string, string | number | null>;
  ocrMeta?: Record<string, StudentOcrMetaEntry>;
}

const StudentSchema = new Schema<RawDoc<StudentDoc>>(
  {
    _id: idField(),
    classId: { type: String, required: true, index: true },
    externalId: { type: String, required: true },
    name: { type: String, default: "" },
    homeroom: { type: String, default: "" },
    birthDate: { type: String, default: "" },
    sheetCount: { type: Number, default: null },
    ordinal: { type: Number, required: true },
    extraFields: { type: Schema.Types.Mixed, default: {} },
    ocrMeta: { type: Schema.Types.Mixed, default: {} },
  },
  schemaOptions,
);

StudentSchema.index({ classId: 1, externalId: 1 }, { unique: true });

export const StudentModel = defineModel<RawDoc<StudentDoc>>(
  "Student",
  StudentSchema,
  "students",
);
