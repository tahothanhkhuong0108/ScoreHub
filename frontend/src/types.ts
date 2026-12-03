export type User = {
  role: "admin" | "teacher" | "user";
  id: string;
  name: string;
  username: string;
  email: string;
  threshold: number;
  hasGeminiKey: boolean;
  smtpEmail?: string;
  smtpSenderName?: string;
  hasSmtpConfig?: boolean;
};

export type EmailLogEntry = {
  id: string;
  classId: string;
  studentId: string;
  columnKey: string;
  columnLabel: string;
  triggerScore: number | null;
  toEmail: string;
  subject: string;
  status: "sent" | "failed";
  errorMessage: string;
  attemptCount: number;
  attachExcel: boolean;
  sentAt: string;
};

export type ClassEmailLogs = {
  logs: EmailLogEntry[];
  latestByStudent: Record<string, EmailLogEntry>;
  latestByStudentColumn: Record<string, EmailLogEntry>;
  attemptsByStudent: Record<string, number>;
};
export type Column = { key: string; label: string; sourceColumn?: number };
export type DraftSheet = {
  id: string;
  name: string;
  className: string;
  group: string;
  workbookId: string;
  hash: string;
  columns: Column[];
  identifierColumn: number;
  rows: {
    externalId: string;
    name: string;
    homeroom: string;
    ordinal: number;
    values: Record<string, { value: string | null; address: string }>;
  }[];
  selected: boolean;
  headers: { index: number; label: string }[];
};
export type DraftImage = {
  id: string;
  assetId: string;
  name: string;
  group: string;
  sheetId: string;
  pageKey: string;
  primary: boolean;
  order: number;
  excluded: boolean;
};
export type Draft = {
  sheets: DraftSheet[];
  images: DraftImage[];
  warnings: string[];
};
export type Status = "matched" | "mismatched" | "review" | "pending" | "empty";
export type Revision = {
  id: string;
  pageId: string;
  assetId: string;
  rawText: string;
  value: string | null;
  confidence: number;
  cropAssetId: string | null;
  rowCropAssetId?: string | null;
  suggestion: string | null;
  createdAt: string;
  bbox: { x: number; y: number; width: number; height: number } | null;
};
export type Review = {
  id: string;
  revisionId: string | null;
  confirmedValue: string | null;
  finalGrade: string | null;
  note: string;
  createdAt: string;
};
export type Cell = {
  pendingVerification?: boolean;
  id: string;
  columnKey: string;
  expectedValue: string | null;
  expectedAddress: string | null;
  finalGrade: string | null;
  revision: Revision | null;
  review: Review | null;
  previousReview: Review | null;
  stale: boolean;
  status: Status;
};
export type Student = {
  extraFields?: Record<string, string | number | null>;
  ocrMeta?: Record<
    string,
    { raw: string; status: "matched" | "mismatched" | "review" }
  >;
  id: string;
  externalId: string;
  name: string;
  homeroom: string;
  birthDate?: string;
  sheetCount?: number | null;
  ordinal: number;
  cells: Cell[];
};
export type Layout = {
  xLines: number[];
  yLines: number[];
  width: number;
  height: number;
  rotation: number;
  headerRows: number;
  idColumn: number;
  scoreColumns: { key: string; index: number }[];
  detected: boolean;
  processedAssetId?: string;
};
export type Page = {
  id: string;
  label: string;
  ordinal: number;
  viewRotation?: number;
  layout: Layout | null;
  rowMapping: Record<string, string>;
  variants: {
    id: string;
    primary: boolean;
    asset: { id: string; originalName: string };
  }[];
  _count: { observations: number };
};
export type RowSuggestion = {
  id: string;
  pageId: string;
  pageLabel: string;
  rowIndex: number;
  stt?: number | null;
  externalId: string;
  name?: string;
  birthDate?: string;
  identifierConfidence: number;
  reason: string;
  rowCropAssetId: string | null;
  cells: Array<{
    columnKey: string;
    rawText: string;
    value: string | null;
    confidence: number;
    cropAssetId?: string;
  }>;
};
export type ColumnSuggestion = {
  id: string;
  pageId: string;
  pageLabel: string;
  gridIndex: number;
  suggestedLabel: string;
};
export type ClassVersionSummary = {
  id: string;
  versionNumber: number;
  label: string;
  source: string;
  studentCount: number;
  pageCount: number;
  createdAt: string;
  updatedAt: string;
};
export type ClassDetail = {
  archived: boolean;
  id: string;
  name: string;
  subject: string;
  term: string;
  description: string;
  dueDate?: string | null;
  activeVersionId?: string | null;
  identifierLabel?: string;
  identifierColumn: number;
  sheetName: string | null;
  workbookId: string | null;
  columns: Column[];
  excelColumns?: Array<{
    key: string;
    label: string;
    kind: "stt" | "id" | "meta" | "score";
    sourceColumn: number;
  }>;
  students: Student[];
  pages: Page[];
  suggestions?: {
    rows: RowSuggestion[];
    columns: ColumnSuggestion[];
  };
};
export type ClassSummary = Omit<ClassDetail, "students" | "pages"> & {
  _count: { students: number; pages: number };
  counts: Record<Status, number>;
  reviewed: number;
  completed: boolean;
};
export type Job = {
  purpose?: string;
  id: string;
  classId: string;
  status: string;
  completed: number;
  total: number;
  progressPercent?: number;
  message: string;
  error: string | null;
  createdAt: string;
  class?: { name: string };
};
export type Overview = {
  mappingPages: {
    id: string;
    classId: string;
    label: string;
    class: { name: string };
    _count: { observations: number };
  }[];
  classCount: number;
  studentCount: number;
  counts: Record<Status, number>;
  needsReview: {
    classId: string;
    className: string;
    studentName: string;
    columnKey: string;
    cellId: string;
    status: Status;
  }[];
  jobs: Job[];
  activities: {
    id: string;
    text: string;
    createdAt: string;
    classId: string | null;
  }[];
  recentClasses: {
    id: string;
    name: string;
    description: string;
    studentCount: number;
    pageCount: number;
  }[];
};
