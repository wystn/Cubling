using System.Security;
using Microsoft.Win32;

namespace Cubling;

/// <summary>Start with Windows: this user's Run entry in the registry (no admin rights needed). Off unless the user turns it on.</summary>
static class Startup
{
    const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
    // Task Manager's Startup tab turns an entry off here without removing it; an odd first byte means off.
    const string ApprovedKey = @"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run";
    const string Name = "Cubling";
    static string Command => $"\"{Environment.ProcessPath}\"";

    /// <summary>Windows will start the app at sign-in.</summary>
    public static bool IsOn
    {
        get
        {
            try
            {
                using var run = Registry.CurrentUser.OpenSubKey(RunKey);
                if (run?.GetValue(Name) is not string) return false;
                using var approved = Registry.CurrentUser.OpenSubKey(ApprovedKey);
                return approved?.GetValue(Name) is not byte[] { Length: > 0 } flags || flags[0] % 2 == 0;
            }
            catch (Exception e) when (e is SecurityException or UnauthorizedAccessException or IOException)
            {
                AppLog.Write($"start with Windows not read: {e.Message}");
                return false;
            }
        }
    }

    /// <summary>Turn it on for this exe where it is now, or off. Throws what the registry throws when it refuses.</summary>
    public static void Set(bool on)
    {
        using (var run = Registry.CurrentUser.CreateSubKey(RunKey))
        {
            if (on) run.SetValue(Name, Command);
            else run.DeleteValue(Name, throwOnMissingValue: false);
        }
        // An "off" from Task Manager would outlast this switch.
        using var approved = Registry.CurrentUser.OpenSubKey(ApprovedKey, writable: true);
        approved?.DeleteValue(Name, throwOnMissingValue: false);
        AppLog.Write($"start with Windows {(on ? "on" : "off")}");
    }

    /// <summary>The app was moved or rebuilt elsewhere since the entry was made: point the entry at this exe.</summary>
    public static void FollowMove()
    {
        try
        {
            using var run = Registry.CurrentUser.OpenSubKey(RunKey, writable: true);
            if (run?.GetValue(Name) is string command && command != Command)
            {
                run.SetValue(Name, Command);
                AppLog.Write("start with Windows now points here");
            }
        }
        catch (Exception e) when (e is SecurityException or UnauthorizedAccessException or IOException)
        {
            AppLog.Write($"start with Windows entry not updated: {e.Message}");
        }
    }
}
