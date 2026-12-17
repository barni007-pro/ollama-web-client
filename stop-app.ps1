# Beendet den lokalen Ollama Web Client Server (Port 4173 / server.mjs).

$ErrorActionPreference = 'SilentlyContinue'
$AppDir = $PSScriptRoot
$Port = 4173
$BaseUrl = "http://127.0.0.1:$Port"
$HealthUrl = "$BaseUrl/__health"
$ShutdownUrl = "$BaseUrl/__shutdown"

function Test-ServerRunning {
  try {
    $res = Invoke-WebRequest -Uri $HealthUrl -UseBasicParsing -TimeoutSec 1
    return ($res.StatusCode -eq 200)
  } catch {
    return $false
  }
}

# 1. Sauberes Beenden über /__shutdown anfordern
try {
  Invoke-WebRequest -Uri $ShutdownUrl -Method Post -UseBasicParsing -TimeoutSec 2 | Out-Null
} catch {
  # Ignorieren (z. B. älterer Server ohne /__shutdown oder bereits beendet)
}

for ($i = 0; $i -lt 15; $i++) {
  if (-not (Test-ServerRunning)) {
    break
  }
  Start-Sleep -Milliseconds 100
}

# 2. Fallback: Prozess über Port 4173 beenden
Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue |
  Select-Object -ExpandProperty OwningProcess -Unique |
  ForEach-Object {
    if ($_ -and $_ -gt 0) {
      Stop-Process -Id $_ -Force -ErrorAction SilentlyContinue
    }
  }

# 3. Fallback: node.exe mit server.mjs aus diesem Verzeichnis beenden
$serverScript = Join-Path $AppDir 'server.mjs'
Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -and ($_.CommandLine -like "*$serverScript*" -or $_.CommandLine -like '*server.mjs*') } |
  ForEach-Object {
    Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
  }
