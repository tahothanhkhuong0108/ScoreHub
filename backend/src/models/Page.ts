import { Schema } from "mongoose";
import { defineModel, idField, schemaOptions, type RawDoc } from "./common";

export interface PageDoc {
  id: string;
  classId: string;
  photoPurpose?: string;
  photoColumns?: {role:string;label:string;key?:string}[];
  label: string;
  ordinal: number;
  layoutJson: string | null;
  rowMappingJson: string;
  viewRotation: number;
}

const PageSchema = new Schema<RawDoc<PageDoc>>(
  {
    _id: idField(),
    classId: { type: String, required: true, index: true },
    photoPurpose: String,
    photoColumns: {type: [new Schema({role:String,label:String,key:String},{_id:false})], default:undefined},
    label: { type: String, required: true },
    ordinal: { type: Number, required: true },
    layoutJson: { type: String, default: null },
    rowMappingJson: { type: String, default: "{}" },
    viewRotation: { type: Number, default: 0 },
  },
  schemaOptions,
);

export const PageModel = defineModel<RawDoc<PageDoc>>(
  "Page",
  PageSchema,
  "pages",
);
