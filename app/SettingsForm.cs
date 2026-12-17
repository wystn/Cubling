using System.Security;
using System.Windows.Forms.Automation;

namespace Cubling;

/// <summary>Settings window. Every change applies at once and is saved, so there is nothing to confirm or lose.</summary>
sealed class SettingsForm : Form
{
    readonly AppSettings settings;
    readonly OverlayForm overlay;
    readonly TextBox nickname = new() { Width = 200, MaxLength = 40, AccessibleName = "마인크래프트 닉네임 (Java 에디션)" };
    readonly Label skinStatus = new() { AutoSize = true, MaximumSize = new Size(440, 0) };
    readonly ComboBox model = new() { DropDownStyle = ComboBoxStyle.DropDownList, Width = 200, AccessibleName = "팔 모양" };
    readonly FlowLayoutPanel gameArt = new() { AutoSize = true, WrapContents = false, Margin = Padding.Empty }; // only with pictures missing
    readonly Label gameArtStatus = new() { AutoSize = true, Anchor = AnchorStyles.Left };
    readonly Button getGameArt = new() { Text = "다시 받기(&G)", AutoSize = true };
    readonly CheckBox nameTag = new() { Text = "이름표 보이기", AutoSize = true };
    readonly TextBox nameTagText = new() { Width = 200, MaxLength = 32, AccessibleName = "이름표 글자" };
    readonly TrackBar speed = new() { Minimum = 2, Maximum = 8, TickFrequency = 1, LargeChange = 1, Width = 200, AccessibleName = "걷는 속도" };
    readonly Label speedText = new() { AutoSize = true };
    readonly ComboBox wander = new() { DropDownStyle = ComboBoxStyle.DropDownList, Width = 200, AccessibleName = "돌아다니는 빈도" };
    readonly CheckBox reduceMotion = new() { Text = "움직임 줄이기 (돌아다니지 않고 점프·돌기·던지기 없음)", AutoSize = true };
    readonly CheckBox playOnWindows = new() { Text = "앱 창 위에서 놀기 (움직임 줄이기를 켜면 안 함)", AutoSize = true };
    readonly CheckBox climbWindows = new() { Text = "혼자서 창에 올라가기 (사다리·점프)", AutoSize = true, Margin = new Padding(23, 3, 3, 3) }; // under playOnWindows
    readonly CheckBox startWithWindows = new() { Text = "Windows를 켤 때 같이 실행", AutoSize = true };
    readonly Label startupStatus = new() { AutoSize = true, MaximumSize = new Size(440, 0) };
    readonly ComboBox hotkey = new() { DropDownStyle = ComboBoxStyle.DropDownList, Width = 200, AccessibleName = "조작 모드 단축키" };
    readonly Label hotkeyStatus = new() { AutoSize = true, MaximumSize = new Size(440, 0) };
    readonly ComboBox autoOff = new() { DropDownStyle = ComboBoxStyle.DropDownList, Width = 200, AccessibleName = "조작 모드 끄기" };
    readonly ControlMode control;

    /// <summary>The fan-work notice that Minecraft's usage guidelines ask for, in Korean and in their own wording.</summary>
    static readonly string About = $"Cubling {typeof(SettingsForm).Assembly.GetName().Version!.ToString(3)}\n" +
        "마인크래프트 공식 제품이 아닙니다. Mojang이나 Microsoft가 승인하지 않았고, 두 회사와 관련이 없습니다.\n" +
        "NOT AN OFFICIAL MINECRAFT PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH MOJANG OR MICROSOFT.";

    static readonly (string Value, string Label)[] Models = [("auto", "자동 (스킨에 맞춤)"), ("default", "보통 (4픽셀 팔)"), ("slim", "얇게 (3픽셀 팔)")];
    static readonly (string Value, string Label)[] Wanders = [("often", "자주"), ("normal", "보통"), ("rare", "가끔"), ("off", "돌아다니지 않음")];
    static readonly (int Value, string Label)[] AutoOffs = [(30, "30초 동안 안 쓰면"), (60, "1분 동안 안 쓰면"), (300, "5분 동안 안 쓰면"), (0, "끄지 않음")];

    public SettingsForm(AppSettings settings, OverlayForm overlay, ControlMode control)
    {
        this.settings = settings;
        this.overlay = overlay;
        this.control = control;
        Text = "Cubling 설정";
        Icon = new Icon(typeof(SettingsForm).Assembly.GetManifestResourceStream("Cubling.ico")!);
        Font = new Font("Malgun Gothic", 10f);
        AutoScaleMode = AutoScaleMode.Dpi;
        FormBorderStyle = FormBorderStyle.FixedDialog;
        MaximizeBox = MinimizeBox = false;
        StartPosition = FormStartPosition.CenterScreen;
        AutoSize = true;
        AutoSizeMode = AutoSizeMode.GrowAndShrink;
        Padding = new Padding(12);

        var grid = new TableLayoutPanel { ColumnCount = 2, AutoSize = true, Dock = DockStyle.Fill };
        grid.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
        grid.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));

        var fetch = new Button { Text = "받기", AutoSize = true };
        var reset = new Button { Text = "기본 스킨", AutoSize = true };
        var skinRow = new FlowLayoutPanel { AutoSize = true, WrapContents = false, Margin = Padding.Empty };
        skinRow.Controls.AddRange([nickname, fetch, reset]);
        AddRow(grid, "닉네임(&S)", skinRow);
        AddRow(grid, "", skinStatus);
        AddRow(grid, "팔 모양(&A)", model);
        gameArt.Controls.AddRange([gameArtStatus, getGameArt]);
        AddRow(grid, "", gameArt);
        AddRow(grid, "", nameTag);
        AddRow(grid, "이름표 글자(&N)", nameTagText);
        var speedRow = new FlowLayoutPanel { AutoSize = true, WrapContents = false, Margin = Padding.Empty };
        speedRow.Controls.AddRange([speed, speedText]);
        AddRow(grid, "걷는 속도(&W)", speedRow);
        AddRow(grid, "돌아다니는 빈도(&F)", wander);
        AddRow(grid, "", reduceMotion);
        AddRow(grid, "", playOnWindows);
        AddRow(grid, "", climbWindows);
        AddRow(grid, "", startWithWindows);
        AddRow(grid, "", startupStatus);
        if (ControlMode.Available)
        {
            AddRow(grid, "조작 모드 단축키(&K)", hotkey);
            AddRow(grid, "", hotkeyStatus);
            AddRow(grid, "조작 모드 끄기(&O)", autoOff);
        }
        var close = new Button { Text = "닫기", AutoSize = true, Anchor = AnchorStyles.Right };
        close.Click += (_, _) => Close(); // a modeless form does not close on DialogResult
        var about = new Button { Text = "정보(&I)", AutoSize = true, Anchor = AnchorStyles.Left };
        about.Click += (_, _) => MessageBox.Show(this, About, "Cubling 정보");
        grid.Controls.Add(about, 0, grid.RowCount);
        grid.Controls.Add(close, 1, grid.RowCount++);
        CancelButton = close; // Esc clicks it
        Controls.Add(grid);

        model.Items.AddRange(Models.Select(m => m.Label).ToArray<object>());
        wander.Items.AddRange(Wanders.Select(w => w.Label).ToArray<object>());
        hotkey.Items.AddRange(ControlMode.Hotkeys.Select(h => h == "" ? "쓰지 않음 (트레이 메뉴로만)" : h).ToArray<object>());
        autoOff.Items.AddRange(AutoOffs.Select(a => a.Label).ToArray<object>());
        LoadValues();

        fetch.Click += async (_, _) => await FetchSkin();
        reset.Click += (_, _) => UseDefaultSkin();
        getGameArt.Click += async (_, _) =>
        {
            getGameArt.Enabled = false;
            ShowGameArtStatus("마인크래프트 그림을 받는 중입니다...");
            var got = await overlay.GetGameArt();
            if (IsDisposed) return;
            getGameArt.Enabled = true;
            if (got) ShowGameArt();
            else ShowGameArtStatus("받지 못했습니다. 인터넷 연결을 확인해 주세요.");
        };
        nickname.KeyDown += async (_, e) =>
        {
            if (e.KeyCode != Keys.Enter) return;
            e.SuppressKeyPress = true;
            await FetchSkin();
        };
        nickname.Leave += async (_, _) =>
        {
            if (MojangSkin.Normalize(nickname.Text) is { } name && !name.Equals(settings.Nickname, StringComparison.OrdinalIgnoreCase)) await FetchSkin();
        };
        model.SelectedIndexChanged += (_, _) => Change(() => settings.SkinModel = Models[model.SelectedIndex].Value);
        nameTag.CheckedChanged += (_, _) => { nameTagText.Enabled = nameTag.Checked; Change(() => settings.NameTag = nameTag.Checked); };
        nameTagText.TextChanged += (_, _) => Change(() => settings.NameTagText = nameTagText.Text);
        speed.ValueChanged += (_, _) => { ShowSpeed(); Change(() => settings.WalkSpeed = speed.Value); };
        wander.SelectedIndexChanged += (_, _) => Change(() => settings.Wander = Wanders[wander.SelectedIndex].Value);
        reduceMotion.CheckedChanged += (_, _) => Change(() => settings.ReduceMotion = reduceMotion.Checked);
        playOnWindows.CheckedChanged += (_, _) => { climbWindows.Enabled = playOnWindows.Checked; Change(() => settings.PlayOnWindows = playOnWindows.Checked); };
        climbWindows.CheckedChanged += (_, _) => Change(() => settings.ClimbWindows = climbWindows.Checked);
        startWithWindows.CheckedChanged += (_, _) => SetStartup();
        hotkey.SelectedIndexChanged += (_, _) =>
        {
            if (loading) return;
            settings.ControlHotkey = ControlMode.Hotkeys[hotkey.SelectedIndex];
            Save();
            control.RegisterHotkey();
            ShowHotkeyError();
            if (control.HotkeyError is not null) hotkeyStatus.AccessibilityObject.RaiseAutomationNotification(AutomationNotificationKind.Other, AutomationNotificationProcessing.MostRecent, hotkeyStatus.Text);
        };
        autoOff.SelectedIndexChanged += (_, _) =>
        {
            if (loading) return;
            settings.AutoOffSeconds = AutoOffs[autoOff.SelectedIndex].Value;
            Save();
        };
        overlay.SkinStatusChanged += OnSkinStatus;
    }

    bool loading;

    void LoadValues()
    {
        loading = true;
        nickname.Text = settings.Nickname;
        model.SelectedIndex = Math.Max(0, Array.FindIndex(Models, m => m.Value == settings.SkinModel));
        nameTag.Checked = settings.NameTag;
        nameTagText.Text = settings.NameTagText;
        nameTagText.Enabled = settings.NameTag;
        speed.Value = Math.Clamp(settings.WalkSpeed, speed.Minimum, speed.Maximum);
        ShowSpeed();
        wander.SelectedIndex = Math.Max(0, Array.FindIndex(Wanders, w => w.Value == settings.Wander));
        reduceMotion.Checked = settings.ReduceMotion;
        playOnWindows.Checked = settings.PlayOnWindows;
        climbWindows.Checked = settings.ClimbWindows;
        climbWindows.Enabled = settings.PlayOnWindows;
        startWithWindows.Checked = Startup.IsOn; // the registry, so a change in Task Manager shows here
        startupStatus.ForeColor = Color.FromArgb(0xB0, 0x00, 0x20);
        hotkey.SelectedIndex = Array.IndexOf(ControlMode.Hotkeys, control.Hotkey);
        autoOff.SelectedIndex = Math.Max(0, Array.FindIndex(AutoOffs, a => a.Value == settings.AutoOffSeconds));
        hotkeyStatus.ForeColor = Color.FromArgb(0xB0, 0x00, 0x20);
        ShowHotkeyError();
        ShowGameArt();
        skinStatus.Text = settings.Nickname == "" ? "닉네임을 넣고 Enter나 [받기]를 누르면 Mojang에서 스킨을 받아 옵니다." : "";
        loading = false;
    }

    static void AddRow(TableLayoutPanel grid, string label, Control control)
    {
        var row = grid.RowCount++;
        if (label != "")
        {
            // UseMnemonic: Alt+letter on the label moves focus to the next control in tab order.
            grid.Controls.Add(new Label { Text = label, AutoSize = true, Anchor = AnchorStyles.Left, UseMnemonic = true }, 0, row);
        }
        control.Anchor = AnchorStyles.Left;
        grid.Controls.Add(control, 1, row);
    }

    void SetStartup()
    {
        if (loading) return;
        try
        {
            Startup.Set(startWithWindows.Checked);
            startupStatus.Text = "";
        }
        catch (Exception e) when (e is SecurityException or UnauthorizedAccessException or IOException)
        {
            loading = true;
            startWithWindows.Checked = Startup.IsOn; // show what Windows will really do
            loading = false;
            startupStatus.Text = $"오류: 시작 프로그램 설정을 바꾸지 못했습니다: {e.Message}";
            startupStatus.AccessibilityObject.RaiseAutomationNotification(AutomationNotificationKind.Other, AutomationNotificationProcessing.MostRecent, startupStatus.Text);
        }
    }

    void ShowHotkeyError() => hotkeyStatus.Text = control.HotkeyError is { } error ? "오류: " + error : "";

    void ShowGameArt()
    {
        gameArt.Visible = !McTextures.Complete;
        if (getGameArt.Enabled) gameArtStatus.Text = "마인크래프트 그림을 아직 받지 못했습니다.";
    }

    void ShowGameArtStatus(string text)
    {
        gameArtStatus.Text = text;
        gameArtStatus.AccessibilityObject.RaiseAutomationNotification(AutomationNotificationKind.Other, AutomationNotificationProcessing.MostRecent, text);
    }

    void ShowSpeed() => speedText.Text = $"초당 {speed.Value * 0.5:0.#}칸";

    void Change(Action set)
    {
        if (loading) return;
        set();
        Save();
        overlay.ApplySettings();
    }

    bool fetching;

    /// <summary>Download the skin for the typed name. Only the name is sent, and only to Mojang.</summary>
    async Task FetchSkin()
    {
        if (fetching) return; // one request at a time, however often it is pressed
        var name = MojangSkin.Normalize(nickname.Text);
        if (name is null)
        {
            ShowStatus(nickname.Text.Trim() == "" ? "닉네임을 넣어 주세요." : "닉네임은 영문, 숫자, 밑줄(_)로 16자까지입니다.", error: true);
            return;
        }
        nickname.Text = name;
        fetching = true;
        AppLog.Write("skin fetch started");
        ShowStatus("Mojang에서 스킨을 받는 중입니다...", error: false);
        try
        {
            // Not cancelled when the window closes: the skin still applies.
            var result = await MojangSkin.FetchAsync(name, CancellationToken.None);
            SaveSkin(result.Png);
            settings.Nickname = result.Name;
            settings.SkinSlim = result.Slim;
            Save();
            overlay.ApplySettings(); // the page answers with OnSkinStatus
            if (!IsDisposed) nickname.Text = result.Name;
        }
        catch (MojangSkin.Failure e)
        {
            if (!IsDisposed) ShowStatus(e.Message, error: true);
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            if (!IsDisposed) ShowStatus($"받은 스킨을 저장하지 못했습니다: {e.Message}", error: true);
        }
        finally
        {
            fetching = false;
        }
    }

    static void SaveSkin(byte[]? png)
    {
        Directory.CreateDirectory(AppSettings.Dir);
        if (png is null)
        {
            File.Delete(AppSettings.SkinFile);
            return;
        }
        var temp = AppSettings.SkinFile + ".tmp"; // never leave a half-written skin
        File.WriteAllBytes(temp, png);
        File.Move(temp, AppSettings.SkinFile, overwrite: true);
    }

    void UseDefaultSkin()
    {
        try { File.Delete(AppSettings.SkinFile); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            ShowStatus($"스킨 파일을 지우지 못했습니다: {e.Message}", error: true);
            return;
        }
        nickname.Text = "";
        settings.Nickname = "";
        settings.SkinSlim = false;
        Save();
        overlay.ApplySettings();
    }

    void OnSkinStatus(string status)
    {
        if (IsDisposed) return;
        ShowGameArt(); // a download ends by applying the skin again
        switch (status)
        {
            case "loaded": ShowStatus("스킨을 입혔습니다.", error: false); break;
            case "default": ShowStatus(settings.Nickname == "" ? "기본 스킨을 쓰는 중입니다." : "이 계정은 따로 고른 스킨이 없어 기본 스킨을 씁니다.", error: false); break;
            default: ShowStatus("스킨 그림을 읽지 못했습니다. [받기]를 다시 눌러 주세요.", error: true); break;
        }
    }

    void ShowStatus(string text, bool error)
    {
        skinStatus.Text = (error ? "오류: " : "") + text;
        skinStatus.ForeColor = error ? Color.FromArgb(0xB0, 0x00, 0x20) : SystemColors.ControlText;
        // Screen readers announce the result without moving focus.
        skinStatus.AccessibilityObject.RaiseAutomationNotification(AutomationNotificationKind.Other, AutomationNotificationProcessing.MostRecent, skinStatus.Text);
    }

    void Save()
    {
        try { settings.Save(); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            ShowStatus($"설정을 저장하지 못했습니다: {e.Message}", error: true);
        }
    }

    protected override void OnFormClosed(FormClosedEventArgs e)
    {
        overlay.SkinStatusChanged -= OnSkinStatus;
        base.OnFormClosed(e);
    }
}
