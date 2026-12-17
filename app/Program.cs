namespace Cubling;

static class Program
{
    [STAThread]
    static void Main(string[] args)
    {
        using var mutex = new Mutex(true, @"Local\Cubling", out var first);
        if (!first) return; // already running

        // Start the page transparent instead of flashing white (AARRGGBB; short values are padded with 0).
        Environment.SetEnvironmentVariable("WEBVIEW2_DEFAULT_BACKGROUND_COLOR", "0");
        ApplicationConfiguration.Initialize();

        var settings = AppSettings.Load();
        if (args is ["--get-game-art"]) // from the installer; what fails here is tried again when the app starts
        {
            using var limit = new CancellationTokenSource(TimeSpan.FromMinutes(3));
            Task.Run(() => McTextures.GetMissingAsync(limit.Token)).Wait();
            return;
        }
        Startup.FollowMove();
        using var overlay = new OverlayForm(settings);
        using var control = new ControlMode(settings, overlay);
        using var tray = new Tray(settings, overlay, control);
        if (ControlMode.Available && control.RegisterHotkey() is { } error) tray.ShowNotice(error);
        if (Environment.GetEnvironmentVariable("MC_OPEN_SETTINGS") == "1") tray.OpenSettings(); // for checks only
        _ = overlay.GetGameArt();
        // The installer and the uninstaller set this to close the app before they touch its files.
        using var quit = new EventWaitHandle(false, EventResetMode.AutoReset, @"Local\Cubling.Quit");
        ThreadPool.RegisterWaitForSingleObject(quit, (_, _) => overlay.BeginInvoke(overlay.Close), null, Timeout.Infinite, executeOnlyOnce: true);
        Application.Run(overlay);
    }
}
