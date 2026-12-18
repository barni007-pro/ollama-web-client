# Baut das Vite-Frontend (dist/) und verpackt es zusammen mit der .NET 8 WebView2 Desktop-App.
#
# Nutzung:
#   .\build-desktop.ps1                  -> Schlanker Offline-Build (~4,5 MB, benötigt .NET 8 Desktop Runtime)
#   .\build-desktop.ps1 -SingleFile      -> Einzelne .exe (benötigt NuGet-Zugang beim ersten Build)
#   .\build-desktop.ps1 -SelfContained   -> Eigenständige Einzel-.exe ohne .NET-Installation (benötigt NuGet-Zugang)

param(
  [switch]$SingleFile,
  [switch]$SelfContained
)

$ErrorActionPreference = 'Stop'
$DesktopDir = $PSScriptRoot
$RootDir = Split-Path -Parent $DesktopDir
$DistDir = Join-Path $RootDir 'dist'
$DistZip = Join-Path $DesktopDir 'dist.zip'
$OutDir = Join-Path $DesktopDir 'publish'

Write-Host '==> 1/3 Baue Web-Frontend (npm run build) ...' -ForegroundColor Cyan
Push-Location $RootDir
try {
  npm run build
  if ($LASTEXITCODE -ne 0) { throw 'npm run build fehlgeschlagen.' }
} finally {
  Pop-Location
}

Write-Host '==> 2/3 Verpacke dist/ als eingebettete Ressource (dist.zip) ...' -ForegroundColor Cyan
if (Test-Path $DistZip) {
  Remove-Item $DistZip -Force
}
Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.IO.Compression.ZipFile]::CreateFromDirectory(
  $DistDir,
  $DistZip,
  [System.IO.Compression.CompressionLevel]::Optimal,
  $false
)

Write-Host '==> 3/3 Baue OllamaWebClient.exe (.NET 8 + WebView2) ...' -ForegroundColor Cyan
if (Test-Path $OutDir) {
  Remove-Item $OutDir -Recurse -Force
}

$csproj = Join-Path $DesktopDir 'OllamaWebClient.csproj'
$nugetCache = Join-Path $env:USERPROFILE '.nuget\packages'

if ($SingleFile -or $SelfContained) {
  $scFlag = if ($SelfContained) { 'true' } else { 'false' }
  dotnet publish $csproj `
    -c Release `
    -r win-x64 `
    --self-contained $scFlag `
    -p:PublishSingleFile=true `
    -p:IncludeNativeLibrariesForSelfExtract=true `
    -p:EnableCompressionInSingleFile=true `
    -o $OutDir
  if ($LASTEXITCODE -ne 0) { throw 'dotnet publish fehlgeschlagen.' }
} else {
  # Offline-fähiger Standard-Build (funktioniert auch hinter Firmenproxy ohne NuGet-Download)
  dotnet restore $csproj --source $nugetCache -p:NuGetAudit=false 2>$null
  if ($LASTEXITCODE -ne 0) {
    dotnet restore $csproj
    if ($LASTEXITCODE -ne 0) { throw 'dotnet restore fehlgeschlagen.' }
  }
  dotnet build $csproj --no-restore -c Release -o $OutDir
  if ($LASTEXITCODE -ne 0) { throw 'dotnet build fehlgeschlagen.' }
}

$exePath = Join-Path $OutDir 'OllamaWebClient.exe'
$totalMb = [Math]::Round(((Get-ChildItem $OutDir -Recurse -File | Measure-Object -Property Length -Sum).Sum) / 1MB, 2)
Write-Host ""
Write-Host "Fertig! Desktop-App erstellt: $exePath (Ordner gesamt: $totalMb MB)" -ForegroundColor Green
