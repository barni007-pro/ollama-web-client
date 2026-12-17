' Fensterloser Starter für Ollama Web Client (startet lokalen Server + App-Fenster)
Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")
dir = fso.GetParentFolderName(WScript.ScriptFullName)
cmd = "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & dir & "\start-app.ps1"""
shell.Run cmd, 0, False
