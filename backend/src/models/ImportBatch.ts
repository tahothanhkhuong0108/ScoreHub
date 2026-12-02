import { Schema } from "mongoose";
import { defineModel, idField, schemaOptions, type RawDoc } from "./common";

export interface ImportBatchDoc {
  id: string;
  ownerId: string;
  payloadJson: string;
  committed: boolean;
  createdAt: Date;
}

const ImportBatchSchema = new Schema<RawDoc<ImportBatchDoc>>(
  {
    _id: idField(),
    ownerId: { type: String, required: true, index: true },
    payloadJson: { type: String, required: true },
    committed: { type: Boolean, default: false },
    createdAt: { type: Date, default: Date.now },
  },
  schemaOptions,
);

export const ImportBatchModel = defineModel<RawDoc<ImportBatchDoc>>(
  "ImportBatch",
  ImportBatchSchema,
  "import_batches",
);
