; Inno Setup Script für Ollama Web Client (Windows Desktop-App)
;
; Voraussetzungen vor dem Kompilieren des Setups:
;   1. Windows Desktop-App bauen:
;        .\desktop-win\build-desktop.ps1                 (schlanker Build, benötigt .NET 8 Desktop Runtime)
;      oder:
;        .\desktop-win\build-desktop.ps1 -SelfContained  (eigenständig inkl. .NET Runtime)
;   2. Diese Datei in Inno Setup 6 öffnen und kompilieren (oder per CLI):
;        ISCC.exe desktop-win\OllamaWebClient.iss
;      Optional mit abweichender Versionsnummer:
;        ISCC.exe /DMyAppVersion=1.9.1 desktop-win\OllamaWebClient.iss

#ifndef MyAppVersion
  #define MyAppVersion "1.9.1"
#endif

#define MyAppName "Ollama Web Client"
#define MyAppPublisher "Ollama Web Client"
#define MyAppURL "https://github.com/barni007-pro/ollama-web-client"
#define MyAppExeName "OllamaWebClient.exe"

[Setup]
; Eindeutige AppId (bei zukünftigen Updates NICHT ändern!)
AppId={{B7E4A9D2-3C8F-4F21-9A6E-4D1C8E5F2A90}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppVerName={#MyAppName} {#MyAppVersion}
AppPublisher={#MyAppPublisher}
AppPublisherURL={#MyAppURL}
AppSupportURL={#MyAppURL}/issues
AppUpdatesURL={#MyAppURL}/releases
DefaultDirName={autopf}\{#MyAppName}
DefaultGroupName={#MyAppName}
DisableProgramGroupPage=yes
; Ermöglicht Installation ohne Admin-Rechte (pro Benutzer) oder optional für alle Benutzer
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
; Single-Instance-Mutex aus desktop-win/Program.cs
AppMutex=Local\OllamaWebClient_Desktop_SingleInstance
CloseApplications=yes
RestartApplications=no
OutputDir=installer
OutputBaseFilename=OllamaWebClient_Setup_v{#MyAppVersion}
SetupIconFile=..\public\icons\icon.ico
UninstallDisplayIcon={app}\{#MyAppExeName}
UninstallDisplayName={#MyAppName}
Compression=lzma2/ultra64
SolidCompression=yes
WizardStyle=modern

[Languages]
Name: "german"; MessagesFile: "compiler:Languages\German.isl"
Name: "english"; MessagesFile: "compiler:Default.isl"

[CustomMessages]
german.CreateAutostart=Automatisch beim Start von Windows ausführen
english.CreateAutostart=Start automatically when Windows starts
german.LaunchProgram={#MyAppName} jetzt starten
english.LaunchProgram=Launch {#MyAppName} now
german.RemoveUserData=Möchten Sie auch die gespeicherten Profile, Einstellungen und Chat-Verläufe in "%LOCALAPPDATA%\OllamaWebClient" löschen?
english.RemoveUserData=Do you also want to delete saved profiles, settings, and chat histories in "%LOCALAPPDATA%\OllamaWebClient"?

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"
Name: "autostart"; Description: "{cm:CreateAutostart}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked

[Files]
; Alle Dateien aus desktop-win\publish (funktioniert für Standard-, SingleFile- und SelfContained-Builds)
Source: "publish\*"; DestDir: "{app}"; Excludes: "*.pdb,*.xml"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; IconFilename: "{app}\{#MyAppExeName}"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; IconFilename: "{app}\{#MyAppExeName}"; Tasks: desktopicon

[Registry]
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "OllamaWebClient"; ValueData: """{app}\{#MyAppExeName}"""; Flags: uninsdeletevalue; Tasks: autostart

[Run]
Filename: "{app}\{#MyAppExeName}"; Description: "{cm:LaunchProgram}"; Flags: nowait postinstall skipifsilent

[Code]
procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  UserDataDir: string;
begin
  if CurUninstallStep = usPostUninstall then
  begin
    UserDataDir := ExpandConstant('{localappdata}\OllamaWebClient');
    if DirExists(UserDataDir) and not UninstallSilent then
    begin
      if MsgBox(CustomMessage('RemoveUserData'), mbConfirmation, MB_YESNO or MB_DEFBUTTON2) = IDYES then
      begin
        DelTree(UserDataDir, True, True, True);
      end;
    end;
  end;
end;
