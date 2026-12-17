using System.Text.Json;

namespace Cubling;

/// <summary>This user's folders. For checks only: MC_TEST_HOME holds stand-ins for all of them.</summary>
static class Folders
{
    static readonly string? test = Environment.GetEnvironmentVariable("MC_TEST_HOME");
    public static readonly string Home = test ?? Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
    public static readonly string Roaming = test is null ? Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData) : Path.Combine(test, "Roaming");
    public static readonly string Local = test is null ? Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData) : Path.Combine(test, "Local");
}

/// <summary>User settings, saved as JSON under %APPDATA%\Cubling.</summary>
sealed class AppSettings
{
    public static readonly string Dir = Path.Combine(Folders.Roaming, "Cubling");
    static readonly string FilePath = Path.Combine(Dir, "settings.json");
    /// <summary>The skin last downloaded for <see cref="Nickname"/>; absent means the default skin.</summary>
    public static readonly string SkinFile = Path.Combine(Dir, "skin.png");

    public string Nickname { get; set; } = "";
    public bool SkinSlim { get; set; } // Mojang's arm model for the downloaded skin
    public string SkinModel { get; set; } = "auto"; // auto (follow the skin), default, slim
    public bool NameTag { get; set; }
    public string NameTagText { get; set; } = "";
    public int WalkSpeed { get; set; } = 5; // 2..8, in half blocks per second
    public string Wander { get; set; } = "normal"; // often, normal, rare, off
    public bool ReduceMotion { get; set; }
    public bool PlayOnWindows { get; set; } = true; // stand on app windows
    public bool ClimbWindows { get; set; } = true; // go up onto them by itself (ladders, jumps)
    public string ControlHotkey { get; set; } = "Ctrl+Alt+M"; // one of ControlMode.Hotkeys; "" for none
    public int AutoOffSeconds { get; set; } = 30; // control mode turns off after this long without use; 0 never

    public static AppSettings Load()
    {
        try
        {
            if (File.Exists(FilePath)) return JsonSerializer.Deserialize<AppSettings>(File.ReadAllText(FilePath)) ?? new();
        }
        catch (Exception e) when (e is IOException or JsonException or UnauthorizedAccessException)
        {
            AppLog.Write($"settings not read, using defaults: {e.Message}");
        }
        return new();
    }

    public void Save()
    {
        Directory.CreateDirectory(Dir);
        File.WriteAllText(FilePath, JsonSerializer.Serialize(this, new JsonSerializerOptions { WriteIndented = true }));
    }

    /// <summary>The message the page reads (see web/src/host.ts).</summary>
    public object ToMessage() => new
    {
        type = "settings",
        skinModel = SkinModel != "auto" ? SkinModel : File.Exists(SkinFile) ? (SkinSlim ? "slim" : "default") : "auto",
        nameTag = NameTag,
        nameTagText = NameTagText,
        walkSpeed = Math.Clamp(WalkSpeed, 2, 8) * 0.5,
        wander = Wander,
        reduceMotion = ReduceMotion,
        climbWindows = ClimbWindows,
    };
}

static class AppLog
{
    static readonly string FilePath = Path.Combine(Folders.Local, "Cubling", "log.txt");

    static AppLog()
    {
        Directory.CreateDirectory(Path.GetDirectoryName(FilePath)!);
        if (File.Exists(FilePath) && new FileInfo(FilePath).Length > 1_000_000) File.Delete(FilePath);
    }

    public static void Write(string line)
    {
        try { File.AppendAllText(FilePath, $"{DateTime.Now:yyyy-MM-dd HH:mm:ss.fff} {line}{Environment.NewLine}"); }
        catch (IOException) { }
    }
}
