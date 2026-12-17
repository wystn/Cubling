using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;

namespace Cubling;

/// <summary>Notification-area icon: open settings, the character's actions, control mode, hide or show the character, quit.</summary>
sealed class Tray : IDisposable
{
    const string Name = "Cubling";
    /// <summary>The action wheel's actions (web/src/wheel.ts), here for the keyboard.</summary>
    static readonly (string Action, string Label)[] Actions =
    [
        ("jump", "점프(&1)"), ("wave", "손 흔들기(&2)"), ("swing", "팔 휘두르기(&3)"), ("nod", "끄덕이기(&4)"),
        ("crouch", "웅크리기(&5)"), ("sleep", "잠자기(&6)"), ("eat", "먹기(&7)"), ("fish", "낚시(&8)"),
    ];
    readonly NotifyIcon icon;
    IntPtr hIcon;
    readonly AppSettings settings;
    readonly OverlayForm overlay;
    readonly ControlMode control;
    readonly ToolStripMenuItem controlItem = new("조작 모드(&M)");
    readonly ToolStripMenuItem actions = new("동작(&A)");
    readonly ToolStripMenuItem hide = new("캐릭터 숨기기(&H)");
    SettingsForm? settingsForm;

    public Tray(AppSettings settings, OverlayForm overlay, ControlMode control)
    {
        this.settings = settings;
        this.overlay = overlay;
        this.control = control;
        icon = new NotifyIcon { Text = Name };
        UpdateIcon();
        icon.Visible = true;
        overlay.SkinStatusChanged += _ => UpdateIcon(); // the skin changed: show its face
        control.Changed += on =>
        {
            controlItem.Checked = on;
            UpdateText();
        };
        overlay.AwayChanged += () =>
        {
            actions.Enabled = !hide.Checked && !overlay.Away;
            UpdateText();
        };
        control.HotkeyChanged += () => controlItem.ShortcutKeyDisplayString = control.Hotkey;
        control.Notice += ShowNotice;
        controlItem.Click += (_, _) => control.Toggle();
        var menu = new ContextMenuStrip();
        menu.Items.Add("설정(&S)...", null, (_, _) => OpenSettings());
        foreach (var (action, label) in Actions)
            actions.DropDownItems.Add(label, null, (_, _) => overlay.Send(new { type = "act", action })).Name = action;
        actions.DropDownOpening += (_, _) =>
        {
            // With reduced motion (here or in Windows) the page neither jumps nor fishes.
            var calm = settings.ReduceMotion || Native.SystemParametersInfo(Native.SPI_GETCLIENTAREAANIMATION, 0, out var animated, 0) && !animated;
            foreach (ToolStripItem item in actions.DropDownItems) item.Enabled = !calm || item.Name is not ("jump" or "fish");
        };
        menu.Items.Add(actions);
        if (ControlMode.Available) menu.Items.Add(controlItem);
        hide.Click += (_, _) =>
        {
            hide.Checked = !hide.Checked;
            actions.Enabled = !hide.Checked && !overlay.Away;
            overlay.SetHidden(hide.Checked);
        };
        menu.Items.Add(hide);
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("끝내기(&X)", null, (_, _) => overlay.Close());
        icon.ContextMenuStrip = menu;
        icon.MouseClick += (_, e) => { if (e.Button == MouseButtons.Left) OpenSettings(); };
    }

    /// <summary>The mode, or why the character is not there, in words.</summary>
    void UpdateText() => icon.Text = control.On ? $"{Name} · 조작 모드 (Esc로 끄기)" : overlay.Away ? $"{Name} · 게임이나 무거운 작업이 끝나면 돌아옴" : Name;

    public void OpenSettings()
    {
        if (settingsForm is { IsDisposed: false })
        {
            settingsForm.Activate();
            return;
        }
        settingsForm = new SettingsForm(settings, overlay, control);
        settingsForm.Show();
        settingsForm.Activate();
    }

    public void ShowNotice(string text)
    {
        AppLog.Write($"notice: {text}");
        icon.ShowBalloonTip(5000, Name, text, ToolTipIcon.Info);
    }

    /// <summary>Show the current skin's face (with its hat layer), or the default head.</summary>
    void UpdateIcon()
    {
        var size = SystemInformation.SmallIconSize.Width;
        using var bitmap = SkinFace(size) ?? DrawHead(size);
        var old = hIcon;
        hIcon = bitmap.GetHicon();
        icon.Icon = Icon.FromHandle(hIcon);
        if (old != IntPtr.Zero) DestroyIcon(old);
    }

    /// <summary>The face (8×8 at 8,8) and the hat over it (8×8 at 40,8) of the skin worn, scaled up without blur; null for the built-in one.</summary>
    static Bitmap? SkinFace(int size)
    {
        try
        {
            var png = File.Exists(AppSettings.SkinFile) ? File.ReadAllBytes(AppSettings.SkinFile) // no file lock
                : McTextures.Steve is { } steve ? Convert.FromBase64String(steve[(steve.IndexOf(',') + 1)..]) : null;
            if (png is null) return null;
            using var skin = new Bitmap(new MemoryStream(png));
            var face = new Bitmap(size, size);
            using var g = Graphics.FromImage(face);
            g.InterpolationMode = InterpolationMode.NearestNeighbor;
            g.PixelOffsetMode = PixelOffsetMode.Half;
            var to = new Rectangle(0, 0, size, size);
            g.DrawImage(skin, to, new Rectangle(8, 8, 8, 8), GraphicsUnit.Pixel);
            g.DrawImage(skin, to, new Rectangle(40, 8, 8, 8), GraphicsUnit.Pixel);
            return face;
        }
        catch (Exception e) when (e is IOException or ArgumentException)
        {
            AppLog.Write($"tray face not drawn: {e.Message}");
            return null;
        }
    }

    /// <summary>A pixel head in the default skin's colors.</summary>
    static Bitmap DrawHead(int size)
    {
        string[] rows =
        [
            "RRRRRRRR",
            "RRRRRRRR",
            "WWWWWWWW",
            "HSSSSSSH",
            "SEBSSBES",
            "SpSSSSpS",
            "SSSMMSSS",
            "SSSSSSSS",
        ];
        var colors = new Dictionary<char, Color>
        {
            ['R'] = Color.FromArgb(0xC7, 0x3B, 0x3B), ['W'] = Color.FromArgb(0xF6, 0xF9, 0xFC), ['H'] = Color.FromArgb(0x5B, 0x3B, 0x22),
            ['S'] = Color.FromArgb(0xF1, 0xC9, 0xA5), ['E'] = Color.White, ['B'] = Color.FromArgb(0x2B, 0x2F, 0x4A),
            ['p'] = Color.FromArgb(0xF2, 0xA3, 0xA3), ['M'] = Color.FromArgb(0xB5, 0x65, 0x4F),
        };
        var bitmap = new Bitmap(size, size);
        for (var y = 0; y < size; y++)
            for (var x = 0; x < size; x++)
                bitmap.SetPixel(x, y, colors[rows[y * 8 / size][x * 8 / size]]);
        return bitmap;
    }

    public void Dispose()
    {
        icon.Visible = false;
        icon.Dispose();
        DestroyIcon(hIcon);
        settingsForm?.Dispose();
    }

    [DllImport("user32.dll")]
    static extern bool DestroyIcon(IntPtr hIcon);
}
