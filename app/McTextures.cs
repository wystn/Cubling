using System.IO.Compression;
using System.Security.Cryptography;

namespace Cubling;

/// <summary>
/// Textures of the Minecraft Java game: the default skin, the fishing scene, the ladder, the bed and the foods.
/// They are read from the game installed on this PC, or else from the game file Mojang serves.
/// A full set is kept in <see cref="SavedFile"/>, so it outlives the game. The app ships none of them.
/// </summary>
static class McTextures
{
    /// <summary>Paths under assets/minecraft/textures without .png; the alternatives cover older game versions.</summary>
    static readonly string[][] Wanted =
    [
        ["block/grass_block_top"],
        ["block/grass_block_side"],
        ["block/grass_block_side_overlay"],
        ["block/dirt"],
        ["block/water_still"],
        ["block/oak_planks"],
        ["item/fishing_rod_cast"],
        ["entity/fishing/fishing_hook", "entity/fishing_hook"],
        ["item/cod"],
        ["block/ladder"],
        // Foods that fill hunger well; the page lists the same ones.
        ["item/cooked_beef"],
        ["item/cooked_porkchop"],
        ["item/cooked_chicken"],
        ["item/cooked_mutton"],
        ["item/cooked_salmon"],
        ["item/bread"],
        ["item/baked_potato"],
        ["item/golden_carrot"],
        ["item/pumpkin_pie"],
    ];
    const string SteveSkin = "entity/player/wide/steve";
    /// <summary>The same for the rest: a game without one of these is still used, and the built-in art stands in for it.</summary>
    static readonly string[][] Extra =
    [
        [SteveSkin, "entity/steve"],
        ["block/red_bed_head_up"],
        ["block/red_bed_head_east"],
        ["block/red_bed_head_west"],
        ["block/red_bed_foot_up"],
        ["block/red_bed_foot_east"],
        ["block/red_bed_foot_west"],
    ];
    const long MaxEntryBytes = 1 << 20;
    const string DataUrl = "data:image/png;base64,";
    /// <summary>A zip laid out like the game's own.</summary>
    static readonly string SavedFile = Path.Combine(Folders.Local, "Cubling", "game-art.zip");

    // Minecraft 26.2, the smallest version with every picture above. Fixed, so a later one that renames them cannot break this.
    const string JarSha1 = "2dc72797acbc1b63fc16a11c4ac393605f453754";
    const int JarBytes = 39_193_383;
    static readonly Uri JarUrl = new($"https://piston-data.mojang.com/v1/objects/{JarSha1}/client.jar");

    static Dictionary<string, string>? cached;
    static bool looked;

    /// <summary>Data URLs by the first path of each entry; null when no game found has all of <see cref="Wanted"/>.</summary>
    public static Dictionary<string, string>? Cached
    {
        get
        {
            if (!looked) cached = Read();
            looked = true;
            return cached;
        }
    }

    /// <summary>Nothing is left to the built-in art.</summary>
    public static bool Complete => IsFull(Cached);

    static bool IsFull(Dictionary<string, string>? found) => found?.Count == Wanted.Length + Extra.Length;

    /// <summary>The game's own default skin as a data URL, worn until the user picks one; null without the game.</summary>
    public static string? Steve => Cached?.GetValueOrDefault(SteveSkin);

    /// <summary>The newest full set, or else the fullest one. The saved one counts by its date, so it wins until a newer game is installed.</summary>
    static Dictionary<string, string>? Read()
    {
        Dictionary<string, string>? best = null;
        var from = "";
        foreach (var file in GameJars().Append(SavedFile).Where(File.Exists).OrderByDescending(File.GetLastWriteTimeUtc))
        {
            try
            {
                using var zip = ZipFile.OpenRead(file);
                if (ReadZip(zip) is not { } found || found.Count <= (best?.Count ?? 0)) continue;
                (best, from) = (found, file);
                if (IsFull(best)) break;
            }
            catch (Exception e) when (e is IOException or InvalidDataException or UnauthorizedAccessException)
            {
                AppLog.Write($"game textures not read from {Path.GetFileName(file)}: {e.Message}");
            }
        }
        AppLog.Write(best is null ? "no game textures found; the built-in art stays" : $"game textures from {Path.GetFileName(from)} ({best.Count})");
        if (IsFull(best) && from != SavedFile)
        {
            try { Save(best!); }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException) { AppLog.Write($"game textures not saved: {e.Message}"); }
        }
        return best;
    }

    /// <summary>What a game has of the pictures; null without all of <see cref="Wanted"/>.</summary>
    static Dictionary<string, string>? ReadZip(ZipArchive zip)
    {
        var found = new Dictionary<string, string>();
        foreach (var paths in Wanted.Concat(Extra))
        {
            var entry = paths.Select(p => zip.GetEntry(EntryName(p))).FirstOrDefault(e => e is not null);
            if (entry is null || entry.Length > MaxEntryBytes) continue;
            using var stream = entry.Open();
            using var bytes = new MemoryStream();
            stream.CopyTo(bytes);
            found[paths[0]] = DataUrl + Convert.ToBase64String(bytes.ToArray());
        }
        return Wanted.All(paths => found.ContainsKey(paths[0])) ? found : null;
    }

    static string EntryName(string path) => $"assets/minecraft/textures/{path}.png";

    static void Save(Dictionary<string, string> found)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(SavedFile)!);
        var temp = SavedFile + ".tmp"; // never leave a half-written file
        using (var zip = new ZipArchive(File.Create(temp), ZipArchiveMode.Create))
            foreach (var (path, url) in found)
            {
                using var entry = zip.CreateEntry(EntryName(path)).Open();
                entry.Write(Convert.FromBase64String(url[DataUrl.Length..]));
            }
        File.Move(temp, SavedFile, overwrite: true);
    }

    /// <summary>With pictures missing, get the game file from Mojang, keep its pictures and delete it. False, with the reason in the log, when that failed.</summary>
    public static async Task<bool> GetMissingAsync(CancellationToken cancel)
    {
        if (Complete) return true;
        try
        {
            using var jar = new FileStream(Path.GetTempFileName(), FileMode.Open, FileAccess.ReadWrite, FileShare.None, 1 << 16, FileOptions.Asynchronous | FileOptions.DeleteOnClose);
            using var response = await MojangSkin.http.GetAsync(JarUrl, HttpCompletionOption.ResponseHeadersRead, cancel);
            response.EnsureSuccessStatusCode();
            using var body = await response.Content.ReadAsStreamAsync(cancel);
            using var stalled = CancellationTokenSource.CreateLinkedTokenSource(cancel);
            var buffer = new byte[1 << 16];
            while (true)
            {
                stalled.CancelAfter(TimeSpan.FromSeconds(20));
                var read = await body.ReadAsync(buffer, stalled.Token);
                if (read == 0) break;
                await jar.WriteAsync(buffer.AsMemory(0, read), cancel);
                if (jar.Position > JarBytes) break; // not the file asked for
            }
            jar.Position = 0;
            if (Convert.ToHexStringLower(await SHA1.HashDataAsync(jar, cancel)) != JarSha1) throw new InvalidDataException("not the file asked for");
            using var zip = new ZipArchive(jar);
            var found = ReadZip(zip)!; // the hash says it is the version that has them all
            Save(found);
            (cached, looked) = (found, true);
            AppLog.Write("game textures downloaded");
            return true;
        }
        catch (Exception e) when (e is HttpRequestException or IOException or InvalidDataException or UnauthorizedAccessException or OperationCanceledException)
        {
            AppLog.Write($"game textures not downloaded: {e.Message}");
            return false;
        }
    }

    /// <summary>Game files where the launchers keep each version: versions/&lt;v&gt;/&lt;v&gt;.jar, and Prism Launcher's library folder.</summary>
    static IEnumerable<string> GameJars()
    {
        string[] roots =
        [
            Path.Combine(Folders.Roaming, ".minecraft", "versions"), // the official launcher
            Path.Combine(Folders.Roaming, "ModrinthApp", "meta", "versions"),
            Path.Combine(Folders.Roaming, "Polyfrost", "OneClient", "metadata", "versions"),
            Path.Combine(Folders.Home, "curseforge", "minecraft", "Install", "versions"),
        ];
        var prism = Path.Combine(Folders.Roaming, "PrismLauncher", "libraries", "com", "mojang", "minecraft");
        return roots.SelectMany(root => Versions(root, v => v + ".jar")).Concat(Versions(prism, v => $"minecraft-{v}-client.jar"));
    }

    static IEnumerable<string> Versions(string root, Func<string, string> jar) =>
        Directory.Exists(root) ? Directory.EnumerateDirectories(root).Select(dir => Path.Combine(dir, jar(Path.GetFileName(dir)))) : [];
}
