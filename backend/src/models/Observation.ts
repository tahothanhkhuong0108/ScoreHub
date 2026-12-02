import { Schema } from "mongoose";
import { defineModel, idField, schemaOptions, type RawDoc } from "./common";

export interface ObservationDoc {
  id: string;
  pageId: string;
  payloadJson: string;
  createdAt: Date;
}

const ObservationSchema = new Schema<RawDoc<ObservationDoc>>(
  {
    _id: idField(),
    pageId: { type: String, required: true, index: true },
    payloadJson: { type: String, required: true },
    createdAt: { type: Date, default: Date.now },
  },
  schemaOptions,
);

export const ObservationModel = defineModel<RawDoc<ObservationDoc>>(
  "Observation",
  ObservationSchema,
  "observations",
);
