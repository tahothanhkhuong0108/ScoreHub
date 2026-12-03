import { Schema } from "mongoose";
import { defineModel, idField, schemaOptions, type RawDoc } from "./common";

export type UserRole = "admin" | "teacher" | "user";

export interface UserDoc {
  id: string;
  email: string;
  username: string;
  name: string;
  passwordHash: string;
  threshold: number;
  geminiKey: string | null;
  smtpEmail?: string | null;
  smtpAppPassword?: string | null;
  smtpSenderName?: string | null;
  smtpAutoSend?: boolean;
  disabled?: boolean;
  role: UserRole;
  /** Shared data owner key: admin and teachers point to the same workspace. */
  workspaceId: string | null;
  createdAt: Date;
}

const UserSchema = new Schema<RawDoc<UserDoc>>(
  {
    _id: idField(),
    email: { type: String, required: true, lowercase: true, trim: true },
    username: { type: String, required: true, trim: true },
    name: { type: String, default: "" },
    passwordHash: { type: String, required: true },
    threshold: { type: Number, default: 0.9 },
    geminiKey: { type: String, default: null },
    smtpEmail: { type: String, default: null, trim: true },
    smtpAppPassword: { type: String, default: null },
    smtpSenderName: { type: String, default: null, trim: true },
    smtpAutoSend: { type: Boolean, default: false },
    disabled: { type: Boolean, default: false },
    role: { type: String, default: "user" },
    workspaceId: { type: String, default: null },
    createdAt: { type: Date, default: Date.now },
  },
  schemaOptions,
);

UserSchema.index({ email: 1 }, { unique: true });
UserSchema.index({ username: 1 }, { unique: true });

export const UserModel = defineModel<RawDoc<UserDoc>>(
  "User",
  UserSchema,
  "users",
);
