' Fensterloser 1-Klick-Starter nur für den lokalen Python-/Tool-Runner (ohne App-Fenster)
Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")
dir = fso.GetParentFolderName(WScript.ScriptFullName)
cmd = "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & dir & "\start-python-runner.ps1"""
shell.Run cmd, 0, False
