$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
$taskRoot = (Get-Location).Path
$env:TEMP = Join-Path $taskRoot 'storage\tmp'
$env:TMP = $env:TEMP
New-Item -ItemType Directory -Force -Path $env:TEMP | Out-Null
if (!(Test-Path -LiteralPath 'python-worker\.venv\Scripts\python.exe')) {
  python -m venv python-worker/.venv
  if ($LASTEXITCODE -ne 0) { throw 'Could not create Python virtualenv.' }
}
& python-worker/.venv/Scripts/python.exe -m pip install --cache-dir storage/pip-cache -r worker/requirements.txt
if ($LASTEXITCODE -ne 0) { throw 'Could not install OCR dependencies.' }
& python-worker/.venv/Scripts/python.exe worker/worker.py --download-models
if ($LASTEXITCODE -ne 0) { throw 'Model download failed. Check Internet access and run npm run ocr:models.' }
Write-Output 'Local OCR is ready. Models can now run offline.'
