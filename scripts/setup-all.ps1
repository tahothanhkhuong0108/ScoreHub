$ErrorActionPreference = "Stop"
Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)

function Refresh-EnvPath {
  $machinePath = [System.Environment]::GetEnvironmentVariable("Path", "Machine")
  $userPath = [System.Environment]::GetEnvironmentVariable("Path", "User")
  $extra = @(
    "C:\Program Files\Git\cmd",
    "C:\Program Files\nodejs",
    "C:\Program Files\Tailscale",
    "$env:LOCALAPPDATA\Programs\Python\Python311",
    "$env:LOCALAPPDATA\Programs\Python\Python311\Scripts",
    "$env:LOCALAPPDATA\Programs\Python\Python312",
    "$env:LOCALAPPDATA\Programs\Python\Python312\Scripts",
    "C:\Program Files\Python311",
    "C:\Program Files\Python311\Scripts"
  ) | Where-Object { Test-Path $_ }
  $env:Path = ($extra + $machinePath + $userPath) -join ";"
}

function Ensure-Tool($cmdName, $wingetId, $displayName, $fallbackUrl) {
  Refresh-EnvPath
  if (Get-Command $cmdName -ErrorAction SilentlyContinue) {
    Write-Host "  [OK] Đã có $displayName" -ForegroundColor Green
    return
  }
  Write-Host "  [+] Chưa có $displayName -> Đang tự cài qua winget ($wingetId)..." -ForegroundColor Yellow
  if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
    throw "Chưa cài $displayName và máy không có winget. Tải tại: $fallbackUrl"
  }
  & winget install --id $wingetId -e --source winget --accept-package-agreements --accept-source-agreements --silent
  Start-Sleep -Seconds 3
  Refresh-EnvPath
}

Write-Host "=== ScoreHub — Cài đặt tự động toàn bộ hệ thống (hỗ trợ máy trắng) ===" -ForegroundColor Cyan

Write-Host "[1/5] Kiểm tra & tự cài công cụ nền (Node.js, Python 3.11, MongoDB)..." -ForegroundColor Cyan
Ensure-Tool "node" "OpenJS.NodeJS.LTS" "Node.js LTS" "https://nodejs.org/"
Ensure-Tool "python" "Python.Python.3.11" "Python 3.11" "https://www.python.org/downloads/"

$mongoSvc = Get-Service -Name "MongoDB" -ErrorAction SilentlyContinue
if (-not $mongoSvc -and -not (Get-Command mongod -ErrorAction SilentlyContinue)) {
  Write-Host "  [+] Chưa có MongoDB -> Đang tự cài MongoDB Community Server..." -ForegroundColor Yellow
  & winget install --id MongoDB.Server -e --source winget --accept-package-agreements --accept-source-agreements --silent
  Start-Sleep -Seconds 5
  $mongoSvc = Get-Service -Name "MongoDB" -ErrorAction SilentlyContinue
}
if ($mongoSvc -and $mongoSvc.Status -ne "Running") {
  Write-Host "  [+] Đang bật dịch vụ MongoDB..." -ForegroundColor Yellow
  Start-Service -Name "MongoDB" -ErrorAction SilentlyContinue
  Start-Sleep -Seconds 3
}

Write-Host "[2/5] Cài đặt thư viện Node.js (root + frontend + backend)..." -ForegroundColor Cyan
npm install
if ($LASTEXITCODE -ne 0) { throw "npm install thất bại." }

Write-Host "[3/5] Cài đặt môi trường Python OCR & tải model offline..." -ForegroundColor Cyan
npm run ocr:setup
if ($LASTEXITCODE -ne 0) { throw "npm run ocr:setup thất bại." }

Write-Host "[4/5] Khôi phục dữ liệu MongoDB (2 tài khoản, lớp học, bảng điểm)..." -ForegroundColor Cyan
npm run db:restore
if ($LASTEXITCODE -ne 0) {
  Write-Host "Cảnh báo: Chưa kết nối được MongoDB (hãy mở Services và bật dịch vụ MongoDB), sau đó chạy lại: npm run db:restore" -ForegroundColor Yellow
}

Write-Host "[5/5] Hoàn tất cài đặt!" -ForegroundColor Green
Write-Host ""
Write-Host "Chạy ứng dụng ngay với lệnh:" -ForegroundColor Yellow
Write-Host "  npm start" -ForegroundColor White
Write-Host "Mở web local tại: http://127.0.0.1:5173 (API: http://127.0.0.1:3001)" -ForegroundColor Green
Write-Host ""
Write-Host "Muốn tự cài & bật Tailscale nối với Vercel? Chạy:" -ForegroundColor Yellow
Write-Host "  .\scripts\setup-tailscale.ps1 -UpdateVercel" -ForegroundColor White
