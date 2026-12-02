import { Schema } from "mongoose";
import { defineModel, idField, schemaOptions, type RawDoc } from "./common";

export interface ActivityDoc {
  id: string;
  ownerId: string;
  text: string;
  classId: string | null;
  createdAt: Date;
}

const ActivitySchema = new Schema<RawDoc<ActivityDoc>>(
  {
    _id: idField(),
    ownerId: { type: String, required: true, index: true },
    text: { type: String, required: true },
    classId: { type: String, default: null },
    createdAt: { type: Date, default: Date.now },
  },
  schemaOptions,
);

export const ActivityModel = defineModel<RawDoc<ActivityDoc>>(
  "Activity",
  ActivitySchema,
  "activities",
);
