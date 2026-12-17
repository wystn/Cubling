using static Cubling.Native;

namespace Cubling;

/// <summary>An app window in sight: where it is in screen pixels, and whether the character may stand on it.</summary>
readonly record struct AppWindow(IntPtr Handle, Rectangle Bounds, bool Standable);

/// <summary>The app windows in sight, for the character to stand on. Only where they are is read, never their titles or contents.</summary>
static class AppWindows
{
    const int MOST = 5000; // the order can change while it is walked: never go round for ever
    static readonly SizeF BODY = new(40, 110); // the character (px at 100% scale)
    const float STEP = 60; // places to look at are this far apart (px at 100% scale)

    /// <summary>Front to back, down to a window if one is given. Always-on-top windows can only hide the character: standing on one would put it above everything.</summary>
    public static List<AppWindow> Read(IntPtr until = default)
    {
        var found = new List<AppWindow>();
        var n = 0;
        for (var w = GetTopWindow(IntPtr.Zero); w != IntPtr.Zero && w != until && n++ < MOST; w = GetWindow(w, GW_HWNDNEXT))
        {
            if (!IsWindowVisible(w) || IsIconic(w)) continue;
            var style = GetWindowLongPtr(w, GWL_EXSTYLE);
            // Tool windows are the desktop, the taskbar, palettes and overlays (this app's own too); clicks go through the see-through ones.
            if ((style & (WS_EX_TOOLWINDOW | WS_EX_TRANSPARENT)) != 0) continue;
            if (DwmGetWindowAttribute(w, DWMWA_CLOAKED, out int cloaked, sizeof(int)) != 0 || cloaked != 0) continue; // on another desktop, or a suspended app
            if (DwmGetWindowAttribute(w, DWMWA_EXTENDED_FRAME_BOUNDS, out RECT r, 4 * sizeof(int)) != 0) continue; // as seen, without the resize borders
            if (r.Right > r.Left && r.Bottom > r.Top)
                found.Add(new(w, Rectangle.FromLTRB(r.Left, r.Top, r.Right, r.Bottom), (style & WS_EX_TOPMOST) == 0));
        }
        return found;
    }

    /// <summary>
    /// How much of this area these windows leave in sight, 0 to 1: the share of places for the character that none of them touches.
    /// The character is drawn this many times bigger (the display scale). Plain loops: this runs four times a second over a
    /// thousand places, and what a query leaves behind at each adds up to tens of MB before it is cleared.
    /// </summary>
    public static double InSight(Rectangle area, List<AppWindow> windows, float scale)
    {
        int all = 0, clear = 0;
        var body = Size.Ceiling(BODY * scale);
        var step = (int)Math.Ceiling(STEP * scale);
        for (var y = area.Top; y + body.Height <= area.Bottom; y += step)
            for (var x = area.Left; x + body.Width <= area.Right; x += step)
            {
                all++;
                var place = new Rectangle(new(x, y), body);
                var hidden = false;
                foreach (var w in windows) hidden |= w.Bounds.IntersectsWith(place);
                if (!hidden) clear++;
            }
        return (double)clear / Math.Max(1, all);
    }

    /// <summary>
    /// The rearmost always-on-top window in front of all the others: the place right behind it.
    /// HWND_TOP does not do: Windows ignores it while the user is busy in another app.
    /// A full-screen app can leave always-on-top windows behind others, so this stops at the first of the others.
    /// </summary>
    public static IntPtr LastAlwaysOnTop()
    {
        var last = IntPtr.Zero;
        var n = 0;
        for (var w = GetTopWindow(IntPtr.Zero); w != IntPtr.Zero && n++ < MOST; w = GetWindow(w, GW_HWNDNEXT))
            if ((GetWindowLongPtr(w, GWL_EXSTYLE) & WS_EX_TOPMOST) != 0) last = w;
            else if (IsWindowVisible(w)) break;
        return last;
    }
}
