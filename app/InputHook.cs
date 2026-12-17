using System.Runtime.InteropServices;
using static Cubling.Native;

namespace Cubling;

/// <summary>
/// Low-level keyboard and mouse hooks, set only while control mode is on. They run on their own thread because
/// Windows silently removes a low-level hook whose callback takes longer than about a second, and the UI thread can be busy.
/// The keyboard hook keeps the movement keys from other apps; the mouse hook only watches presses and never blocks them.
/// Only the keys below are looked at, and nothing is recorded.
/// </summary>
static unsafe class InputHook
{
    static SynchronizationContext? ui;
    static Action<string, bool>? onKey; // up, down, left, right, jump, esc, run, and whether it is down
    static Action<Point>? onPress; // screen point of a primary-button press
    static Thread? thread;
    static uint threadId;
    static volatile bool hooked;
    static readonly HashSet<uint> kept = []; // keys whose press we kept from other apps, so their release is kept too
    static bool run;

    /// <summary>Set the hooks; call on the UI thread. False when Windows refused them.</summary>
    public static bool Start(Action<string, bool> key, Action<Point> press)
    {
        if (thread is not null) return true;
        ui = SynchronizationContext.Current;
        onKey = key;
        onPress = press;
        kept.Clear();
        run = GetAsyncKeyState(VK_SHIFT) < 0;
        if (run) key("run", true);
        var started = new ManualResetEventSlim();
        thread = new Thread(() => Loop(started)) { IsBackground = true, Name = "input hook" };
        thread.Start();
        started.Wait(1000);
        if (hooked) return true;
        Stop();
        return false;
    }

    public static void Stop()
    {
        if (thread is null) return;
        PostThreadMessage(threadId, WM_QUIT, 0, 0);
        thread.Join(1000);
        thread = null;
        onKey = null;
        onPress = null;
    }

    static void Loop(ManualResetEventSlim started)
    {
        threadId = GetCurrentThreadId();
        PeekMessage(out _, IntPtr.Zero, 0, 0, PM_NOREMOVE); // make this thread's message queue before Stop posts to it
        var module = GetModuleHandle(null);
        var keyboard = SetWindowsHookEx(WH_KEYBOARD_LL, &KeyProc, module, 0);
        var error = Marshal.GetLastPInvokeError();
        var mouse = SetWindowsHookEx(WH_MOUSE_LL, &MouseProc, module, 0);
        hooked = keyboard != IntPtr.Zero && mouse != IntPtr.Zero;
        if (!hooked) AppLog.Write($"input hooks not set: error {(keyboard == IntPtr.Zero ? error : Marshal.GetLastPInvokeError())}");
        started.Set();
        while (hooked && GetMessage(out _, IntPtr.Zero, 0, 0) > 0) { } // the hooks are called from this loop
        if (keyboard != IntPtr.Zero) UnhookWindowsHookEx(keyboard);
        if (mouse != IntPtr.Zero) UnhookWindowsHookEx(mouse);
        hooked = false;
    }

    [UnmanagedCallersOnly]
    static nint KeyProc(int code, nint wParam, nint lParam)
    {
        if (code >= 0 && Keep((KBDLLHOOKSTRUCT*)lParam)) return 1; // no other app gets this key
        return CallNextHookEx(IntPtr.Zero, code, wParam, lParam);
    }

    static bool Keep(KBDLLHOOKSTRUCT* k)
    {
        var vk = k->vkCode;
        var up = (k->flags & LLKHF_UP) != 0;
        if (vk is VK_LSHIFT or VK_RSHIFT or VK_SHIFT)
        {
            // Shift still reaches the app in use; it only makes the character run.
            var now = !up || GetAsyncKeyState(vk == VK_RSHIFT ? VK_LSHIFT : VK_RSHIFT) < 0;
            if (now != run) Post("run", run = now);
            return false;
        }
        var name = vk switch
        {
            VK_UP or 'W' => "up",
            VK_DOWN or 'S' => "down",
            VK_LEFT or 'A' => "left",
            VK_RIGHT or 'D' => "right",
            VK_SPACE => "jump",
            VK_ESCAPE => "esc",
            _ => null,
        };
        if (name is null) return false;
        if (up)
        {
            if (!kept.Remove(vk)) return false;
            Post(name, false);
            return true;
        }
        if (kept.Contains(vk)) return true; // auto-repeat
        // Shortcuts with Ctrl, Alt or Win (Ctrl+S, Alt+Tab, Win+D) still go to Windows and the app in use.
        if (GetAsyncKeyState(VK_CONTROL) < 0 || (k->flags & LLKHF_ALTDOWN) != 0 || GetAsyncKeyState(VK_LWIN) < 0 || GetAsyncKeyState(VK_RWIN) < 0) return false;
        kept.Add(vk);
        Post(name, true);
        return true;
    }

    [UnmanagedCallersOnly]
    static nint MouseProc(int code, nint wParam, nint lParam)
    {
        // Assumed to already follow a left-handed button swap; not checked with swapped buttons.
        if (code >= 0 && wParam == WM_LBUTTONDOWN)
        {
            var pt = ((MSLLHOOKSTRUCT*)lParam)->pt;
            var to = onPress;
            ui?.Post(_ => to?.Invoke(new Point(pt.X, pt.Y)), null);
        }
        return CallNextHookEx(IntPtr.Zero, code, wParam, lParam);
    }

    static void Post(string key, bool down)
    {
        var to = onKey;
        ui?.Post(_ => to?.Invoke(key, down), null);
    }
}
