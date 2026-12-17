; Makes out\Cubling-<version>-setup.exe from out\app. Run build.ps1, which fills that folder first.
#define Exe "out\app\Cubling.exe"
#define Version GetFileProductVersionString(Exe)
#define Site "https://github.com/wystn/Cubling"
; The folders with the settings, the skin, the game's pictures and the log (app\AppSettings.cs).
#ifndef RoamingData
  #define RoamingData "{userappdata}\Cubling"
  #define LocalData "{localappdata}\Cubling"
#endif

[Setup]
AppId={{DA3091FD-625C-46FA-8221-2F3038EAD418}
AppName=Cubling
AppVersion={#Version}
AppPublisher=wystn
AppPublisherURL={#Site}
AppSupportURL={#Site}/issues
AppUpdatesURL={#Site}/releases
AppCopyright=Copyright (c) 2026 wystn
VersionInfoVersion={#Version}
; For this user only, so no administrator rights are needed.
PrivilegesRequired=lowest
DefaultDirName={autopf}\Cubling
; One page before installing: the welcome page, with a button for the folder.
DisableWelcomePage=no
DisableDirPage=yes
DisableProgramGroupPage=yes
DisableReadyPage=yes
SetupArchitecture=x64
MinVersion=10.0
ShowLanguageDialog=auto
WizardStyle=modern dynamic
WizardImageFile=icon.png
WizardImageFileDynamicDark=icon.png
WizardImageBackColor=none
WizardImageBackColorDynamicDark=none
WizardSmallImageFile=icon.png
WizardSmallImageFileDynamicDark=icon.png
WizardSmallImageBackColor=none
WizardSmallImageBackColorDynamicDark=none
SetupIconFile=..\app\Cubling.ico
UninstallDisplayIcon={app}\Cubling.exe
UninstallDisplayName=Cubling
; PrepareToInstall closes the app.
CloseApplications=no
SolidCompression=yes
OutputDir=out
OutputBaseFilename=Cubling-{#Version}-setup

[Languages]
Name: "ko"; MessagesFile: "compiler:Languages\Korean.isl"
Name: "en"; MessagesFile: "compiler:Default.isl"

[CustomMessages]
ko.Welcome=바탕화면에 사는 작은 블록 친구
en.Welcome=A little block friend for your desktop
ko.Folder=설치 위치(&L)...
en.Folder=&Location...
ko.InFolder=설치 위치: %1
en.InFolder=Location: %1
ko.Done=설치했습니다
en.Done=Installed
ko.GettingArt=마인크래프트 그림을 준비하는 중...
en.GettingArt=Getting the Minecraft pictures ready...
ko.StillRunning=실행 중인 Cubling을 끄지 못했습니다. 작업 표시줄 오른쪽의 캐릭터 얼굴 아이콘을 우클릭해 "끝내기"를 누른 뒤 다시 시도해 주세요.
en.StillRunning=Cubling is running and could not be closed. Right-click its face icon at the right end of the taskbar, choose "끝내기" (quit), and try again.
ko.DeleteData=설정, 스킨, 저장해 둔 마인크래프트 그림도 지울까요?%n%n"아니요"를 누르면 남겨 두고, 다시 설치했을 때 그대로 씁니다.
en.DeleteData=Delete your settings, skin and saved Minecraft pictures too?%n%nChoose No to keep them for the next time you install it.
ko.DataLeft=일부 파일을 지우지 못했습니다. 직접 지워 주세요:
en.DataLeft=Some files could not be deleted. Please delete them yourself:

[Files]
Source: "out\app\*"; DestDir: "{app}"; Flags: recursesubdirs ignoreversion

[Icons]
Name: "{autoprograms}\Cubling"; Filename: "{app}\Cubling.exe"

[Registry]
; The app makes these itself for "start with Windows" (app\Startup.cs); here they are only removed with it.
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueName: "Cubling"; Flags: dontcreatekey uninsdeletevalue
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run"; ValueName: "Cubling"; Flags: dontcreatekey uninsdeletevalue

[Run]
Filename: "{app}\Cubling.exe"; Parameters: "--get-game-art"; StatusMsg: "{cm:GettingArt}"
Filename: "{app}\Cubling.exe"; Description: "{cm:LaunchProgram,Cubling}"; Flags: postinstall nowait skipifsilent

[Code]
function OpenEvent(Access: DWORD; Inherit: BOOL; Name: String): THandle; external 'OpenEventW@kernel32.dll stdcall';
function SetEvent(Event: THandle): BOOL; external 'SetEvent@kernel32.dll stdcall';
function CloseHandle(Event: THandle): BOOL; external 'CloseHandle@kernel32.dll stdcall';

{ Ask the running app to quit (app\Program.cs) and wait for it. }
function CloseApp: Boolean;
var
  Quit: THandle;
  I: Integer;
begin
  for I := 1 to 100 do
  begin
    if not CheckForMutexes('Local\Cubling') then
    begin
      if I > 1 then Sleep(1000); { its process ends a moment later }
      Break;
    end;
    Quit := OpenEvent(2 { EVENT_MODIFY_STATE }, False, 'Local\Cubling.Quit');
    if Quit <> 0 then
    begin
      SetEvent(Quit);
      CloseHandle(Quit);
    end;
    Sleep(100);
  end;
  Result := not CheckForMutexes('Local\Cubling');
end;

var
  FolderButton: TNewButton;

procedure ChooseFolder(Sender: TObject);
var
  Folder: String;
begin
  Folder := WizardDirValue;
  if not BrowseForFolder(SetupMessage(msgBrowseDialogLabel), Folder, False) then Exit;
  { always a folder of its own }
  if CompareText(ExtractFileName(RemoveBackslash(Folder)), 'Cubling') <> 0 then Folder := AddBackslash(Folder) + 'Cubling';
  WizardForm.DirEdit.Text := Folder;
  WizardForm.WelcomeLabel2.Caption := CustomMessage('Welcome') + #13#10#13#10 + FmtMessage(CustomMessage('InFolder'), [Folder]);
end;

{ The picture in the middle with a few words under it, like the window of a Mac disk image. }
procedure Center(Page: TNewNotebookPage; Image: TBitmapImage; Heading, Words: TNewStaticText);
var
  Size: Integer;
begin
  Size := ScaleY(190);
  Image.SetBounds((Page.Width - Size) div 2, ScaleY(34), Size, Size);
  Heading.AutoSize := False;
  Heading.Alignment := taCenter;
  Heading.Font.Size := 20;
  Heading.SetBounds(ScaleX(16), Image.Top + Size + ScaleY(18), Page.Width - ScaleX(32), ScaleY(40));
  Words.AutoSize := False;
  Words.Alignment := taCenter;
  Words.SetBounds(ScaleX(16), Heading.Top + Heading.Height + ScaleY(2), Page.Width - ScaleX(32), ScaleY(54));
end;

procedure InitializeWizard;
begin
  Center(WizardForm.WelcomePage, WizardForm.WizardBitmapImage, WizardForm.WelcomeLabel1, WizardForm.WelcomeLabel2);
  WizardForm.WelcomeLabel1.Caption := 'Cubling';
  WizardForm.WelcomeLabel2.Caption := CustomMessage('Welcome');
  Center(WizardForm.FinishedPage, WizardForm.WizardBitmapImage2, WizardForm.FinishedHeadingLabel, WizardForm.FinishedLabel);
  FolderButton := TNewButton.Create(WizardForm);
  FolderButton.Parent := WizardForm;
  FolderButton.Caption := CustomMessage('Folder');
  FolderButton.SetBounds(WizardForm.ClientWidth - WizardForm.CancelButton.Left - WizardForm.CancelButton.Width, WizardForm.CancelButton.Top, ScaleX(110), WizardForm.CancelButton.Height);
  FolderButton.OnClick := @ChooseFolder;
end;

procedure CurPageChanged(Page: Integer);
begin
  FolderButton.Visible := Page = wpWelcome;
  if Page = wpWelcome then WizardForm.NextButton.Caption := SetupMessage(msgButtonInstall);
  if Page = wpFinished then
  begin
    WizardForm.FinishedHeadingLabel.Caption := CustomMessage('Done');
    WizardForm.FinishedLabel.Visible := False;
    WizardForm.RunList.SetBounds((WizardForm.FinishedPage.Width - ScaleX(170)) div 2, WizardForm.FinishedLabel.Top + ScaleY(6), ScaleX(170), ScaleY(30));
  end;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  if not CloseApp then Result := CustomMessage('StillRunning');
end;

function DeleteFolder(Folder: String): Boolean;
var
  I: Integer;
begin
  for I := 1 to 50 do { the page's engine lets go of its files a little after the app }
  begin
    if not DirExists(Folder) or DelTree(Folder, True, True, True) then Break;
    Sleep(100);
  end;
  Result := not DirExists(Folder);
end;

procedure CurUninstallStepChanged(Step: TUninstallStep);
var
  Roaming, Local: String;
begin
  if Step = usUninstall then
    while not CloseApp do
      if SuppressibleMsgBox(CustomMessage('StillRunning'), mbError, MB_RETRYCANCEL, IDCANCEL) <> IDRETRY then Abort;
  if (Step = usPostUninstall) and not UninstallSilent then
  begin
    Roaming := ExpandConstant('{#RoamingData}');
    Local := ExpandConstant('{#LocalData}');
    if (DirExists(Roaming) or DirExists(Local)) and (SuppressibleMsgBox(CustomMessage('DeleteData'), mbConfirmation, MB_YESNO or MB_DEFBUTTON2, IDNO) = IDYES) then
    begin
      if not DeleteFolder(Roaming) then MsgBox(CustomMessage('DataLeft') + #13#10 + Roaming, mbError, MB_OK);
      if not DeleteFolder(Local) then MsgBox(CustomMessage('DataLeft') + #13#10 + Local, mbError, MB_OK);
    end;
  end;
end;
