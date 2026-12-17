# Cubling

English · [한국어](README.ko.md)

A Minecraft-style character that lives on your Windows desktop. It walks around, climbs onto your app windows, fishes, naps, and puts up with being picked up and thrown.

![The character stands on the top edge of a window and waves](docs/images/window.png)

![Four moments: walking, swinging from the mouse, eating an apple under a row of hearts, and sleeping in a bed](docs/images/actions.png)

*Pictures: wearing wystn's skin, on a plain test background.*

## Features

- Wanders over the desktop on its own, behind your windows and above the desktop icons. Clicks around it go through to the desktop.
- Stands on the top edge of app windows, rides along when you move them, and gets up and down by ladder or by jumping.
- Can be picked up, swung, and thrown, also onto another monitor. A hard throw costs hearts, and it eats to get them back.
- Finds a free spot between your desktop icons to fish, and lays a bed to sleep in after ten minutes without input.
- Wears your Java Edition skin, downloaded by nickname. Without one it is Steve.
- Leaves while you play a game or the PC works hard (processor or graphics card), and afterwards walks, falls or climbs back in.
- Stops drawing while the screen is locked or every monitor is covered.

The app's menus and windows are in **Korean only** for now.

## Install

Download the installer from the [latest release](https://github.com/wystn/Cubling/releases/latest) and run it. It installs for your user account only and does not ask for administrator rights. The .NET runtime is included.

To update, run the newer installer; your settings stay. To remove it, use **Settings > Apps > Installed apps** in Windows. It asks whether to delete your settings and skin too.

- Needs 64-bit Windows 11, about 160 MB of disk space and the [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/), which Windows 11 normally includes. Windows 10 has not been tested.
- In testing it used about 10% of one CPU core and 130 MB of memory.
- The installer is not code-signed, so Windows may warn about an unknown publisher. If you would rather not run it, you can [build the app yourself](#build-from-source).

## Use

| Do this | And it |
|---|---|
| Click it | Reacts |
| Right-click it, or press and hold for half a second | Opens the action wheel: jump, wave, swing an arm, nod, crouch, sleep, eat, fish |
| Drag it | Is picked up and swings from the mouse |
| Let go while moving fast | Is thrown |
| Click the tray icon | Opens the settings |
| Right-click the tray icon | Opens the menu: settings (설정), actions (동작), hide (캐릭터 숨기기), quit (끝내기) |

The actions are in the tray menu too, so they work from the keyboard. Settings include the skin, a name tag, walking speed, how often it wanders, reduced motion, whether it plays on windows, and starting with Windows.

## Privacy

- It goes online only with Mojang's servers: to get Minecraft's pictures during setup, and, when you enter a nickname in the settings, to send that nickname and get the skin. It has no telemetry.
- It reads the mouse position, where your app windows and desktop icons are and which window is in front, and how long the PC has been idle. To know when you are playing, it checks whether the program in use is on Windows' own list of games, and how busy the processor and graphics card are. It does not read window titles or contents, or what you type.
- Settings, the skin, Minecraft's pictures and a log stay on your PC, in `%APPDATA%\Cubling` and `%LOCALAPPDATA%\Cubling`.
- The character is drawn in WebView2, a Microsoft component with its own updates and diagnostics.

## Minecraft pictures

This repository and the installer contain no Minecraft files. Setup downloads 26 pictures, such as Steve and the red bed, from Mojang's server (39 MB), or reads them from Minecraft: Java Edition on your PC. The [Minecraft EULA](https://www.minecraft.net/eula) applies to them.

## Build from source

You need the [.NET 10 SDK](https://dotnet.microsoft.com/download) and [Node.js](https://nodejs.org).

```powershell
cd web
npm ci
npm run build
cd ..\app
dotnet build
.\bin\Debug\net10.0-windows\Cubling.exe
```

To make the installer, get [Inno Setup 7](https://jrsoftware.org/isinfo.php) and run `installer\build.ps1`.

The code is C# (`app/`: the transparent window, tray and settings) and TypeScript (`web/`: the character, drawn with three.js and skinview3d). [docs/](docs/README.md) explains how it works, in Korean.

## Feedback

Bug reports and suggestions are welcome in [Issues](https://github.com/wystn/Cubling/issues), in English or Korean. The code is open to read, change and share under the license, but this project does not take code contributions.

Cubling is made by [wystn](https://github.com/wystn), who alone is responsible for it. Contact: jiheon.yu@outlook.com

## License

[MIT](LICENSE). Licenses of the libraries it uses are in [THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt).

<sub>Not an official Minecraft product. Not approved by or associated with Mojang or Microsoft.</sub>
