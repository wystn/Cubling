using System.Runtime.InteropServices;
using static Cubling.Native;

namespace Cubling;

/// <summary>
/// Control mode, turned on and off with a hotkey. While on, the arrow keys, WASD, Space and Esc move the character
/// instead of reaching other apps, and a click on the desktop sends the character there (the desktop still gets the click).
/// </summary>
sealed class ControlMode : IDisposable
{
    /// <summary>
    /// Parked for now: while on, it also took W/A/S/D from apps the user was typing in. When false the hotkey is not
    /// registered and the tray menu and settings do not show the mode.
    /// </summary>
    public static readonly bool Available = false;

    /// <summary>Hotkeys to pick from; "" means none (tray menu only). Ctrl+Alt+Space (other apps use it) and Ctrl+Alt+T (kept for a command window) are left out.</summary>
    public static readonly string[] Hotkeys = ["Ctrl+Alt+M", "Ctrl+Alt+K", "Ctrl+Alt+J", "Ctrl+Alt+G", ""];
    const int HotkeyId = 1;

    readonly AppSettings settings;
    readonly OverlayForm overlay;
    readonly HotkeyWindow window;
    readonly System.Windows.Forms.Timer timer = new() { Interval = 250 }; // runs only while on
    long lastUse;

    public bool On { get; private set; }
    public event Action<bool>? Changed;
    public event Action? HotkeyChanged;
    /// <summary>Something to tell the user in a tray notification.</summary>
    public event Action<string>? Notice;

    public ControlMode(AppSettings settings, OverlayForm overlay)
    {
        this.settings = settings;
        this.overlay = overlay;
        window = new HotkeyWindow(Toggle);
        timer.Tick += OnTick;
    }

    public string Hotkey => Array.IndexOf(Hotkeys, settings.ControlHotkey) >= 0 ? settings.ControlHotkey : Hotkeys[0];

    /// <summary>Why the hotkey could not be registered, or null.</summary>
    public string? HotkeyError { get; private set; }

    /// <summary>Register the hotkey from the settings. Returns what to tell the user when another app already uses it.</summary>
    public string? RegisterHotkey()
    {
        UnregisterHotKey(window.Handle, HotkeyId);
        HotkeyError = Register(Hotkey);
        HotkeyChanged?.Invoke();
        return HotkeyError;
    }

    string? Register(string hotkey)
    {
        if (hotkey == "") return null;
        if (RegisterHotKey(window.Handle, HotkeyId, MOD_CONTROL | MOD_ALT | MOD_NOREPEAT, hotkey[^1])) // every choice is Ctrl+Alt+letter
        {
            AppLog.Write($"hotkey {hotkey}");
            return null;
        }
        AppLog.Write($"hotkey {hotkey} not registered: error {Marshal.GetLastPInvokeError()}");
        return $"{hotkey} 단축키를 다른 프로그램이 이미 쓰고 있어 조작 모드에 쓸 수 없습니다. 설정에서 다른 단축키를 골라 주세요.";
    }

    public void Toggle() => Set(!On, "hotkey or menu");

    void Set(bool on, string why)
    {
        if (on == On) return;
        if (on && !overlay.CanControl)
        {
            Notice?.Invoke("캐릭터가 자리를 비웠거나, 숨겨져 있거나, 최대화된 창에 가려져 있어 조작 모드를 켜지 않았습니다.");
            return;
        }
        On = on;
        if (on)
        {
            lastUse = Environment.TickCount64;
            if (!InputHook.Start(OnKey, OnPress))
            {
                On = false;
                Notice?.Invoke("Windows가 키 입력 받기를 허락하지 않아 조작 모드를 켜지 못했습니다.");
                return;
            }
            timer.Start();
        }
        else
        {
            timer.Stop();
            InputHook.Stop();
        }
        overlay.Send(new { type = "control", on });
        AppLog.Write($"control {(on ? "on" : "off")} ({why})");
        Changed?.Invoke(on);
    }

    void OnKey(string key, bool down)
    {
        if (!On) return;
        lastUse = Environment.TickCount64;
        if (key == "esc")
        {
            if (down) Set(false, "Esc");
            return;
        }
        overlay.Send(new { type = "input", key, down });
    }

    void OnPress(Point p)
    {
        if (!On) return;
        // Only the desktop: not app windows, the taskbar, or the character itself (the page handles that).
        if (GetAncestor(WindowFromPoint(new POINT { X = p.X, Y = p.Y }), GA_ROOT) != FindIconsHost()) return;
        lastUse = Environment.TickCount64;
        overlay.GoTo(p);
    }

    void OnTick(object? sender, EventArgs e)
    {
        // Never keep keys for a character no one can see.
        if (!overlay.CanControl) Set(false, "hidden or covered");
        else if (settings.AutoOffSeconds > 0 && Environment.TickCount64 - lastUse > settings.AutoOffSeconds * 1000L) Set(false, "no input");
    }

    public void Dispose()
    {
        timer.Dispose();
        InputHook.Stop();
        UnregisterHotKey(window.Handle, HotkeyId);
        window.DestroyHandle();
    }

    /// <summary>A message-only window that receives the hotkey.</summary>
    sealed class HotkeyWindow : NativeWindow
    {
        readonly Action onHotkey;

        public HotkeyWindow(Action onHotkey)
        {
            this.onHotkey = onHotkey;
            CreateHandle(new CreateParams { Parent = new IntPtr(-3) }); // HWND_MESSAGE
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == WM_HOTKEY) onHotkey();
            base.WndProc(ref m);
        }
    }
}
