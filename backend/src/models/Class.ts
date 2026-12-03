import { Schema } from "mongoose";
import { defineModel, idField, schemaOptions, type RawDoc } from "./common";

export type ClassTemplateType =
  | "compact"
  | "university"
  | "school_term"
  | "school_year"
  | "custom";

export interface ClassColumnDef {
  key: string;
  label: string;
  role?: string | null;
  sourceColumn?: number;
}

export interface ClassExcelColumnDef {
  key: string;
  label: string;
  kind: "stt" | "id" | "meta" | "score";
  sourceColumn: number;
}

export interface ClassDoc {
  id: string;
  ownerId: string;
  name: string;
  subject: string;
  term: string;
  description: string;
  dueDate: string | null;
  templateType: ClassTemplateType;
  sourceGroup: string;
  sourceWorkbookName: string | null;
  identifierLabel: string;
  archived: boolean;
  importKey: string | null;
  workbookId: string | null;
  sheetName: string | null;
  identifierColumn: number;
  columns: ClassColumnDef[];
  excelColumns?: ClassExcelColumnDef[];
  columnsJson: string;
  finalizedAt?: Date | null;
  finalizedByUserId?: string | null;
  dirtySinceFinalize?: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const ClassColumnSchema = new Schema<ClassColumnDef>(
  {
    key: { type: String, required: true },
    label: { type: String, required: true },
    role: { type: String, default: null },
    sourceColumn: { type: Number },
  },
  { _id: false },
);

const ClassSchema = new Schema<RawDoc<ClassDoc>>(
  {
    _id: idField(),
    ownerId: { type: String, required: true, index: true },
    name: { type: String, required: true },
    subject: { type: String, default: "" },
    term: { type: String, default: "" },
    description: { type: String, default: "" },
    dueDate: { type: String, default: null },
    templateType: { type: String, default: "custom" },
    sourceGroup: { type: String, default: "" },
    sourceWorkbookName: { type: String, default: null },
    identifierLabel: { type: String, default: "MSSV" },
    archived: { type: Boolean, default: false },
    importKey: { type: String, default: null },
    workbookId: { type: String, default: null },
    sheetName: { type: String, default: null },
    identifierColumn: { type: Number, default: 0 },
    columns: { type: [ClassColumnSchema], default: [] },
    excelColumns: { type: Schema.Types.Mixed, default: undefined },
    columnsJson: { type: String, default: "[]" },
    finalizedAt: { type: Date, default: null },
    finalizedByUserId: { type: String, default: null },
    dirtySinceFinalize: { type: Boolean, default: false },
  },
  { ...schemaOptions, timestamps: true },
);

ClassSchema.index(
  { ownerId: 1, importKey: 1 },
  { unique: true, partialFilterExpression: { importKey: { $type: "string" } } },
);

export const ClassModel = defineModel<RawDoc<ClassDoc>>(
  "Class",
  ClassSchema,
  "classes",
);
