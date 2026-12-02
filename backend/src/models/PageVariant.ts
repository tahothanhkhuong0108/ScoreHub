import { Schema } from "mongoose";
import { defineModel, idField, schemaOptions, type RawDoc } from "./common";

export interface PageVariantDoc {
  id: string;
  pageId: string;
  assetId: string;
  primary: boolean;
}

const PageVariantSchema = new Schema<RawDoc<PageVariantDoc>>(
  {
    _id: idField(),
    pageId: { type: String, required: true, index: true },
    assetId: { type: String, required: true },
    primary: { type: Boolean, default: false },
  },
  schemaOptions,
);

export const PageVariantModel = defineModel<RawDoc<PageVariantDoc>>(
  "PageVariant",
  PageVariantSchema,
  "page_variants",
);
