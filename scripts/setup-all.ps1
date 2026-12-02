$ErrorActionPreference = "Stop"
Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)

Write-Host "=== ScoreHub — Cài đặt tự động toàn bộ hệ thống ===" -ForegroundColor Cyan

# 1. Check prerequisites
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw "Chưa cài Node.js (cần Node.js 20+). Tải tại: https://nodejs.org/"
}
if (-not (Get-Command python -ErrorAction SilentlyContinue)) {
  throw "Chưa cài Python (cần Python 3.10–3.12). Tải tại: https://www.python.org/downloads/"
}

Write-Host "[1/4] Cài đặt thư viện Node.js (root + frontend + backend)..." -ForegroundColor Cyan
npm install
if ($LASTEXITCODE -ne 0) { throw "npm install thất bại." }

Write-Host "[2/4] Cài đặt môi trường Python OCR & tải model offline..." -ForegroundColor Cyan
npm run ocr:setup
if ($LASTEXITCODE -ne 0) { throw "npm run ocr:setup thất bại." }

Write-Host "[3/4] Khôi phục dữ liệu MongoDB (tài khoản, lớp học, bảng điểm)..." -ForegroundColor Cyan
npm run db:restore
if ($LASTEXITCODE -ne 0) {
  Write-Host "Cảnh báo: Chưa kết nối được MongoDB (hãy đảm bảo dịch vụ MongoDB đang chạy ở mongodb://127.0.0.1:27017), sau đó chạy lại: npm run db:restore" -ForegroundColor Yellow
}

Write-Host "[4/4] Hoàn tất cài đặt!" -ForegroundColor Green
Write-Host ""
Write-Host "Chạy ứng dụng ngay với lệnh:" -ForegroundColor Yellow
Write-Host "  npm start" -ForegroundColor White
Write-Host "Mở web local tại: http://127.0.0.1:5173 (API: http://127.0.0.1:3001)" -ForegroundColor Green
Write-Host ""
Write-Host "Muốn bật Tailscale để nối với Vercel? Chạy:" -ForegroundColor Yellow
Write-Host "  .\scripts\setup-tailscale.ps1 -UpdateVercel" -ForegroundColor White
