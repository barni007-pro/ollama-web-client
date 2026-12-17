# Erstellt eine Desktop-Verknüpfung "Ollama Web Client" mit eigenem App-Icon.
$AppDir = $PSScriptRoot
$Desktop = [Environment]::GetFolderPath('Desktop')
$ShortcutPath = Join-Path $Desktop 'Ollama Web Client.lnk'
$VbsPath = Join-Path $AppDir 'Ollama Web Client.vbs'
$IconPath = Join-Path $AppDir 'public\icons\icon.ico'

$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($ShortcutPath)
$shortcut.TargetPath = "$env:WINDIR\System32\wscript.exe"
$shortcut.Arguments = "`"$VbsPath`""
$shortcut.WorkingDirectory = $AppDir
$shortcut.Description = 'Ollama Web Client als Desktop-App starten'
if (Test-Path $IconPath) {
  $shortcut.IconLocation = "$IconPath,0"
}
$shortcut.Save()

Write-Host "Desktop-Verknuepfung erstellt: $ShortcutPath"
