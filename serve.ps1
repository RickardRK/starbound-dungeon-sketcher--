param([int]$Port = 8765)
# Tiny static file server for Starbound Dungeon Sketcher (needed for offline black-tech decoding).
$ErrorActionPreference = 'Stop'
$root = [System.IO.Path]::GetFullPath($PSScriptRoot)
$mime = @{ '.html'='text/html; charset=utf-8'; '.htm'='text/html; charset=utf-8'; '.js'='application/javascript; charset=utf-8'; '.mjs'='application/javascript; charset=utf-8';
  '.css'='text/css; charset=utf-8'; '.json'='application/json; charset=utf-8'; '.png'='image/png'; '.jpg'='image/jpeg'; '.jpeg'='image/jpeg'; '.gif'='image/gif';
  '.svg'='image/svg+xml'; '.wasm'='application/wasm'; '.txt'='text/plain; charset=utf-8'; '.md'='text/plain; charset=utf-8'; '.bin'='application/octet-stream' }
$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add("http://127.0.0.1:$Port/")
try { $listener.Start() } catch { Write-Host "Cannot listen on 127.0.0.1:$Port : $($_.Exception.Message)"; exit 1 }
[System.IO.File]::WriteAllText((Join-Path $root 'server.pid'), "$PID`n")
Write-Host "Starbound Dungeon Sketcher server: http://127.0.0.1:$Port/index.html"
while ($listener.IsListening) {
  $ctx = $null
  try {
    $ctx = $listener.GetContext()
    $req = $ctx.Request; $resp = $ctx.Response
    $rel = [System.Uri]::UnescapeDataString($req.Url.AbsolutePath).TrimStart('/')
    if ($rel -eq '') { $rel = 'index.html' }
    if ($rel -eq '__shiptool_ping') { $bytes = [Text.Encoding]::UTF8.GetBytes('SHIP_SKETCHER_SERVER'); $resp.ContentType = 'text/plain'; $resp.StatusCode = 200; $resp.ContentLength64 = $bytes.Length; $resp.OutputStream.Write($bytes,0,$bytes.Length); $resp.Close(); continue }
    $rel = $rel.Replace('/', '\')
    $path = [System.IO.Path]::GetFullPath((Join-Path $root $rel))
    if (-not $path.StartsWith($root + '\', [System.StringComparison]::OrdinalIgnoreCase)) { $resp.StatusCode = 403; $resp.Close(); continue }
    if (Test-Path -LiteralPath $path -PathType Leaf) {
      $bytes = [System.IO.File]::ReadAllBytes($path)
      $ext = [System.IO.Path]::GetExtension($path).ToLowerInvariant()
      $resp.ContentType = if ($mime.ContainsKey($ext)) { $mime[$ext] } else { 'application/octet-stream' }
      $resp.Headers['Cache-Control'] = 'no-store, max-age=0'
      $resp.StatusCode = 200; $resp.ContentLength64 = $bytes.Length
      $resp.OutputStream.Write($bytes, 0, $bytes.Length)
    } else { $resp.StatusCode = 404; $resp.ContentType = 'text/plain'; $msg=[Text.Encoding]::UTF8.GetBytes('Not found'); $resp.ContentLength64=$msg.Length; $resp.OutputStream.Write($msg,0,$msg.Length) }
    $resp.Close()
  } catch {
    try { if ($ctx) { $ctx.Response.StatusCode = 500; $ctx.Response.Close() } } catch {}
  }
}
