import { Schema } from "mongoose";
import { defineModel, idField, schemaOptions, type RawDoc } from "./common";

export interface SessionDoc {
  id: string;
  userId: string;
  expiresAt: Date;
}

const SessionSchema = new Schema<RawDoc<SessionDoc>>(
  {
    _id: idField(false),
    userId: { type: String, required: true, index: true },
    expiresAt: { type: Date, required: true },
  },
  schemaOptions,
);

SessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const SessionModel = defineModel<RawDoc<SessionDoc>>(
  "Session",
  SessionSchema,
  "sessions",
);
