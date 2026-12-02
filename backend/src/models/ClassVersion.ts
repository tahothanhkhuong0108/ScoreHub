import { Schema } from "mongoose";
import { defineModel, idField, schemaOptions, type RawDoc } from "./common";
import type { ClassColumnDef } from "./Class";

export interface ClassVersionCellSnapshot {
  id: string;
  columnKey: string;
  columnRole: string | null;
  pendingVerification?: boolean;
  expectedValue: string | null;
  expectedAddress: string | null;
  finalGrade: string | null;
}

export interface ClassVersionStudentSnapshot {
  id: string;
  externalId: string;
  name: string;
  homeroom: string;
  birthDate: string;
  sheetCount: number | null;
  ordinal: number;
  extraFields: Record<string, string | number | null>;
  cells: ClassVersionCellSnapshot[];
}

export interface ClassVersionPageSnapshot {
  id: string;
  label: string;
  ordinal: number;
  layoutJson: string | null;
  rowMappingJson: string;
  viewRotation?: number;
  photoPurpose?:string;
  photoColumns?:{role:string;label:string;key?:string}[];
  variants: Array<{ id: string; assetId: string; primary: boolean }>;
}

export interface ClassVersionDoc {
  id: string;
  classId: string;
  ownerId: string;
  versionNumber: number;
  label: string;
  source: string;
  columns: ClassColumnDef[];
  studentsSnapshot: ClassVersionStudentSnapshot[];
  pagesSnapshot: ClassVersionPageSnapshot[];
  createdAt: Date;
  updatedAt: Date;
}

const ClassVersionSchema = new Schema<RawDoc<ClassVersionDoc>>(
  {
    _id: idField(),
    classId: { type: String, required: true, index: true },
    ownerId: { type: String, required: true, index: true },
    versionNumber: { type: Number, required: true },
    label: { type: String, required: true },
    source: { type: String, default: "manual" },
    columns: { type: Schema.Types.Mixed, default: [] },
    studentsSnapshot: { type: Schema.Types.Mixed, default: [] },
    pagesSnapshot: { type: Schema.Types.Mixed, default: [] },
  },
  { ...schemaOptions, timestamps: true },
);

ClassVersionSchema.index({ classId: 1, versionNumber: 1 }, { unique: true });

export const ClassVersionModel = defineModel<RawDoc<ClassVersionDoc>>(
  "ClassVersion",
  ClassVersionSchema,
  "class_versions",
);
