import { randomUUID } from "node:crypto";
import mongoose, { Schema, type Model } from "mongoose";

export type RawDoc<T extends { id: string }> = Omit<T, "id"> & { _id: string };

export const schemaOptions = {
  versionKey: false,
  toJSON: {
    virtuals: true,
    transform: (_doc: unknown, ret: Record<string, unknown>) => {
      ret.id = ret._id;
      delete ret._id;
      return ret;
    },
  },
  toObject: {
    virtuals: true,
    transform: (_doc: unknown, ret: Record<string, unknown>) => {
      ret.id = ret._id;
      delete ret._id;
      return ret;
    },
  },
} as const;

export function idField(auto = true) {
  return auto
    ? { type: String, default: () => randomUUID() }
    : { type: String, required: true };
}

export function defineModel<T>(
  name: string,
  schema: Schema<T>,
  collection: string,
): Model<T> {
  return (
    (mongoose.models[name] as Model<T> | undefined) ??
    mongoose.model<T>(name, schema, collection)
  );
}

export function cleanDoc<T extends { _id: string }>(
  doc: T | { toObject: () => any } | null | undefined,
): (Omit<T, "_id"> & { id: string }) | null {
  if (!doc) return null;
  const raw: Record<string, unknown> =
    "toObject" in doc && typeof doc.toObject === "function"
      ? (doc.toObject() as Record<string, unknown>)
      : (doc as Record<string, unknown>);
  const { _id, __v, ...rest } = raw;
  return {
    id: String(raw.id ?? _id),
    ...rest,
  } as Omit<T, "_id"> & { id: string };
}

export function cleanDocs<T extends { _id: string }>(
  docs: Array<T | { toObject: () => any }>,
): Array<Omit<T, "_id"> & { id: string }> {
  return docs.map((d) => cleanDoc(d)!);
}
