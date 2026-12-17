' Fensterloser Stopper für Ollama Web Client (beendet den lokalen Server)
Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")
dir = fso.GetParentFolderName(WScript.ScriptFullName)
cmd = "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & dir & "\stop-app.ps1"""
shell.Run cmd, 0, False
