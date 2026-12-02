param(
  [int]$Port = 3001,
  [switch]$UpdateVercel
)

$ErrorActionPreference = "Stop"

function Find-Tailscale {
  $cmd = Get-Command tailscale -ErrorAction SilentlyContinue
  if ($cmd) { return $cmd.Source }
  $defaultExe = "C:\Program Files\Tailscale\tailscale.exe"
  if (Test-Path $defaultExe) { return $defaultExe }
  return $null
}

Write-Host "=== ScoreHub — Cài đặt & bật Tailscale Funnel (cổng $Port) ===" -ForegroundColor Cyan

$ts = Find-Tailscale
if (-not $ts) {
  Write-Host "[1/4] Chưa thấy Tailscale trên máy. Đang tự động cài đặt qua winget..." -ForegroundColor Yellow
  $winget = Get-Command winget -ErrorAction SilentlyContinue
  if ($winget) {
    & winget install --id Tailscale.Tailscale -e --accept-package-agreements --accept-source-agreements
    Start-Sleep -Seconds 3
    $ts = Find-Tailscale
  }
  if (-not $ts) {
    Write-Host "Không thể tự cài bằng winget. Đang mở trang tải Tailscale chính thức..." -ForegroundColor Red
    Start-Process "https://tailscale.com/download/windows"
    Write-Host "Hãy cài đặt Tailscale xong rồi chạy lại: .\scripts\setup-tailscale.ps1" -ForegroundColor Yellow
    exit 1
  }
} else {
  Write-Host "[1/4] Đã tìm thấy Tailscale tại: $ts" -ForegroundColor Green
}

Write-Host "[2/4] Kết nối tài khoản Tailscale (nếu chưa đăng nhập, trình duyệt sẽ mở để xác nhận)..." -ForegroundColor Cyan
& $ts up

Write-Host "[3/4] Bật Tailscale Funnel công khai HTTPS cho backend cổng $Port..." -ForegroundColor Cyan
Write-Host "      (Nếu lần đầu dùng Funnel, hãy bấm vào link Tailscale Admin hiện ra để bật Funnel trong 1 click)" -ForegroundColor DarkGray
& $ts funnel --bg $Port

Write-Host "[4/4] Lấy tên miền HTTPS của máy này..." -ForegroundColor Cyan
$statusJson = & $ts status --json | ConvertFrom-Json
$dnsName = ($statusJson.Self.DNSName).TrimEnd(".")
if ($dnsName) {
  $publicUrl = "https://$dnsName"
  Write-Host ""
  Write-Host "SẴN SÀNG! Backend ScoreHub của bạn đang mở công khai tại:" -ForegroundColor Green
  Write-Host "  $publicUrl" -ForegroundColor White
  Write-Host ""

  if ($UpdateVercel) {
    $vercelPath = Join-Path (Split-Path -Parent $PSScriptRoot) "frontend\vercel.json"
    if (Test-Path $vercelPath) {
      $cfg = Get-Content $vercelPath -Raw | ConvertFrom-Json
      foreach ($rw in $cfg.rewrites) {
        if ($rw.source -eq "/api/:path*") {
          $rw.destination = "$publicUrl/api/:path*"
        }
      }
      $cfg | ConvertTo-Json -Depth 10 | Set-Content $vercelPath -Encoding UTF8
      Write-Host "Đã cập nhật tự động frontend\vercel.json -> $publicUrl/api/:path*" -ForegroundColor Green
      Write-Host "Chạy lệnh sau để cập nhật web Vercel:" -ForegroundColor Yellow
      Write-Host "  cd frontend; npx vercel --prod --yes" -ForegroundColor White
    }
  } else {
    Write-Host "Nếu muốn tự động cập nhật URL này vào frontend\vercel.json, chạy:" -ForegroundColor Yellow
    Write-Host "  .\scripts\setup-tailscale.ps1 -UpdateVercel" -ForegroundColor White
  }
} else {
  Write-Host "Đã bật Funnel cổng $Port. Chạy 'tailscale funnel status' để xem URL HTTPS." -ForegroundColor Yellow
}
