using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Microsoft.Win32;
using static Cubling.Native;

namespace Cubling;

/// <summary>
/// A transparent window over a screen's work area that shows the character: the primary screen's, or where windows hide all
/// of that, another's.
/// It sits right above the desktop icons and below every app window, or right above the window the character stands on,
/// and lets clicks through except over the character.
/// </summary>
sealed class OverlayForm : Form
{
    readonly AppSettings settings;
    WebView2 web = null!; // set whenever the page is open
    readonly System.Windows.Forms.Timer timer = new() { Interval = 30 }; // about 30 Hz: the system timer ticks every 15.6 ms
    Rectangle[] hits = []; // boxes around the character's head, body, arms and legs, in screen px
    bool interactive; // clicks go to the page, not the desktop
    bool paused;
    bool ready;
    readonly Workload workload = new();
    bool returning; // the page opens again: the character is to come in
    bool keepZ; // once placed, refuse z-order changes made by others
    bool wheelOpen; // the page shows the action wheel
    static readonly IntPtr OnDesktop = IntPtr.Zero, InFront = -1;
    IntPtr place = OnDesktop; // where the page wants this window: below the app windows, in front of them, or right above this one
    List<AppWindow>? windows; // the app windows the page knows of; null: tell it again
    long windowsSent; // when that was (Stopwatch time)
    readonly WinEventProc onOrderChanged, onMoved; // Windows calls them for as long as the hooks are set, so they must stay alive
    readonly List<IntPtr> hooks = [];
    Rectangle screen; // the work area of the screen it is on
    Rectangle? goingTo; // another screen's, until the page says the character has left this one
    Rectangle? carryTo; // the screen the character is held over, until the page has hidden it
    long goingSince; // when it was told to (Stopwatch time)
    int hiddenLooks; // in a row that found this screen hidden
    const double ENOUGH = 0.15; // it goes only where at least this much of the screen is in sight
    int ticks;
    // For checks only: MC_TEST_WINDOW="x,y,w,h" shows a small always-on-top window instead of the desktop overlay; more, after ";", stand in for more screens.
    readonly Rectangle[]? testScreens = ParseRects(Environment.GetEnvironmentVariable("MC_TEST_WINDOW"));

    /// <summary>The page's answer after a skin change: loaded, default, blocked or load error.</summary>
    public event Action<string>? SkinStatusChanged;

    /// <summary>A game or other hard work needs the PC: the page is closed, and the character gone, until that ends.</summary>
    public bool Away { get; private set; }
    public event Action? AwayChanged;

    public OverlayForm(AppSettings settings)
    {
        this.settings = settings;
        Text = "Cubling";
        FormBorderStyle = FormBorderStyle.None;
        ShowInTaskbar = false;
        StartPosition = FormStartPosition.Manual;
        Bounds = screen = Screens()[0];
        DpiChanged += (_, e) => e.Cancel = true; // it fits the screen it goes to, whatever the scale there
        timer.Tick += OnTick;
        onOrderChanged = (_, _, _, _, _, _, _) => KeepPlace();
        // A dragged window reports every mouse step: tell the page at most about 120 times a second (the ticks tell it the rest).
        onMoved = (_, _, window, part, _, _, _) =>
        {
            if (window == place && part == OBJID_WINDOW && Stopwatch.GetElapsedTime(windowsSent).TotalMilliseconds >= 8) SendWindows();
        };
        SystemEvents.DisplaySettingsChanged += OnScreenChanged;
        SystemEvents.UserPreferenceChanged += OnPreferenceChanged;
    }

    protected override CreateParams CreateParams
    {
        get
        {
            var cp = base.CreateParams;
            // No redirection bitmap: nothing of the form itself is drawn, so only the page's pixels show.
            cp.ExStyle |= WS_EX_NOREDIRECTIONBITMAP | WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE;
            return cp;
        }
    }

    protected override bool ShowWithoutActivation => true;

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        SetLayeredWindowAttributes(Handle, 0, 255, LWA_ALPHA); // a layered window stays invisible until this is set
    }

    protected override async void OnShown(EventArgs e)
    {
        base.OnShown(e);
        GoToDesktop();
        keepZ = true;
        try
        {
            await StartWebView();
        }
        catch (Exception ex) when (ex is WebView2RuntimeNotFoundException or COMException or InvalidOperationException)
        {
            AppLog.Write($"WebView2 failed: {ex.Message}");
            MessageBox.Show("캐릭터 화면을 열지 못했습니다. Microsoft Edge WebView2 런타임이 설치되어 있는지 확인해 주세요.\n\n" + ex.Message, Text, MessageBoxButtons.OK, MessageBoxIcon.Error);
            Close();
            return;
        }
        timer.Start();
    }

    async Task StartWebView()
    {
        web = new() { Dock = DockStyle.Fill, DefaultBackgroundColor = Color.Transparent };
        Controls.Add(web);
        var options = new CoreWebView2EnvironmentOptions();
        // For checks only: MC_DEBUG_PORT opens DevTools on 127.0.0.1.
        if (int.TryParse(Environment.GetEnvironmentVariable("MC_DEBUG_PORT"), out var port))
            options.AdditionalBrowserArguments = $"--remote-debugging-port={port}";
        var dataDir = Path.Combine(Folders.Local, "Cubling", "WebView2");
        var env = await CoreWebView2Environment.CreateAsync(null, dataDir, options);
        await web.EnsureCoreWebView2Async(env);
        var core = web.CoreWebView2;
        core.Settings.AreDefaultContextMenusEnabled = false;
        core.Settings.AreBrowserAcceleratorKeysEnabled = false;
        core.Settings.IsZoomControlEnabled = false;
        core.Settings.IsPinchZoomEnabled = false;
        core.Settings.IsStatusBarEnabled = false;
        core.SetVirtualHostNameToFolderMapping("app.example", Path.Combine(AppContext.BaseDirectory, "web"), CoreWebView2HostResourceAccessKind.Deny);
        core.WebMessageReceived += OnMessage;
        core.Navigate("https://app.example/index.html" + (returning ? "#away" : ""));
    }

    void Post(object message)
    {
        if (ready) web.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(message));
    }

    public void Send(object message) => Post(message);

    /// <summary>The character is on screen and can be steered.</summary>
    public bool CanControl => ready && Visible && !paused;

    /// <summary>Walk to a screen point (the feet go there).</summary>
    public void GoTo(Point screen)
    {
        var scale = DeviceDpi / 96f;
        Post(new { type = "goto", x = (screen.X - Left) / scale, y = (screen.Y - Top) / scale });
    }

    public void ApplySettings()
    {
        Post(settings.ToMessage());
        var own = SkinDataUrl();
        Post(new { type = "skin", dataUrl = own ?? McTextures.Steve, own = own is not null });
        if (Away) SkinStatusChanged?.Invoke(own is null ? "default" : "loaded"); // the page is not there to answer; it wears it when it is back
    }

    void SendGameArt() => Post(new { type = "mcTextures", textures = McTextures.Cached });

    Task<bool>? gettingArt;

    /// <summary>Get the game's pictures this PC lacks from Mojang while the character goes on; false when that failed. One download at a time.</summary>
    public Task<bool> GetGameArt() => gettingArt is { IsCompleted: false } ? gettingArt : gettingArt = Get();

    async Task<bool> Get()
    {
        if (McTextures.Complete) return true;
        if (!await McTextures.GetMissingAsync(CancellationToken.None)) return false;
        if (IsDisposed) return true;
        SendGameArt();
        ApplySettings(); // Steve, unless the user has a skin
        return true;
    }

    static string? SkinDataUrl()
    {
        if (!File.Exists(AppSettings.SkinFile)) return null;
        try { return "data:image/png;base64," + Convert.ToBase64String(File.ReadAllBytes(AppSettings.SkinFile)); }
        catch (IOException e) { AppLog.Write($"skin not read: {e.Message}"); return null; }
    }

    void OnMessage(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        using var doc = JsonDocument.Parse(e.WebMessageAsJson);
        var m = doc.RootElement;
        switch (m.GetProperty("type").GetString())
        {
            case "ready":
                ready = true;
                wheelOpen = false;
                windows = null;
                goingTo = null;
                carryTo = null;
                MoveTo(OnDesktop);
                ApplySettings();
                SendScreens();
                SendGameArt();
                Rest();
                if (returning) ComeIn();
                AppLog.Write("page ready");
                break;
            case "hit":
                var scale = DeviceDpi / 96f;
                hits = m.GetProperty("rects").EnumerateArray().Select(r => new Rectangle(
                    Left + (int)(r[0].GetInt32() * scale),
                    Top + (int)(r[1].GetInt32() * scale),
                    (int)Math.Ceiling(r[2].GetInt32() * scale),
                    (int)Math.Ceiling(r[3].GetInt32() * scale))).ToArray();
                break;
            case "place":
                var on = m.GetProperty("on");
                MoveTo(on.ValueKind == JsonValueKind.Number ? (IntPtr)on.GetInt64() : on.GetString() == "front" ? InFront : OnDesktop);
                break;
            case "gone":
                if (goingTo is { } to) Arrive(to);
                break;
            case "reach":
                Reach(m.GetProperty("x").GetSingle(), m.GetProperty("y").GetSingle());
                break;
            case "carryReady":
                if (carryTo is { } over) Carry(over);
                break;
            case "wheel":
                wheelOpen = m.GetProperty("open").GetBoolean();
                PressedSinceLastLook(); // forget presses from before it opened
                break;
            case "state":
                AppLog.Write($"state {m.GetProperty("state").GetString()}");
                break;
            case "findIcons":
                // UI Automation calls into Explorer; keep them off the UI thread.
                // Unknown icons (null) make the page skip fishing rather than risk covering them.
                Task.Run(DesktopIcons.Read).ContinueWith(t =>
                {
                    if (t.Exception is { } e) AppLog.Write($"icons not read: {e.InnerException?.Message}");
                    var icons = t.IsCompletedSuccessfully ? t.Result : null;
                    var s = DeviceDpi / 96f;
                    AppLog.Write($"icons {icons?.Length.ToString() ?? "unknown"}");
                    Post(new { type = "icons", rects = icons?.Select(r => new[] { (r.X - Left) / s, (r.Y - Top) / s, r.Width / s, r.Height / s }) });
                }, TaskScheduler.FromCurrentSynchronizationContext());
                break;
            case "skin":
                var status = m.GetProperty("status").GetString() ?? "";
                AppLog.Write($"skin {status}");
                SkinStatusChanged?.Invoke(status);
                break;
            case "log":
                AppLog.Write($"page: {m.GetProperty("text").GetString()}");
                break;
        }
    }

    void OnTick(object? sender, EventArgs e)
    {
        ticks++;
        if (ticks % (Workload.EVERY * 32) == 0) MakeWay();
        if (Away) return;
        UpdateClickThrough();
        if (wheelOpen) CloseWheelOnPressElsewhere();
        if (place != OnDesktop || ticks % 4 == 0) SendWindows();
        if (ticks % 8 == 0)
        {
            KeepPlace();
            UpdateScreen();
        }
        if (ticks % 30 == 0) Post(new { type = "idle", ms = IdleMilliseconds() });
    }

    /// <summary>For a game or other hard work, close the page: its memory and the graphics card are free then. Afterwards the character comes in again.</summary>
    void MakeWay()
    {
        var busy = workload.Look();
        if (busy == Away || !Away && !ready) return; // the page is still opening
        if (busy)
        {
            if (interactive && PrimaryButtonDown()) return; // not out of the user's hand
            ClosePage();
            AppLog.Write("away for a game or hard work");
            AwayChanged?.Invoke();
        }
        else if (Visible) ComeBack();
    }

    void ClosePage()
    {
        Away = true;
        ready = wheelOpen = false;
        goingTo = carryTo = null;
        hits = [];
        UpdateClickThrough();
        MoveTo(OnDesktop);
        Controls.Remove(web);
        web.Dispose();
    }

    async void ComeBack()
    {
        returning = true;
        Away = false;
        UpdateScreen(); // to one in sight
        try
        {
            await StartWebView();
        }
        catch (Exception ex) when (ex is WebView2RuntimeNotFoundException or COMException or InvalidOperationException)
        {
            if (IsDisposed) return; // closed meanwhile
            AppLog.Write($"WebView2 failed: {ex.Message}");
            ClosePage(); // and again at the next look
            return;
        }
        AwayChanged?.Invoke();
    }

    /// <summary>The page is open again, without the character: it comes in from the left or the right.</summary>
    void ComeIn()
    {
        returning = false;
        SendWindows();
        SendEnter(Random.Shared.Next(2) * 2 - 1, 0);
        AppLog.Write("back");
    }

    void SendEnter(int dx, int dy)
    {
        var s = DeviceDpi / 96f;
        Post(new { type = "enter", dx, dy, w = Width / s, h = Height / s });
    }

    /// <summary>Hide the character (and stop drawing) or show it again.</summary>
    public void SetHidden(bool hidden)
    {
        Visible = !hidden;
        hits = [];
        Rest();
        AppLog.Write(hidden ? "hidden" : "shown");
    }

    /// <summary>
    /// Let clicks reach the page only while the cursor is over the character, and while a press that began there
    /// is held, so dragging the character never falls through to the desktop.
    /// </summary>
    void UpdateClickThrough()
    {
        GetCursorPos(out var p);
        var over = !paused && (interactive && PrimaryButtonDown() || hits.Any(r => r.Contains(p.X, p.Y)));
        if (over == interactive) return;
        interactive = over;
        nint ex = GetWindowLongPtr(Handle, GWL_EXSTYLE);
        SetWindowLongPtr(Handle, GWL_EXSTYLE, over ? ex & ~WS_EX_TRANSPARENT : ex | WS_EX_TRANSPARENT);
    }

    /// <summary>
    /// A press anywhere but on the wheel or the character closes the wheel. That press goes to the desktop or another app,
    /// so the page cannot see it.
    /// </summary>
    void CloseWheelOnPressElsewhere()
    {
        var pressed = PressedSinceLastLook();
        GetCursorPos(out var p);
        if (pressed && !hits.Any(r => r.Contains(p.X, p.Y))) Post(new { type = "closeWheel" });
    }

    /// <summary>A mouse button is down, or was pressed since the last call (a tap shorter than a tick).</summary>
    static bool PressedSinceLastLook() => GetAsyncKeyState(VK_LBUTTON) != 0 | GetAsyncKeyState(VK_RBUTTON) != 0;

    /// <summary>Tell the page where the app windows are, when that changed.</summary>
    void SendWindows()
    {
        if (!ready || paused || !Visible) return;
        List<AppWindow> Read() => settings.PlayOnWindows ? AppWindows.Read() : [];
        var now = Read();
        if (windows is not null && now.SequenceEqual(windows)) return;
        if (!now.Select(w => w.Handle).SequenceEqual(Read().Select(w => w.Handle))) return; // read while windows came or went, some may be missing
        windows = now;
        windowsSent = Stopwatch.GetTimestamp();
        var s = DeviceDpi / 96f;
        Post(new { type = "windows", list = now.Select(w => new { id = (long)w.Handle, x = (w.Bounds.X - Left) / s, y = (w.Bounds.Y - Top) / s, w = w.Bounds.Width / s, h = w.Bounds.Height / s, stand = w.Standable }) });
    }

    /// <summary>Go where the page wants this window: OnDesktop, InFront, or right above an app window.</summary>
    void MoveTo(IntPtr where)
    {
        if (where == place) return;
        place = where;
        // While on a window, follow it at once when it moves, or it or another comes to the front; at the next tick, the character would lag or blink.
        foreach (var hook in hooks) UnhookWinEvent(hook);
        hooks.Clear();
        if (place != OnDesktop && place != InFront)
        {
            foreach (var e in new[] { EVENT_SYSTEM_FOREGROUND, EVENT_OBJECT_REORDER })
                hooks.Add(SetWinEventHook(e, e, IntPtr.Zero, onOrderChanged, 0, 0, WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS));
            var thread = GetWindowThreadProcessId(place, out var process);
            // A window already gone has no thread: 0 would hear every app's moves (the cursor's too). The page hears it is gone.
            if (thread != 0) hooks.Add(SetWinEventHook(EVENT_OBJECT_LOCATIONCHANGE, EVENT_OBJECT_LOCATIONCHANGE, IntPtr.Zero, onMoved, process, thread, WINEVENT_OUTOFCONTEXT));
        }
        if (place == OnDesktop) GoToDesktop();
        else KeepPlace();
    }

    /// <summary>Below every app window, right above the desktop icons.</summary>
    void GoToDesktop()
    {
        SetWindowPos(Handle, testScreens is null ? HWND_BOTTOM : HWND_TOPMOST, 0, 0, 0, 0, ZPOS_FLAGS);
        KeepAboveIcons();
    }

    void KeepPlace()
    {
        if (paused || place == OnDesktop) KeepAboveIcons();
        else if (place == InFront) SetWindowPos(Handle, AppWindows.LastAlwaysOnTop(), 0, 0, 0, 0, ZPOS_FLAGS);
        else KeepRightAbove(place);
    }

    /// <summary>Stay right above this window: in front of it and what is behind it, and behind everything in front of it.</summary>
    void KeepRightAbove(IntPtr window)
    {
        if (!IsWindowVisible(window)) return; // gone; the page is about to hear
        var above = GetWindow(window, GW_HWNDPREV);
        var seen = above;
        while (seen != IntPtr.Zero && seen != Handle && !IsWindowVisible(seen)) seen = GetWindow(seen, GW_HWNDPREV); // windows keep hidden helpers right above them
        if (seen == Handle) return;
        SetWindowPos(Handle, above, 0, 0, 0, 0, ZPOS_FLAGS);
    }

    /// <summary>
    /// Stay right above the window that holds the desktop icons. "Show desktop" (Win+D) lifts that window
    /// above everything; when it ends up above us, move up to sit right above it again.
    /// </summary>
    void KeepAboveIcons()
    {
        if (testScreens is not null) return;
        var icons = FindIconsHost();
        for (var w = GetWindow(Handle, GW_HWNDPREV); w != IntPtr.Zero; w = GetWindow(w, GW_HWNDPREV))
        {
            if (w != icons) continue;
            var above = GetWindow(icons, GW_HWNDPREV); // insert after it, i.e. between it and the icons
            if (above == Handle) return;
            SetWindowPos(Handle, above, 0, 0, 0, 0, ZPOS_FLAGS);
            AppLog.Write($"moved above the icons ({ClassOf(icons)})");
            return;
        }
    }

    /// <summary>Where windows hide all of this screen, go to another that they do not; stop drawing when there is none, or the PC is locked.</summary>
    void UpdateScreen()
    {
        if (goingTo is { } to)
        {
            if (Stopwatch.GetElapsedTime(goingSince).TotalSeconds > 4) Arrive(to); // the page never said it left
            return;
        }
        // 1: locked or screen saver, 2: full-screen app, 3: Direct3D full screen, 4: presentation mode.
        var state = 0;
        if (testScreens is null && SHQueryUserNotificationState(out state) != 0) state = 0;
        var locked = state is 1 or 4;
        var fullScreen = state is 2 or 3;
        var inUse = GetForegroundWindow();
        // Windows always on top are the system's own for a moment (switching windows, taking a picture), or a full-screen game.
        List<AppWindow> Hiding(IntPtr until) => AppWindows.Read(until).FindAll(w => w.Standable || IsZoomed(w.Handle) || fullScreen && w.Handle == inUse);
        var apps = Hiding(FindIconsHost()); // "show desktop" lifts the icons above the windows
        var held = interactive && PrimaryButtonDown();
        var scale = DeviceDpi / 96f; // this screen's, taken for the others too
        var hidden = !held && AppWindows.InSight(screen, place == OnDesktop || place == InFront ? apps : Hiding(place), scale) == 0;
        hiddenLooks = hidden ? hiddenLooks + 1 : 0;
        var free = hidden ? Screens().Where(s => s != screen && AppWindows.InSight(s, apps, scale) >= ENOUGH).OrderBy(s => Distance(s, screen)).Cast<Rectangle?>().FirstOrDefault() : null;
        SetPaused(locked || hidden && free is null);
        if (returning && free is not null)
        {
            screen = free.Value;
            FitScreen();
            return;
        }
        if (locked || free is null || hiddenLooks < 2 || !ready || !Visible) return;
        goingTo = free;
        goingSince = Stopwatch.GetTimestamp();
        var (dx, dy) = Way(screen, free.Value);
        Post(new { type = "leave", dx, dy, shown = !fullScreen });
    }

    void SetPaused(bool value)
    {
        if (value == paused) return;
        paused = value;
        if (paused && place != OnDesktop) GoToDesktop(); // not left standing in front of what covers the screen
        else KeepPlace();
        Rest();
        AppLog.Write(paused ? "paused" : "resumed");
    }

    /// <summary>While nobody sees the character, the page stops drawing and Windows may move its memory out of RAM.</summary>
    void Rest()
    {
        if (!ready) return; // called again when the page is
        var rest = paused || !Visible;
        Post(new { type = "pause", value = rest });
        web.CoreWebView2.MemoryUsageTargetLevel = rest ? CoreWebView2MemoryUsageTargetLevel.Low : CoreWebView2MemoryUsageTargetLevel.Normal;
    }

    /// <summary>The character has left this screen: move to that one, and let it come in there.</summary>
    void Arrive(Rectangle to)
    {
        var (dx, dy) = Way(screen, to);
        goingTo = null;
        hiddenLooks = 0; // two looks in a row here too before leaving again
        hits = [];
        screen = to;
        FitScreen();
        SendWindows();
        SendEnter(dx, dy);
        AppLog.Write($"to the screen at {screen.X},{screen.Y}");
    }

    /// <summary>The character is held or thrown past this screen's edge, the hand or body at (x, y) CSS px: over another screen, take the page there.</summary>
    void Reach(float x, float y)
    {
        if (carryTo is not null || goingTo is not null || paused) return;
        var s = DeviceDpi / 96f;
        var hand = new Point(Left + (int)(x * s), Top + (int)(y * s));
        carryTo = Screens().Where(r => r != screen && r.Contains(hand)).Cast<Rectangle?>().FirstOrDefault();
        if (carryTo is not null) Post(new { type = "carry" }); // it hides first, then says carryReady
    }

    /// <summary>Move the page to the screen the character is held over; it shows itself again there.</summary>
    void Carry(Rectangle to)
    {
        var s = DeviceDpi / 96f;
        float dx = (to.X - Left) / s, dy = (to.Y - Top) / s;
        carryTo = null;
        hiddenLooks = 0;
        hits = [];
        screen = to;
        FitScreen();
        Post(new { type = "carried", dx, dy });
        SendWindows();
        AppLog.Write($"carried to the screen at {screen.X},{screen.Y}");
    }

    /// <summary>The work areas of the screens, the primary one first.</summary>
    Rectangle[] Screens() => testScreens ?? [.. Screen.AllScreens.OrderByDescending(s => s.Primary).Select(s => s.WorkingArea)];

    static Point Middle(Rectangle r) => new(r.X + r.Width / 2, r.Y + r.Height / 2);

    static double Distance(Rectangle a, Rectangle b) => Math.Sqrt(Math.Pow(Middle(a).X - Middle(b).X, 2) + Math.Pow(Middle(a).Y - Middle(b).Y, 2));

    /// <summary>Which way one screen is from another: right (1, 0), left (-1, 0), down (0, 1) or up (0, -1).</summary>
    static (int Dx, int Dy) Way(Rectangle from, Rectangle to)
    {
        int x = Middle(to).X - Middle(from).X, y = Middle(to).Y - Middle(from).Y;
        return Math.Abs(x) >= Math.Abs(y) ? (Math.Sign(x), 0) : (0, Math.Sign(y));
    }

    void OnScreenChanged(object? sender, EventArgs e) => FitScreen();

    void OnPreferenceChanged(object? sender, UserPreferenceChangedEventArgs e)
    {
        if (e.Category == UserPreferenceCategory.Desktop) FitScreen(); // the taskbar moved or resized
    }

    /// <summary>Cover the screen it is on as it is now; the primary one when that is gone.</summary>
    void FitScreen()
    {
        var all = Screens();
        Bounds = screen = all.FirstOrDefault(s => s.Contains(Middle(screen)), all[0]);
        windows = null; // the page counts from this window's corner
        SendScreens();
    }

    /// <summary>The other screens' work areas, from this window's corner in CSS px: a throw flies on into one past an edge.</summary>
    void SendScreens()
    {
        var s = DeviceDpi / 96f;
        Post(new { type = "screens", list = Screens().Where(r => r != screen).Select(r => new { x = (r.X - Left) / s, y = (r.Y - Top) / s, w = r.Width / s, h = r.Height / s }) });
    }

    protected override void WndProc(ref Message m)
    {
        switch (m.Msg)
        {
            case WM_WINDOWPOSCHANGING when keepZ:
                var pos = Marshal.PtrToStructure<WINDOWPOS>(m.LParam);
                pos.flags |= SWP_NOZORDER;
                Marshal.StructureToPtr(pos, m.LParam, false);
                break;
            case WM_MOUSEACTIVATE:
                m.Result = MA_NOACTIVATE; // clicking the character must not take focus from the app in use
                return;
        }
        base.WndProc(ref m);
    }

    protected override void OnFormClosed(FormClosedEventArgs e)
    {
        timer.Stop();
        foreach (var hook in hooks) UnhookWinEvent(hook);
        SystemEvents.DisplaySettingsChanged -= OnScreenChanged;
        SystemEvents.UserPreferenceChanged -= OnPreferenceChanged;
        base.OnFormClosed(e);
    }

    static Rectangle[]? ParseRects(string? text)
    {
        var rects = new List<Rectangle>();
        foreach (var rect in text?.Split(';') ?? [])
        {
            var parts = rect.Split(',');
            if (parts.Length != 4 || !parts.All(p => int.TryParse(p, out _))) return null;
            rects.Add(new(int.Parse(parts[0]), int.Parse(parts[1]), int.Parse(parts[2]), int.Parse(parts[3])));
        }
        return rects.Count > 0 ? [.. rects] : null;
    }

    static string ClassOf(IntPtr hwnd)
    {
        var sb = new StringBuilder(64);
        return GetClassName(hwnd, sb, sb.Capacity) > 0 ? sb.ToString() : "?";
    }

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);
}
