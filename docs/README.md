# Cubling 문서

바탕화면 위를 마인크래프트 스타일 캐릭터가 걸어 다니는 Windows 프로그램입니다.
이 폴더는 코드를 처음 보는 사람도 따라올 수 있게 쉬운 말로 쓴 설명서입니다.

## 한 문장으로

**투명한 창 하나를 모니터 하나에 깔고, 그 안의 작은 웹 페이지가 3D 캐릭터를 그립니다.**
창은 C#으로, 캐릭터는 TypeScript로 만들었습니다.

## 읽는 순서

| 순서 | 문서 | 내용 |
|---|---|---|
| 1 | [architecture.md](architecture.md) | 큰 그림: 두 부분이 어떻게 나뉘고 서로 무엇을 주고받는지 |
| 2 | [app.md](app.md) | C# 앱: 투명 창, 트레이 아이콘, 설정 창, 파일별 설명 |
| 3 | [character.md](character.md) | 캐릭터 페이지: 상태(걷기, 자기, 낚시 등)와 그리는 방법, 파일별 설명 |
| 4 | [resources.md](resources.md) | CPU·메모리를 얼마나 쓰는지, 언제 멈추는지, 저장하는 파일과 인터넷 사용 |

## 폴더 구조

```
(프로젝트 폴더)
├─ app/        C# 앱 (Windows 창, 트레이 아이콘, 설정 창)
│  ├─ *.cs             코드
│  ├─ Cubling.csproj   프로젝트 설정 (.NET 10, WinForms, WebView2, 버전)
│  ├─ Cubling.ico      exe 아이콘 (한 변이 열린 큐브, 파란 선 #3b82f6. 48px까지는 선을 픽셀에 맞춰 따로 그림)
│  ├─ bin/  obj/       빌드하면 생기는 폴더 (직접 고치지 않음)
├─ web/        캐릭터를 그리는 웹 페이지
│  ├─ src/             TypeScript 코드
│  ├─ static/          index.html (페이지 뼈대)
│  ├─ dist/            빌드 결과 (main.js, index.html). 직접 고치지 않음
│  ├─ node_modules/    내려받은 라이브러리 (직접 고치지 않음)
│  ├─ build.mjs        빌드 스크립트
│  └─ package.json     쓰는 라이브러리 목록
├─ installer/  설치 파일 만들기
│  ├─ Cubling.iss      설치·제거할 때 하는 일 (Inno Setup 스크립트)
│  ├─ icon.png         첫 화면과 완료 화면의 그림 (앱 아이콘과 같은 그림)
│  ├─ build.ps1        페이지 빌드부터 설치 파일까지 한 번에 만드는 스크립트
│  └─ out/             만든 설치 파일 (직접 고치지 않음)
└─ docs/       지금 읽고 있는 문서
```

## 쓰인 언어와 도구

| 부분 | 언어 | 주요 도구 |
|---|---|---|
| 앱 (`app/`) | C# | .NET 10, Windows Forms(창), WebView2(창 안에 웹 페이지 띄우기) |
| 캐릭터 (`web/`) | TypeScript | three.js(3D 그리기), skinview3d(마인크래프트 플레이어 모델), esbuild(묶기) |

TypeScript는 JavaScript에 "이 값은 숫자다" 같은 타입 표시를 더한 언어입니다. 빌드하면 평범한 JavaScript 한 파일(`web/dist/main.js`)이 됩니다.

## JetBrains로 열기

- **Rider**가 있으면 프로젝트 폴더 전체를 여세요. C#과 TypeScript를 둘 다 읽습니다. `app/Cubling.csproj`를 열어도 됩니다.
- **WebStorm**은 `web` 폴더를 열면 캐릭터 코드를 편하게 볼 수 있습니다. C# 파일은 글자로만 보입니다.
- **IntelliJ IDEA**는 Ultimate 판이면 TypeScript를 읽습니다. C#은 읽지 못합니다.

## 빌드하고 실행하기

필요한 것: [.NET 10 SDK](https://dotnet.microsoft.com/download), [Node.js](https://nodejs.org), Microsoft Edge WebView2 런타임(Windows 11에는 들어 있음).

```powershell
# 1. 캐릭터 페이지 빌드 (web 폴더에서)
npm install
npm run build

# 2. 앱 빌드 (app 폴더에서). web/dist가 bin 안으로 복사됩니다.
dotnet build -c Debug

# 3. 실행
.\bin\Debug\net10.0-windows\Cubling.exe
```

- 이미 켜져 있으면 두 번째 실행은 아무것도 하지 않고 끝납니다(하나만 뜨게 막아 둠).
- 끄려면 작업 표시줄 오른쪽의 캐릭터 얼굴 아이콘을 우클릭하고 "끝내기"를 누르세요.
- 페이지 코드만 고쳤으면 1번 뒤에 2번을 다시 해야 앱이 새 페이지를 씁니다.

## 설치 파일 만들기

[Inno Setup 7](https://jrsoftware.org/isinfo.php)을 설치하고(`winget install JRSoftware.InnoSetup.7`), 프로젝트 폴더에서 실행합니다.

```powershell
.\installer\build.ps1
```

`installer/out/Cubling-<버전>-setup.exe`(약 51MB)가 생깁니다. 버전은 `app/Cubling.csproj`의 `Version`을 따릅니다.

- .NET 런타임을 함께 넣어, 쓰는 사람이 따로 설치할 것이 없습니다.
- 빌드한 PC의 폴더 이름이 프로그램에 남지 않게 만듭니다(`PathMap`, `DebugType=none`).
- 코드 서명은 하지 않습니다. 그래서 처음 실행할 때 Windows가 "알 수 없는 게시자"라고 경고할 수 있습니다.

**설치할 때**
- 지금 사용자의 `%LOCALAPPDATA%\Programs\Cubling`에 넣고, 시작 메뉴와 Windows의 "설치된 앱"에 등록합니다. 관리자 권한은 묻지 않습니다.
- 앱이 켜져 있으면 알아서 끕니다. 앱은 `Local\Cubling.Quit` 신호를 받으면 정상 종료합니다(`Program.cs`).
- 화면은 첫 화면, 진행, 완료 세 개뿐입니다. 폴더는 첫 화면의 "설치 위치"에서 바꿀 수 있습니다.
- 설치 끝에 앱을 `--get-game-art`로 한 번 실행해 게임 그림을 받습니다. 다 있으면 바로 끝납니다. 받지 못해도 설치는 끝나고, 앱이 켜질 때 다시 받습니다.

**제거할 때**
- 앱을 끄고, 설치한 파일과 시작 메뉴, 자동 시작 등록을 지웁니다.
- 설정, 스킨, 저장해 둔 그림, 로그도 지울지 묻습니다. 조용히 제거할 때(`/VERYSILENT`)는 묻지 않고 남겨 둡니다.

## 테스트할 때만 쓰는 설정

환경 변수로 켜는 것들입니다. 평소에는 쓰지 않습니다.

| 이름 | 하는 일 |
|---|---|
| `MC_DEBUG_PORT=9333` | 페이지에 개발자 도구 연결 포트를 엽니다(이 PC 안에서만). 자동 테스트가 씁니다 |
| `MC_TEST_WINDOW=x,y,w,h` | 바탕화면 대신 작은 항상-위 창에 띄웁니다. `;`로 여러 개를 이으면 그만큼의 모니터처럼 다룹니다 |
| `MC_TEST_GAME=창 번호` | 이 창(HWND, 십진수)이 보이는 동안 게임 중인 것으로 칩니다 |
| `MC_OPEN_SETTINGS=1` | 켜자마자 설정 창을 엽니다 |
| `MC_TEST_HOME=폴더` | 사용자 폴더(설정, 스킨, 로그, 게임 찾는 곳) 대신 이 폴더를 씁니다. 게임이 없는 PC를 흉내 낼 때 씁니다 |

## 지금 상태 (2026-12-18)

- 되는 것: 혼자 걷기·둘러보기·침대에서 자기, 클릭 반응, 행동 휠과 트레이 메뉴로 동작 8가지 시키기, 들어서 흔들기·던지기, 다치면 하트가 줄고 음식 먹기, 아이콘과 앱 창을 피해 낚시하기, 닉네임으로 스킨 받기, 설치된 게임이나 Mojang에서 게임 그림 가져오기.
- 앱 창과 놀기: 창 위에 서고 걷기, 움직이는 창을 따라가기, 사다리와 점프로 오르내리기(혼자 올라가기는 끌 수 있음), 창 뒤에 떨어지면 보이는 곳으로 뛰어나오기, 지금 모니터가 창에 다 가려지면 옆 모니터로 가기, 들고 또는 던져서 다른 모니터로 옮기기.
- 자리 비우기: 게임을 켜거나 PC가 무거운 작업을 하면 사라지고, 끝나면 들어오는 장면과 함께 돌아오기.
- 숨겨 둔 것: 조작 모드(키보드로 움직이기). 다른 프로그램에서 글을 쓸 때 W·A·S·D를 가져가는 문제로 숨겼습니다. 코드는 남아 있습니다(`app/ControlMode.cs`의 `Available = false`).
- 계획 중: 명령 창으로 파일 옮기기.
