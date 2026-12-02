ALTER TABLE "OcrReportRun" ADD COLUMN "version" INTEGER;
CREATE UNIQUE INDEX "OcrReportRun_version_key" ON "OcrReportRun"("version");
