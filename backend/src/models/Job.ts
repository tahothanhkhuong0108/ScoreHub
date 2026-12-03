import { Schema } from "mongoose";
import { defineModel, idField, schemaOptions, type RawDoc } from "./common";

export interface JobDoc {
  id: string;
  ownerId: string;
  createdByUserId?: string;
  classId: string;
  purpose?: string;
  threshold?: number;
  written?:number;
  skipped?:number;
  needsReview?:number;
  status: string;
  pageIdsJson: string;
  completed: number;
  total: number;
  progressPercent?: number;
  message: string;
  error: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const JobSchema = new Schema<RawDoc<JobDoc>>(
  {
    _id: idField(),
    ownerId: { type: String, required: true, index: true },
    createdByUserId: { type: String },
    classId: { type: String, required: true, index: true },
    purpose: String,
    threshold: Number,
    written:Number, skipped:Number, needsReview:Number,
    status: { type: String, default: "queued" },
    pageIdsJson: { type: String, required: true },
    completed: { type: Number, default: 0 },
    total: { type: Number, required: true },
    progressPercent: { type: Number, default: 0 },
    message: { type: String, default: "" },
    error: { type: String, default: null },
  },
  { ...schemaOptions, timestamps: true },
);

JobSchema.index({ status: 1, createdAt: 1 });

export const JobModel = defineModel<RawDoc<JobDoc>>("Job", JobSchema, "jobs");
