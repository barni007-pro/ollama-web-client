# Startet nur den lokalen Python-/Tool-Runner (server.mjs auf Port 4173) im Hintergrund,
# ohne ein Browser- oder App-Fenster zu öffnen (AUTO_SHUTDOWN=0).
# Ideal, wenn die Web-App über Docker/Synology genutzt wird.

$ErrorActionPreference = 'Stop'
$AppDir = $PSScriptRoot
$Port = 4173
$BaseUrl = "http://127.0.0.1:$Port"
$HealthUrl = "$BaseUrl/__health"

function Show-MessageBox([string]$Message, [string]$Icon = 'Information') {
  try {
    Add-Type -AssemblyName System.Windows.Forms
    [System.Windows.Forms.MessageBox]::Show($Message, 'Ollama Python Runner', 'OK', $Icon) | Out-Null
  } catch {
    Write-Output $Message
  }
}

function Test-ServerReady {
  try {
    $res = Invoke-WebRequest -Uri $HealthUrl -UseBasicParsing -TimeoutSec 1
    return ($res.StatusCode -eq 200)
  } catch {
    return $false
  }
}

$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
if (-not $nodeCmd) {
  Show-MessageBox 'Node.js wurde nicht gefunden. Bitte installiere Node.js, um den lokalen Python-Runner zu starten.' 'Error'
  exit 1
}

if (-not (Test-ServerReady)) {
  $serverScript = Join-Path $AppDir 'server.mjs'
  $env:AUTO_SHUTDOWN = '0'
  Start-Process -FilePath $nodeCmd.Source -ArgumentList "`"$serverScript`"" -WorkingDirectory $AppDir -WindowStyle Hidden

  $ready = $false
  for ($i = 0; $i -lt 50; $i++) {
    Start-Sleep -Milliseconds 150
    if (Test-ServerReady) {
      $ready = $true
      break
    }
  }
  if (-not $ready) {
    Show-MessageBox "Der lokale Python-Runner auf $BaseUrl konnte nicht gestartet werden." 'Error'
    exit 1
  }
}
