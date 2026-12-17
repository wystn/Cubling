using System.Net;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace Cubling;

/// <summary>Gets a Java Edition player's skin from Mojang by name. Only the name leaves the PC.</summary>
static partial class MojangSkin
{
    internal static readonly HttpClient http = CreateClient();
    const int MaxPngBytes = 1 << 20;

    /// <summary>Png is null when the account has no custom skin; Slim is the thin-arm model.</summary>
    public sealed record Result(string Name, byte[]? Png, bool Slim);

    public sealed class Failure(string message) : Exception(message);

    /// <summary>Accept names typed with spaces, quotes or full-width letters; null when it cannot be a player name.</summary>
    public static string? Normalize(string text)
    {
        var name = text.Normalize(NormalizationForm.FormKC).Trim().Trim('"', '\'').Trim();
        return NamePattern().IsMatch(name) ? name : null;
    }

    public static async Task<Result> FetchAsync(string name, CancellationToken cancel)
    {
        try
        {
            using var lookup = await http.GetAsync($"https://api.minecraftservices.com/minecraft/profile/lookup/name/{Uri.EscapeDataString(name)}", cancel);
            if (lookup.StatusCode == HttpStatusCode.NotFound) throw new Failure("그 닉네임의 Java 에디션 정품 계정을 찾지 못했습니다. 철자를 확인해 주세요.");
            Check(lookup);
            using var who = JsonDocument.Parse(await lookup.Content.ReadAsStringAsync(cancel));
            var id = who.RootElement.GetProperty("id").GetString()!;
            var exactName = who.RootElement.GetProperty("name").GetString() ?? name;

            using var profile = await http.GetAsync($"https://sessionserver.mojang.com/session/minecraft/profile/{id}", cancel);
            if (profile.StatusCode == HttpStatusCode.NoContent) throw new Failure("그 닉네임의 Java 에디션 정품 계정을 찾지 못했습니다. 철자를 확인해 주세요.");
            Check(profile);
            using var doc = JsonDocument.Parse(await profile.Content.ReadAsStringAsync(cancel));
            var textures = doc.RootElement.GetProperty("properties").EnumerateArray()
                .First(p => p.GetProperty("name").GetString() == "textures").GetProperty("value").GetString()!;
            using var decoded = JsonDocument.Parse(Convert.FromBase64String(textures));
            if (!decoded.RootElement.GetProperty("textures").TryGetProperty("SKIN", out var skin)) return new(exactName, null, false);

            var slim = skin.TryGetProperty("metadata", out var meta) && meta.TryGetProperty("model", out var model) && model.GetString() == "slim";
            var url = new Uri(skin.GetProperty("url").GetString()!);
            if (url.Host != "textures.minecraft.net") throw new Failure("받은 스킨 주소가 Mojang 주소가 아니라 받지 않았습니다.");
            var png = await Download(new UriBuilder(url) { Scheme = "https", Port = -1 }.Uri, cancel);
            if (!IsSkinPng(png)) throw new Failure("받은 스킨 그림을 읽지 못했습니다. 잠시 뒤 다시 받아 주세요.");
            return new(exactName, png, slim);
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException && !cancel.IsCancellationRequested)
        {
            throw new Failure("Mojang 서버에서 받지 못했습니다. 인터넷 연결을 확인하고 잠시 뒤 다시 받아 주세요.");
        }
        catch (Exception e) when (e is JsonException or KeyNotFoundException or InvalidOperationException or FormatException or UriFormatException)
        {
            throw new Failure("Mojang 서버의 답을 읽지 못했습니다. 잠시 뒤 다시 받아 주세요.");
        }
    }

    /// <summary>A 64×64 or 64×32 PNG.</summary>
    public static bool IsSkinPng(byte[] png)
    {
        try
        {
            using var image = Image.FromStream(new MemoryStream(png));
            return image.RawFormat.Guid == System.Drawing.Imaging.ImageFormat.Png.Guid && image.Width == 64 && image.Height is 64 or 32;
        }
        catch (ArgumentException) { return false; }
    }

    static void Check(HttpResponseMessage response)
    {
        if (response.StatusCode == HttpStatusCode.TooManyRequests) throw new Failure("Mojang 서버가 요청이 너무 많다고 합니다. 1~2분 뒤 다시 받아 주세요.");
        response.EnsureSuccessStatusCode();
    }

    static async Task<byte[]> Download(Uri url, CancellationToken cancel)
    {
        using var response = await http.GetAsync(url, HttpCompletionOption.ResponseHeadersRead, cancel);
        Check(response);
        if (response.Content.Headers.ContentLength > MaxPngBytes) throw new Failure("받은 스킨 그림이 너무 큽니다.");
        var bytes = await response.Content.ReadAsByteArrayAsync(cancel);
        return bytes.Length <= MaxPngBytes ? bytes : throw new Failure("받은 스킨 그림이 너무 큽니다.");
    }

    static HttpClient CreateClient()
    {
        var client = new HttpClient { Timeout = TimeSpan.FromSeconds(10) };
        client.DefaultRequestHeaders.UserAgent.ParseAdd("Cubling/1.0");
        return client;
    }

    // Player names: letters, digits and underscores, up to 16 (some old names are shorter than 3).
    [GeneratedRegex("^[A-Za-z0-9_]{1,16}$")]
    private static partial Regex NamePattern();
}
