import mongoose from "mongoose";
import {
  ActivityModel,
  AssetModel,
  ClassModel,
  ClassVersionModel,
  EmailLogModel,
  ImportBatchModel,
  JobModel,
  ObservationModel,
  OcrReportRunModel,
  OcrRevisionModel,
  PageModel,
  PageVariantModel,
  ReviewModel,
  ScoreCellModel,
  SessionModel,
  StudentModel,
  UserModel,
} from "./models";

export * from "./models";

export function mongoUri() {
  return (
    process.env.SCOREHUB_MONGODB_URI ||
    process.env.MONGODB_URI ||
    "mongodb://127.0.0.1:27017/scorehub"
  );
}

export async function connectDb() {
  if (mongoose.connection.readyState === 1) return;
  await mongoose.connect(mongoUri());
  await Promise.all(
    [
      UserModel,
      SessionModel,
      ClassModel,
      ClassVersionModel,
      StudentModel,
      ScoreCellModel,
      PageModel,
      PageVariantModel,
      AssetModel,
      OcrRevisionModel,
      ReviewModel,
      ObservationModel,
      ImportBatchModel,
      JobModel,
      ActivityModel,
      OcrReportRunModel,
      EmailLogModel,
    ].map((m) => m.init()),
  );
}

export async function disconnectDb() {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
}

export const db = {
  $connect: connectDb,
  $disconnect: disconnectDb,
  User: UserModel,
  Session: SessionModel,
  Class: ClassModel,
  ClassVersion: ClassVersionModel,
  Student: StudentModel,
  ScoreCell: ScoreCellModel,
  Page: PageModel,
  PageVariant: PageVariantModel,
  Asset: AssetModel,
  OcrRevision: OcrRevisionModel,
  Review: ReviewModel,
  Observation: ObservationModel,
  ImportBatch: ImportBatchModel,
  Job: JobModel,
  Activity: ActivityModel,
  OcrReportRun: OcrReportRunModel,
  EmailLog: EmailLogModel,
};
