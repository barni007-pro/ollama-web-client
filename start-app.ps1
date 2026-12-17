# Startet den lokalen Ollama Web Client Server (falls noch nicht aktiv)
# und öffnet die Web-App im nativen Edge/Chrome App-Fenster ohne Browser-Leiste.

$ErrorActionPreference = 'Stop'
$AppDir = $PSScriptRoot
$Port = 4173
$BaseUrl = "http://127.0.0.1:$Port"
$HealthUrl = "$BaseUrl/__health"

function Show-ErrorBox([string]$Message) {
  try {
    Add-Type -AssemblyName System.Windows.Forms
    [System.Windows.Forms.MessageBox]::Show($Message, 'Ollama Web Client', 'OK', 'Error') | Out-Null
  } catch {
    Write-Error $Message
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

function Find-AppBrowser {
  $candidates = @(
    "$env:ProgramFiles (x86)\Microsoft\Edge\Application\msedge.exe",
    "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
    "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
    "$env:ProgramFiles (x86)\Google\Chrome\Application\chrome.exe",
    "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe"
  )
  foreach ($path in $candidates) {
    if ($path -and (Test-Path $path)) { return $path }
  }
  foreach ($cmdName in @('msedge.exe', 'chrome.exe')) {
    $found = Get-Command $cmdName -ErrorAction SilentlyContinue
    if ($found) { return $found.Source }
  }
  return $null
}

# 1. Node.js prüfen
$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
if (-not $nodeCmd) {
  Show-ErrorBox 'Node.js wurde nicht gefunden. Bitte installiere Node.js, um die lokale App zu starten.'
  exit 1
}

# 2. Falls dist/index.html fehlt, einmalig bauen
$distIndex = Join-Path $AppDir 'dist\index.html'
if (-not (Test-Path $distIndex)) {
  $npmCmd = Get-Command npm.cmd -ErrorAction SilentlyContinue
  if (-not $npmCmd) {
    Show-ErrorBox 'dist/index.html fehlt und npm konnte nicht gefunden werden.'
    exit 1
  }
  Start-Process -FilePath $npmCmd.Source -ArgumentList 'run', 'build' -WorkingDirectory $AppDir -WindowStyle Hidden -Wait
  if (-not (Test-Path $distIndex)) {
    Show-ErrorBox 'Der Build (npm run build) ist fehlgeschlagen.'
    exit 1
  }
}

# 3. Lokalen Server starten, falls noch nicht aktiv
if (-not (Test-ServerReady)) {
  $serverScript = Join-Path $AppDir 'server.mjs'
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
    Show-ErrorBox "Der lokale Server auf $BaseUrl konnte nicht gestartet werden."
    exit 1
  }
}

# 4. Als eigenständiges App-Fenster starten (Edge oder Chrome --app=...)
$browser = Find-AppBrowser
if ($browser) {
  Start-Process -FilePath $browser -ArgumentList "--app=$BaseUrl"
} else {
  Start-Process $BaseUrl
}
