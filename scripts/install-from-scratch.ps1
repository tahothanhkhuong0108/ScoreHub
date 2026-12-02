<#
  ScoreHub — Cài đặt tự động TỪ CON SỐ 0 trên máy Windows trắng hoàn toàn!
  Chạy bằng PowerShell (Run as Administrator):
    irm https://raw.githubusercontent.com/tahothanhkhuong0108/ScoreHub/main/scripts/install-from-scratch.ps1 | iex
#>

$ErrorActionPreference = "Stop"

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
    "C:\Program Files\Python311\Scripts",
    "C:\Program Files\MongoDB\Server\8.0\bin",
    "C:\Program Files\MongoDB\Server\7.0\bin"
  ) | Where-Object { Test-Path $_ }
  $env:Path = ($extra + $machinePath + $userPath) -join ";"
}

function Ensure-WingetApp($cmdName, $wingetId, $displayName, $fallbackUrl) {
  Refresh-EnvPath
  if (Get-Command $cmdName -ErrorAction SilentlyContinue) {
    Write-Host "  [OK] Đã có $displayName" -ForegroundColor Green
    return
  }
  Write-Host "  [+] Chưa có $displayName -> Đang tự động cài qua winget ($wingetId)..." -ForegroundColor Yellow
  if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
    Write-Host "  [!] Máy không có winget. Hãy tải cài thủ công $displayName tại: $fallbackUrl" -ForegroundColor Red
    Start-Process $fallbackUrl
    throw "Thiếu $displayName"
  }
  & winget install --id $wingetId -e --source winget --accept-package-agreements --accept-source-agreements --silent
  Start-Sleep -Seconds 3
  Refresh-EnvPath
  if (-not (Get-Command $cmdName -ErrorAction SilentlyContinue)) {
    Write-Host "  [!] Đã cài $displayName nhưng cần mở lại PowerShell mới nếu lệnh chưa nhận." -ForegroundColor Yellow
  } else {
    Write-Host "  [OK] Đã cài xong $displayName" -ForegroundColor Green
  }
}

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "  ScoreHub — Tự động cài đặt toàn bộ cho máy Windows trắng" -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan

Write-Host "`n[Bước 1/6] Kiểm tra & tự cài công cụ nền (Git, Node.js, Python 3.11, MongoDB)..." -ForegroundColor Cyan
Ensure-WingetApp "git" "Git.Git" "Git" "https://git-scm.com/download/win"
Ensure-WingetApp "node" "OpenJS.NodeJS.LTS" "Node.js LTS" "https://nodejs.org/"
Ensure-WingetApp "python" "Python.Python.3.11" "Python 3.11" "https://www.python.org/downloads/"

# MongoDB Community Server
Refresh-EnvPath
$mongoSvc = Get-Service -Name "MongoDB" -ErrorAction SilentlyContinue
if (-not $mongoSvc -and -not (Get-Command mongod -ErrorAction SilentlyContinue)) {
  Write-Host "  [+] Chưa có MongoDB -> Đang tự động cài MongoDB Community Server..." -ForegroundColor Yellow
  & winget install --id MongoDB.Server -e --source winget --accept-package-agreements --accept-source-agreements --silent
  Start-Sleep -Seconds 5
  Refresh-EnvPath
  $mongoSvc = Get-Service -Name "MongoDB" -ErrorAction SilentlyContinue
}
if ($mongoSvc) {
  if ($mongoSvc.Status -ne "Running") {
    Write-Host "  [+] Đang khởi động dịch vụ MongoDB..." -ForegroundColor Yellow
    Start-Service -Name "MongoDB" -ErrorAction SilentlyContinue
    Start-Sleep -Seconds 3
  }
  Write-Host "  [OK] MongoDB đang chạy." -ForegroundColor Green
} else {
  Write-Host "  [!] Nếu dịch vụ MongoDB chưa tự bật, hãy mở Services (services.msc) và Start dịch vụ 'MongoDB Server'." -ForegroundColor Yellow
}

# Clone repo
$targetDir = Join-Path (Get-Location).Path "ScoreHub"
if (Test-Path (Join-Path (Get-Location).Path "package.json")) {
  $targetDir = (Get-Location).Path
}
Write-Host "`n[Bước 2/6] Tải mã nguồn ScoreHub về $targetDir..." -ForegroundColor Cyan
if (-not (Test-Path (Join-Path $targetDir "package.json"))) {
  git clone https://github.com/tahothanhkhuong0108/ScoreHub.git $targetDir
}
Set-Location -LiteralPath $targetDir

Write-Host "`n[Bước 3/6] Cài đặt thư viện Node.js (frontend + backend)..." -ForegroundColor Cyan
npm install

Write-Host "`n[Bước 4/6] Cài đặt Python OCR (.venv + RapidOCR/ONNX + tải model offline)..." -ForegroundColor Cyan
npm run ocr:setup

Write-Host "`n[Bước 5/6] Khôi phục toàn bộ dữ liệu MongoDB (2 tài khoản + các lớp + storage)..." -ForegroundColor Cyan
npm run db:restore

Write-Host "`n[Bước 6/6] Bạn có muốn tự động cài & bật Tailscale Funnel cổng 3001 luôn không?" -ForegroundColor Cyan
$ans = Read-Host "Gõ Y để cài Tailscale ngay, hoặc nhấn Enter để bỏ qua"
if ($ans -match "^[Yy]") {
  & powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\setup-tailscale.ps1 -UpdateVercel
}

Write-Host "`n==========================================================" -ForegroundColor Green
Write-Host "  HOÀN TẤT 100%! ScoreHub đã sẵn sàng chạy trên máy này." -ForegroundColor Green
Write-Host "  Chạy ngay với lệnh:" -ForegroundColor Yellow
Write-Host "    cd `"$targetDir`"" -ForegroundColor White
Write-Host "    npm start" -ForegroundColor White
Write-Host "  Web local: http://127.0.0.1:5173 | API: http://127.0.0.1:3001" -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Green
