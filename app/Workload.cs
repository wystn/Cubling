using System.Runtime.InteropServices;
using Microsoft.Win32;
using static Cubling.Native;

namespace Cubling;

/// <summary>
/// Whether the PC is needed for something else: a game is open, or the processor or the graphics card has been working hard for a
/// while. It reads Windows' own list of games and how busy the PC is; nothing of that is kept, written down or sent.
/// </summary>
sealed class Workload
{
    /// <summary>Call Look this often (s).</summary>
    public const int EVERY = 2;
    const double BUSY = 50, CALM = 30; // hard work starts and ends at this load (% of the processor, or of the graphics card)
    const double WEIGHT = 0.2; // of each look in the load: about ten seconds of hard work tell, a short burst does not
    const int CLOSED = 3; // looks without a game's window until it is closed: starting up, a game may go from one window to another
    const string GAMES = @"System\GameConfigStore\Children";

    double load;
    bool busy;
    IntPtr game, looked; // the open game's window; the window in front at the last look
    int looks, sinceGame = CLOSED;
    long idleBefore, allBefore;
    readonly IntPtr query, counter;
    byte[] engines = [];
    // For checks only: MC_TEST_GAME is the number of a window to take for a game in front.
    readonly IntPtr testGame = nint.TryParse(Environment.GetEnvironmentVariable("MC_TEST_GAME"), out var w) ? w : 0;

    public Workload()
    {
        if (PdhOpenQuery(null, 0, out query) != 0 || PdhAddEnglishCounter(query, @"\GPU Engine(*)\Utilization Percentage", 0, out counter) != 0)
            AppLog.Write("the graphics card's load cannot be read");
    }

    public bool Look()
    {
        var front = GetForegroundWindow();
        // Windows adds a new game to its list a little after it starts.
        if (front != looked || ++looks % 15 == 0)
        {
            looked = front;
            if (IsGame(front)) game = front;
        }
        if (testGame != 0) game = testGame;
        var fullScreen = SHQueryUserNotificationState(out var state) == 0 && state == 3; // Direct3D full screen: a game not on the list
        sinceGame = fullScreen || game != 0 && IsWindowVisible(game) ? 0 : Math.Min(CLOSED, sinceGame + 1);
        load += WEIGHT * (Math.Max(Processor(), Graphics()) - load);
        busy = load >= (busy ? CALM : BUSY);
        return busy || sinceGame < CLOSED;
    }

    /// <summary>Whether the window's program is on the list of games Windows keeps for its Game Bar.</summary>
    static bool IsGame(IntPtr window)
    {
        GetWindowThreadProcessId(window, out var id);
        return ProgramOf(id) is { } path && IsListed(path);
    }

    static bool IsListed(string path)
    {
        using var games = Registry.CurrentUser.OpenSubKey(GAMES);
        foreach (var name in games?.GetSubKeyNames() ?? [])
        {
            using var entry = games!.OpenSubKey(name);
            if (path.Equals(entry?.GetValue("MatchedExeFullPath") as string, StringComparison.OrdinalIgnoreCase)) return true;
        }
        return false;
    }

    static unsafe string? ProgramOf(uint id)
    {
        var process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, id);
        if (process == 0) return null;
        const int MAX = 1024;
        var path = stackalloc char[MAX];
        uint length = MAX;
        var known = QueryFullProcessImageName(process, 0, path, ref length);
        CloseHandle(process);
        return known ? new(path, 0, (int)length) : null;
    }

    /// <summary>How busy all the processor's cores were since the last look (%).</summary>
    double Processor()
    {
        GetSystemTimes(out var idle, out var kernel, out var user); // the kernel's time has the idle time in it
        var all = kernel + user;
        var share = allBefore == 0 || all == allBefore ? 0 : 100 - 100.0 * (idle - idleBefore) / (all - allBefore);
        (idleBefore, allBefore) = (idle, all);
        return share;
    }

    /// <summary>How busy the busiest drawing or computing part of a graphics card was since the last look (%); playing or recording a video is no hard work.</summary>
    unsafe double Graphics()
    {
        if (counter == 0 || PdhCollectQueryData(query) != 0) return 0;
        uint size = 0;
        PdhGetFormattedCounterArray(counter, PDH_FMT_DOUBLE, ref size, out _, null);
        if (size > engines.Length) engines = new byte[size * 2];
        size = (uint)engines.Length;
        var parts = new Dictionary<string, double>(); // each program has its own share of every part
        fixed (byte* at = engines)
        {
            if (PdhGetFormattedCounterArray(counter, PDH_FMT_DOUBLE, ref size, out var count, at) != 0) return 0; // the first look has nothing to compare with
            foreach (var item in new ReadOnlySpan<PDH_ITEM>(at, (int)count))
            {
                if (item.Value < 0.1) continue;
                var name = new string(item.Name); // pid_1_luid_0x0_0x0_phys_0_eng_0_engtype_3D
                var kind = name[(name.LastIndexOf("engtype_") + 8)..];
                if (!kind.StartsWith("3D") && !kind.StartsWith("Compute") && !kind.StartsWith("Cuda") && !kind.StartsWith("Graphics")) continue;
                var part = name[name.IndexOf("luid_")..];
                parts[part] = parts.GetValueOrDefault(part) + item.Value;
            }
        }
        return parts.Count == 0 ? 0 : Math.Min(100, parts.Values.Max());
    }
}
