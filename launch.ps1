param([int]$Port = 8765)
# Launches the local HTTP-served Sketcher. HTTP (not file://) is required for automatic
# offline black-tech directive decoding: fetch() and untainted canvas pixel reads.
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$base = "http://127.0.0.1:$Port"
$url = "$base/index.html"
$ready = $false
try {
  $r = Invoke-WebRequest -Uri "$base/__shiptool_ping" -UseBasicParsing -TimeoutSec 1 -ErrorAction Stop
  if ($r.Content -eq 'SHIP_SKETCHER_SERVER') { $ready = $true }
} catch { }
if (-not $ready) {
  $serve = Join-Path $root 'serve.ps1'
  $args = '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + $serve + '" -Port ' + $Port
  Start-Process -FilePath 'powershell.exe' -ArgumentList $args -WindowStyle Hidden
  for ($i = 0; $i -lt 40; $i++) {
    Start-Sleep -Milliseconds 200
    try {
      $r = Invoke-WebRequest -Uri "$base/__shiptool_ping" -UseBasicParsing -TimeoutSec 1 -ErrorAction Stop
      if ($r.Content -eq 'SHIP_SKETCHER_SERVER') { $ready = $true; break }
    } catch { }
  }
}
if ($ready) { Start-Process $url }
else {
  Write-Host "Could not start local server on $base ; falling back to file:// (automatic offline art decoding will be unavailable)."
  Start-Process -FilePath (Join-Path $root 'index.html')
}
