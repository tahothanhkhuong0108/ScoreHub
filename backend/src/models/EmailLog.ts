import { Schema } from "mongoose";
import { defineModel, idField, schemaOptions, type RawDoc } from "./common";

export type EmailLogStatus = "sent" | "failed";

export interface EmailLogDoc {
  id: string;
  ownerId: string;
  classId: string;
  studentId: string;
  columnKey: string;
  columnLabel: string;
  triggerScore: number | null;
  toEmail: string;
  subject: string;
  status: EmailLogStatus;
  errorMessage: string;
  messageId: string;
  attemptCount: number;
  attachExcel: boolean;
  sentByUserId: string;
  sentAt: Date;
}

const EmailLogSchema = new Schema<RawDoc<EmailLogDoc>>(
  {
    _id: idField(),
    ownerId: { type: String, required: true, index: true },
    classId: { type: String, required: true, index: true },
    studentId: { type: String, required: true, index: true },
    columnKey: { type: String, default: "all" },
    columnLabel: { type: String, default: "" },
    triggerScore: { type: Number, default: null },
    toEmail: { type: String, required: true },
    subject: { type: String, default: "" },
    status: { type: String, enum: ["sent", "failed"], required: true },
    errorMessage: { type: String, default: "" },
    messageId: { type: String, default: "" },
    attemptCount: { type: Number, default: 1 },
    attachExcel: { type: Boolean, default: true },
    sentByUserId: { type: String, required: true },
    sentAt: { type: Date, default: Date.now },
  },
  schemaOptions,
);

EmailLogSchema.index({ classId: 1, studentId: 1, sentAt: -1 });
EmailLogSchema.index({ ownerId: 1, classId: 1, sentAt: -1 });

export const EmailLogModel = defineModel<RawDoc<EmailLogDoc>>(
  "EmailLog",
  EmailLogSchema,
  "email_logs",
);

