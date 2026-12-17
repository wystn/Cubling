using System.Windows.Automation;
using static Cubling.Native;

namespace Cubling;

/// <summary>Where the desktop icons are, read through UI Automation, so the character's props are not drawn over them.</summary>
static class DesktopIcons
{
    /// <summary>
    /// Icon rectangles (icon and label) in screen pixels: empty when the icons are hidden, null when the icon list
    /// is not found. UI Automation can also throw when Explorer is busy or restarting.
    /// </summary>
    public static Rectangle[]? Read()
    {
        var view = FindWindowEx(FindIconsHost(), IntPtr.Zero, "SHELLDLL_DefView", null);
        var list = view == IntPtr.Zero ? IntPtr.Zero : FindWindowEx(view, IntPtr.Zero, "SysListView32", null);
        if (list == IntPtr.Zero) return null;
        if (!IsWindowVisible(list)) return [];
        return AutomationElement.FromHandle(list).FindAll(TreeScope.Children, Condition.TrueCondition)
            .Cast<AutomationElement>()
            .Select(e => e.Current.BoundingRectangle)
            .Where(r => !r.IsEmpty && r.Width > 0 && r.Height > 0)
            .Select(r => new Rectangle((int)r.X, (int)r.Y, (int)Math.Ceiling(r.Width), (int)Math.Ceiling(r.Height)))
            .ToArray();
    }
}
