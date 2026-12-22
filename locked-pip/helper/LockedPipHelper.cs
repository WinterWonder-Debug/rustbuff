/*
 * Locked PiP Helper (Windows only).
 *
 * A browser extension cannot make its window click-through. This small tray-less
 * program does it with Windows styles on the Locked PiP window:
 *
 * - While another program (for example a game) is the foreground window, the PiP
 *   window gets WS_EX_TRANSPARENT | WS_EX_LAYERED | WS_EX_NOACTIVATE. The mouse
 *   then passes over it, and clicks go to the game. No hover, no clicks, no focus
 *   theft.
 * - While Chrome is the foreground window, the PiP window works normally.
 * - Ctrl+Alt+L toggles "interactive" mode, so the PiP can still be used while
 *   the game keeps focus. Press it again to lock the mouse back to the game.
 * - The helper also removes the window title bar (caption and frame), so only
 *   the video is shown. The extension adds its own close X over the video.
 * - Ctrl+Alt+Shift+L exits the helper and restores the window styles.
 *
 * The extension tells the helper the PiP window bounds over a loopback HTTP
 * request (127.0.0.1:39813). The helper matches those bounds to the topmost
 * Chrome window with the same size and position, so it never touches another
 * Chrome window.
 *
 * Build (from the locked-pip folder, on 64-bit Windows):
 *   C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe /nologo /target:winexe ^
 *     /out:helper\LockedPipHelper.exe helper\LockedPipHelper.cs
 */
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

namespace LockedPipHelper
{
    static class Program
    {
        private const int GWL_STYLE = -16;
        private const int GWL_EXSTYLE = -20;
        private const long WS_CAPTION = 0x00C00000L;
        private const long WS_THICKFRAME = 0x00040000L;
        private const long WS_SYSMENU = 0x00080000L;
        private const long WS_MINIMIZEBOX = 0x00020000L;
        private const long WS_MAXIMIZEBOX = 0x00010000L;
        private const long FRAME_BITS = WS_CAPTION | WS_THICKFRAME | WS_SYSMENU | WS_MINIMIZEBOX | WS_MAXIMIZEBOX;
        private const uint SWP_NOSIZE = 0x0001;
        private const uint SWP_NOMOVE = 0x0002;
        private const uint SWP_NOZORDER = 0x0004;
        private const uint SWP_NOACTIVATE = 0x0010;
        private const uint SWP_FRAMECHANGED = 0x0020;
        private const long WS_EX_TOPMOST = 0x00000008L;
        private const long WS_EX_TRANSPARENT = 0x00000020L;
        private const long WS_EX_LAYERED = 0x00080000L;
        private const long WS_EX_NOACTIVATE = 0x08000000L;
        private const long PASS_THROUGH_BITS = WS_EX_TRANSPARENT | WS_EX_LAYERED | WS_EX_NOACTIVATE;
        private const uint LWA_ALPHA = 0x00000002;

        private const uint MOD_ALT = 0x0001;
        private const uint MOD_CONTROL = 0x0002;
        private const uint MOD_SHIFT = 0x0004;
        private const uint MOD_NOREPEAT = 0x4000;
        private const int HOTKEY_TOGGLE = 1;
        private const int HOTKEY_EXIT = 2;
        private const uint VK_L = 0x4C;
        private const int VK_MENU = 0x12;

        private const string HELPER_VERSION = "1.0.0";
        private const int HELPER_PORT = 39813;
        // Chrome's PiP title bar height in DIPs, used when the extension has
        // not sent the exact inner size yet.
        private const double DEFAULT_TITLE_BAR_DIP = 34.0;
        private const double CORNER_RADIUS_DIP = 17.0;
        private const int DWMWA_WINDOW_CORNER_PREFERENCE = 33;
        private const int DWMWA_BORDER_COLOR = 34;
        private const int DWMWA_SYSTEMBACKDROP_TYPE = 38;
        private const int DWMWA_COLOR_NONE = 0;
        private const int DWMWA_COLOR_DEFAULT = -1;
        private const int DWMSBT_NONE = 1;
        private const int DWMWCP_DONOTROUND = 1;
        private const uint TIMER_ID = 1;
        private const uint POLL_MS = 40;
        private const uint EVENT_SYSTEM_FOREGROUND = 0x0003;
        private const uint WINEVENT_OUTOFCONTEXT = 0x0000;
        private const uint WINEVENT_SKIPOWNPROCESS = 0x0002;
        private const int WM_TIMER = 0x0113;
        private const int WM_HOTKEY = 0x0312;
        private const double MATCH_TOLERANCE = 12.0;

        private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
        private delegate void WinEventProc(IntPtr hWinEventHook, uint eventType, IntPtr hwnd,
            int idObject, int idChild, uint idEventThread, uint ms);

        [StructLayout(LayoutKind.Sequential)]
        private struct MSG
        {
            public IntPtr hwnd;
            public uint message;
            public UIntPtr wParam;
            public IntPtr lParam;
            public uint time;
            public int ptX;
            public int ptY;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct RECT
        {
            public int Left;
            public int Top;
            public int Right;
            public int Bottom;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct POINT
        {
            public int X;
            public int Y;
        }

        [DllImport("user32.dll")]
        private static extern bool EnumWindows(EnumWindowsProc callback, IntPtr lParam);
        [DllImport("user32.dll")]
        private static extern bool IsWindowVisible(IntPtr hWnd);
        [DllImport("user32.dll")]
        private static extern bool IsWindow(IntPtr hWnd);
        [DllImport("user32.dll")]
        private static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
        [DllImport("user32.dll")]
        private static extern bool GetClientRect(IntPtr hWnd, out RECT rect);
        [DllImport("user32.dll")]
        private static extern bool ClientToScreen(IntPtr hWnd, ref POINT point);
        [DllImport("user32.dll")]
        private static extern int SetWindowRgn(IntPtr hWnd, IntPtr region, bool redraw);
        [DllImport("gdi32.dll")]
        private static extern IntPtr CreateRoundRectRgn(int left, int top, int right, int bottom, int width, int height);
        [DllImport("dwmapi.dll")]
        private static extern int DwmSetWindowAttribute(IntPtr hWnd, int attribute, ref int value, int size);
        [DllImport("dwmapi.dll")]
        private static extern int DwmGetWindowAttribute(IntPtr hWnd, int attribute, out int value, int size);
        [DllImport("gdi32.dll")]
        private static extern bool DeleteObject(IntPtr handle);
        [DllImport("user32.dll")]
        private static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll")]
        private static extern bool GetCursorPos(out POINT point);
        [DllImport("user32.dll")]
        private static extern short GetAsyncKeyState(int vKey);
        [DllImport("user32.dll")]
        private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
        [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")]
        private static extern IntPtr GetWindowLongPtr(IntPtr hWnd, int index);
        [DllImport("user32.dll")]
        private static extern bool SetWindowPos(IntPtr hWnd, IntPtr insertAfter, int x, int y, int width, int height, uint flags);
        [DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW")]
        private static extern IntPtr SetWindowLongPtr(IntPtr hWnd, int index, IntPtr value);
        [DllImport("user32.dll")]
        private static extern bool SetLayeredWindowAttributes(IntPtr hWnd, uint colorKey, byte alpha, uint flags);
        [DllImport("user32.dll")]
        private static extern uint GetDpiForWindow(IntPtr hWnd);
        [DllImport("user32.dll")]
        private static extern bool RegisterHotKey(IntPtr hWnd, int id, uint modifiers, uint vk);
        [DllImport("user32.dll")]
        private static extern bool UnregisterHotKey(IntPtr hWnd, int id);
        [DllImport("user32.dll")]
        private static extern UIntPtr SetTimer(IntPtr hWnd, UIntPtr id, uint elapse, IntPtr timerProc);
        [DllImport("user32.dll")]
        private static extern bool KillTimer(IntPtr hWnd, UIntPtr id);
        [DllImport("user32.dll")]
        private static extern int GetMessage(out MSG msg, IntPtr hWnd, uint filterMin, uint filterMax);
        [DllImport("user32.dll")]
        private static extern bool PostQuitMessage(int exitCode);
        [DllImport("user32.dll")]
        private static extern IntPtr SetWinEventHook(uint eventMin, uint eventMax, IntPtr hmodWinEventProc,
            WinEventProc lpfnWinEventProc, uint idProcess, uint idThread, uint dwFlags);
        [DllImport("user32.dll")]
        private static extern bool UnhookWinEvent(IntPtr hWinEventHook);

        private static readonly object stateLock = new object();
        private static readonly Dictionary<uint, bool> pidIsChrome = new Dictionary<uint, bool>();
        private static readonly string logPath =
            Path.Combine(Path.GetTempPath(), "locked-pip-helper.log");

        // Target PiP window state (guarded by stateLock).
        private static IntPtr targetHwnd = IntPtr.Zero;
        private static long originalExStyle = 0;
        private static long originalStyle = 0;
        private static bool frameStripped = false;
        private static bool regionApplied = false;
        private static bool backdropSaved = false;
        private static int savedBackdrop = 0;
        private static bool cornerSaved = false;
        private static int savedCorner = 0;
        private static int regionLeft = 0;
        private static int regionTop = 0;
        private static int regionWidth = 0;
        private static int regionHeight = 0;
        private static bool passThroughApplied = false;
        private static bool havePending = false;
        private static double pendingLeft = 0;
        private static double pendingTop = 0;
        private static double pendingWidth = 0;
        private static double pendingHeight = 0;
        private static bool haveInnerSize = false;
        private static double innerWidthNow = 0;
        private static double innerHeightNow = 0;
        private static bool overrideInteractive = false;
        private static bool hoverUnlocked = false;
        private static IntPtr foregroundHook = IntPtr.Zero;
        private static WinEventProc foregroundHookProc;

        private static void Log(string message)
        {
            try
            {
                string line = DateTime.Now.ToString("HH:mm:ss.fff") + " " + message + Environment.NewLine;
                File.AppendAllText(logPath, line, Encoding.UTF8);
            }
            catch
            {
                // Logging is best effort.
            }
        }

        private static bool IsChromePid(uint pid)
        {
            bool result;
            if (pidIsChrome.TryGetValue(pid, out result))
            {
                return result;
            }
            result = false;
            try
            {
                Process process = Process.GetProcessById((int)pid);
                result = string.Equals(process.ProcessName, "chrome", StringComparison.OrdinalIgnoreCase);
            }
            catch
            {
                result = false;
            }
            pidIsChrome[pid] = result;
            return result;
        }

        private static bool IsForegroundChrome()
        {
            IntPtr foreground = GetForegroundWindow();
            if (foreground == IntPtr.Zero)
            {
                return false;
            }
            uint pid;
            GetWindowThreadProcessId(foreground, out pid);
            return IsChromePid(pid);
        }

        private static double GetDpi(IntPtr hWnd)
        {
            try
            {
                uint dpi = GetDpiForWindow(hWnd);
                if (dpi > 0)
                {
                    return dpi;
                }
            }
            catch
            {
                // Older Windows: assume 96 DPI.
            }
            return 96.0;
        }

        /*
         * Find the topmost Chrome window whose DIP bounds match the PiP window
         * bounds that the extension sent. Chrome reports window bounds in DIPs;
         * Win32 reports physical pixels, so convert with the window DPI.
         */
        private static bool BoundsMatchWindow(IntPtr hWnd, double left, double top, double width, double height)
        {
            RECT rect;
            if (!GetWindowRect(hWnd, out rect))
            {
                return false;
            }
            double scale = 96.0 / GetDpi(hWnd);
            double w = (rect.Right - rect.Left) * scale;
            double h = (rect.Bottom - rect.Top) * scale;
            double x = rect.Left * scale;
            double y = rect.Top * scale;
            return Math.Abs(w - width) <= MATCH_TOLERANCE &&
                Math.Abs(h - height) <= MATCH_TOLERANCE &&
                Math.Abs(x - left) <= MATCH_TOLERANCE &&
                Math.Abs(y - top) <= MATCH_TOLERANCE;
        }

        private static IntPtr FindTargetByPendingLocked()
        {
            IntPtr bestByPlace = IntPtr.Zero;
            double bestPlaceScore = double.MaxValue;
            IntPtr bestBySize = IntPtr.Zero;
            double bestSizeScore = double.MaxValue;
            int sizeMatches = 0;

            EnumWindowsProc callback = delegate(IntPtr hWnd, IntPtr lParam)
            {
                if (!IsWindowVisible(hWnd))
                {
                    return true;
                }
                uint pid;
                GetWindowThreadProcessId(hWnd, out pid);
                if (!IsChromePid(pid))
                {
                    return true;
                }
                long ex = GetWindowLongPtr(hWnd, GWL_EXSTYLE).ToInt64();
                if ((ex & WS_EX_TOPMOST) == 0)
                {
                    return true;
                }
                RECT rect;
                if (!GetWindowRect(hWnd, out rect))
                {
                    return true;
                }

                double scale = 96.0 / GetDpi(hWnd);
                double left = rect.Left * scale;
                double top = rect.Top * scale;
                double width = (rect.Right - rect.Left) * scale;
                double height = (rect.Bottom - rect.Top) * scale;
                double diffWidth = Math.Abs(width - pendingWidth);
                double diffHeight = Math.Abs(height - pendingHeight);
                if (diffWidth > MATCH_TOLERANCE || diffHeight > MATCH_TOLERANCE)
                {
                    return true;
                }

                sizeMatches += 1;
                double sizeScore = Math.Max(diffWidth, diffHeight);
                if (sizeScore < bestSizeScore)
                {
                    bestSizeScore = sizeScore;
                    bestBySize = hWnd;
                }

                double placeScore = Math.Max(
                    Math.Max(Math.Abs(left - pendingLeft), Math.Abs(top - pendingTop)),
                    sizeScore);
                if (placeScore < bestPlaceScore)
                {
                    bestPlaceScore = placeScore;
                    bestByPlace = hWnd;
                }
                return true;
            };
            EnumWindows(callback, IntPtr.Zero);
            GC.KeepAlive(callback);

            IntPtr found = IntPtr.Zero;
            if (bestByPlace != IntPtr.Zero && bestPlaceScore <= MATCH_TOLERANCE)
            {
                found = bestByPlace;
            }
            else if (sizeMatches == 1)
            {
                // Position can differ when monitors use different scaling.
                found = bestBySize;
            }
            return found;
        }

        private static void ResolveTargetLocked()
        {
            if (targetHwnd != IntPtr.Zero)
            {
                if (IsWindow(targetHwnd))
                {
                    if (!havePending || BoundsMatchWindow(targetHwnd, pendingLeft, pendingTop, pendingWidth, pendingHeight))
                    {
                        EnsureClientRegionLocked();
                        return;
                    }
                    // The pending bounds may just be a step behind (for example
                    // during a drag resize). Only let go of the target when
                    // another topmost Chrome window matches the new bounds.
                    IntPtr other = FindTargetByPendingLocked();
                    if (other == IntPtr.Zero || other == targetHwnd)
                    {
                        EnsureClientRegionLocked();
                        return;
                    }
                    if (passThroughApplied)
                    {
                        RemovePassThrough(targetHwnd);
                        passThroughApplied = false;
                    }
                    RestoreFrame(targetHwnd);
                    Log("target window replaced");
                }
                else
                {
                    Log("target window gone");
                }
                targetHwnd = IntPtr.Zero;
                passThroughApplied = false;
                hoverUnlocked = false;
                frameStripped = false;
                regionApplied = false;
                originalExStyle = 0;
                originalStyle = 0;
            }
            if (!havePending)
            {
                TryAutoDetectLocked();
                return;
            }

            IntPtr found = FindTargetByPendingLocked();

            if (found != IntPtr.Zero)
            {
                targetHwnd = found;
                havePending = false;
                originalExStyle = 0;
                originalStyle = 0;
                passThroughApplied = false;
                frameStripped = false;
                Log("target window " + found.ToInt64());
                ApplyFrameless(found);
                EnsureClientRegionLocked();
            }
        }

        /*
         * When the extension has not sent PiP bounds (for example the helper
         * was started after the PiP window was already open), look for the
         * topmost Chrome window. Only do this when exactly one such window
         * exists; this also picks up a PiP window whose title bar was already
         * removed by an earlier helper run.
         */
        private static void TryAutoDetectLocked()
        {
            IntPtr found = IntPtr.Zero;
            int count = 0;
            EnumWindowsProc callback = delegate(IntPtr hWnd, IntPtr lParam)
            {
                if (!IsWindowVisible(hWnd))
                {
                    return true;
                }
                uint pid;
                GetWindowThreadProcessId(hWnd, out pid);
                if (!IsChromePid(pid))
                {
                    return true;
                }
                long ex = GetWindowLongPtr(hWnd, GWL_EXSTYLE).ToInt64();
                if ((ex & WS_EX_TOPMOST) == 0)
                {
                    return true;
                }
                count += 1;
                found = hWnd;
                return true;
            };
            EnumWindows(callback, IntPtr.Zero);
            GC.KeepAlive(callback);

            if (count == 1 && found != IntPtr.Zero)
            {
                targetHwnd = found;
                originalExStyle = 0;
                originalStyle = 0;
                passThroughApplied = false;
                frameStripped = false;
                Log("target window (auto) " + found.ToInt64());
                ApplyFrameless(found);
                EnsureClientRegionLocked();
            }
        }

        private static void SetPendingBounds(double left, double top, double width, double height,
            bool hasInner, double innerWidth, double innerHeight)
        {
            lock (stateLock)
            {
                pendingLeft = left;
                pendingTop = top;
                pendingWidth = width;
                pendingHeight = height;
                havePending = true;
                haveInnerSize = hasInner;
                innerWidthNow = innerWidth;
                innerHeightNow = innerHeight;
                ResolveTargetLocked();
            }
        }

        private static void ClearTarget()
        {
            lock (stateLock)
            {
                havePending = false;
                if (targetHwnd != IntPtr.Zero && IsWindow(targetHwnd))
                {
                    if (passThroughApplied)
                    {
                        RemovePassThrough(targetHwnd);
                        passThroughApplied = false;
                        Log("pass-through OFF");
                    }
                    RestoreFrame(targetHwnd);
                }
                targetHwnd = IntPtr.Zero;
                passThroughApplied = false;
                hoverUnlocked = false;
                frameStripped = false;
                regionApplied = false;
                haveInnerSize = false;
                originalExStyle = 0;
                originalStyle = 0;
                Log("target cleared");
            }
        }

        private static void ApplyFrameless(IntPtr hWnd)
        {
            long style = GetWindowLongPtr(hWnd, GWL_STYLE).ToInt64();
            // If an earlier helper run already removed the frame, the caption
            // bits are unknown. Use the normal Chrome PiP frame bits so an
            // exit can still restore a title bar.
            if ((style & WS_CAPTION) == 0)
            {
                style |= FRAME_BITS;
            }
            originalStyle = style;
            SetWindowLongPtr(hWnd, GWL_STYLE, new IntPtr(style & ~FRAME_BITS));
            SetWindowPos(hWnd, IntPtr.Zero, 0, 0, 0, 0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED);

            // Windows 11 paints a Mica/backdrop fill (and a border) over the
            // whole window rectangle, even outside the window region. Turn
            // those off so only the clipped video area is visible.
            int value;
            if (!backdropSaved && DwmGetWindowAttribute(hWnd, DWMWA_SYSTEMBACKDROP_TYPE, out value, 4) == 0)
            {
                savedBackdrop = value;
                backdropSaved = true;
            }
            if (!cornerSaved && DwmGetWindowAttribute(hWnd, DWMWA_WINDOW_CORNER_PREFERENCE, out value, 4) == 0)
            {
                savedCorner = value;
                cornerSaved = true;
            }
            ApplyDwmShape(hWnd);

            frameStripped = true;
            Log("title bar removed");
        }

        private static void ApplyDwmShape(IntPtr hWnd)
        {
            int backdrop = DWMSBT_NONE;
            DwmSetWindowAttribute(hWnd, DWMWA_SYSTEMBACKDROP_TYPE, ref backdrop, 4);
            int corner = DWMWCP_DONOTROUND;
            DwmSetWindowAttribute(hWnd, DWMWA_WINDOW_CORNER_PREFERENCE, ref corner, 4);
            int border = DWMWA_COLOR_NONE;
            DwmSetWindowAttribute(hWnd, DWMWA_BORDER_COLOR, ref border, 4);
        }

        private static void RestoreDwmShape(IntPtr hWnd)
        {
            if (backdropSaved)
            {
                int value = savedBackdrop;
                DwmSetWindowAttribute(hWnd, DWMWA_SYSTEMBACKDROP_TYPE, ref value, 4);
                backdropSaved = false;
            }
            if (cornerSaved)
            {
                int value = savedCorner;
                DwmSetWindowAttribute(hWnd, DWMWA_WINDOW_CORNER_PREFERENCE, ref value, 4);
                cornerSaved = false;
            }
            int border = DWMWA_COLOR_DEFAULT;
            DwmSetWindowAttribute(hWnd, DWMWA_BORDER_COLOR, ref border, 4);
        }

        private static void RestoreFrame(IntPtr hWnd)
        {
            if (regionApplied)
            {
                SetWindowRgn(hWnd, IntPtr.Zero, true);
                regionApplied = false;
            }
            if (!frameStripped)
            {
                return;
            }
            RestoreDwmShape(hWnd);
            long style = GetWindowLongPtr(hWnd, GWL_STYLE).ToInt64();
            long next = (style & ~FRAME_BITS) | (originalStyle & FRAME_BITS);
            SetWindowLongPtr(hWnd, GWL_STYLE, new IntPtr(next));
            SetWindowPos(hWnd, IntPtr.Zero, 0, 0, 0, 0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED);
            frameStripped = false;
            Log("title bar restored");
        }

        /*
         * Chrome draws its own PiP title bar inside the window frame, so
         * removing WS_CAPTION does not hide it. Clip the window to its client
         * area instead: the title bar is then outside the visible window and
         * cannot receive clicks. The region must follow window resizes.
         */
        private static void EnsureClientRegionLocked()
        {
            if (targetHwnd == IntPtr.Zero || !IsWindow(targetHwnd))
            {
                return;
            }
            RECT windowRect;
            RECT clientRect;
            if (!GetWindowRect(targetHwnd, out windowRect) || !GetClientRect(targetHwnd, out clientRect))
            {
                return;
            }
            POINT origin = new POINT();
            origin.X = 0;
            origin.Y = 0;
            ClientToScreen(targetHwnd, ref origin);

            int clientLeft = origin.X - windowRect.Left;
            int clientTop = origin.Y - windowRect.Top;
            int clientWidth = clientRect.Right - clientRect.Left;
            int clientHeight = clientRect.Bottom - clientRect.Top;
            if (clientWidth <= 0 || clientHeight <= 0)
            {
                return;
            }

            // Clip to just the page (video) area, so Chrome's own PiP title bar
            // at the top of the client area is not shown and cannot be clicked.
            // Prefer the exact video size from the extension; otherwise use
            // Chrome's title bar height for the current display scale.
            int titleBar = (int)Math.Round(DEFAULT_TITLE_BAR_DIP * GetDpi(targetHwnd) / 96.0);
            int left = clientLeft;
            int top = clientTop + titleBar;
            int width = clientWidth;
            int height = clientHeight - titleBar;
            if (height <= 0)
            {
                top = clientTop;
                height = clientHeight;
            }

            if (haveInnerSize)
            {
                int videoWidth = (int)Math.Round(innerWidthNow);
                int videoHeight = (int)Math.Round(innerHeightNow);
                if (videoWidth > 0 && videoHeight > 0 &&
                    videoWidth <= clientWidth && videoHeight <= clientHeight)
                {
                    left = clientLeft + (clientWidth - videoWidth) / 2;
                    top = clientTop + (clientHeight - videoHeight);
                    width = videoWidth;
                    height = videoHeight;
                }
            }

            if (regionApplied && left == regionLeft && top == regionTop &&
                width == regionWidth && height == regionHeight)
            {
                return;
            }

            // Rounded shape that matches the video's rounded corners, so no
            // page background shows in the corners.
            int radius = (int)Math.Round(CORNER_RADIUS_DIP * GetDpi(targetHwnd) / 96.0);
            if (radius < 2)
            {
                radius = 2;
            }
            IntPtr region = CreateRoundRectRgn(left, top, left + width + 1, top + height + 1, radius * 2, radius * 2);
            if (SetWindowRgn(targetHwnd, region, true) == 0)
            {
                DeleteObject(region);
                return;
            }
            regionApplied = true;
            regionLeft = left;
            regionTop = top;
            regionWidth = width;
            regionHeight = height;
        }

        private static void ApplyPassThrough(IntPtr hWnd)
        {
            long ex = GetWindowLongPtr(hWnd, GWL_EXSTYLE).ToInt64();
            originalExStyle = ex;
            long next = ex | PASS_THROUGH_BITS;
            SetWindowLongPtr(hWnd, GWL_EXSTYLE, new IntPtr(next));
            if ((ex & WS_EX_LAYERED) == 0)
            {
                // A window that just became layered needs its opacity set.
                SetLayeredWindowAttributes(hWnd, 0, 255, LWA_ALPHA);
            }
        }

        private static void RemovePassThrough(IntPtr hWnd)
        {
            long ex = GetWindowLongPtr(hWnd, GWL_EXSTYLE).ToInt64();
            long next = (ex & ~PASS_THROUGH_BITS) | (originalExStyle & PASS_THROUGH_BITS);
            SetWindowLongPtr(hWnd, GWL_EXSTYLE, new IntPtr(next));
        }

        private static void Tick()
        {
            bool wantPassThrough;
            lock (stateLock)
            {
                ResolveTargetLocked();
                if (targetHwnd == IntPtr.Zero)
                {
                    return;
                }
                long styleNow = GetWindowLongPtr(targetHwnd, GWL_STYLE).ToInt64();
                if ((styleNow & FRAME_BITS) != 0)
                {
                    // Chrome or Windows put the frame back (or a helper restart
                    // left the window without saved styles); remove it again.
                    if (!frameStripped)
                    {
                        originalStyle = styleNow;
                        frameStripped = true;
                    }
                    SetWindowLongPtr(targetHwnd, GWL_STYLE, new IntPtr(styleNow & ~FRAME_BITS));
                    SetWindowPos(targetHwnd, IntPtr.Zero, 0, 0, 0, 0,
                        SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED);
                }
                if (frameStripped)
                {
                    int backdrop = 0;
                    if (DwmGetWindowAttribute(targetHwnd, DWMWA_SYSTEMBACKDROP_TYPE, out backdrop, 4) == 0 &&
                        backdrop != DWMSBT_NONE)
                    {
                        ApplyDwmShape(targetHwnd);
                    }
                }
                EnsureClientRegionLocked();

                // Hover unlock: while another app (a game) is in front, the
                // window ignores the mouse. If the pointer is over the window
                // and Alt is pressed, let the mouse reach the window so its
                // buttons can be clicked. It locks again when the pointer
                // leaves the window.
                bool cursorOver = false;
                POINT cursor;
                RECT windowRect;
                if (GetCursorPos(out cursor) && GetWindowRect(targetHwnd, out windowRect))
                {
                    cursorOver = cursor.X >= windowRect.Left && cursor.X < windowRect.Right &&
                        cursor.Y >= windowRect.Top && cursor.Y < windowRect.Bottom;
                }
                if (!cursorOver)
                {
                    if (hoverUnlocked)
                    {
                        hoverUnlocked = false;
                        Log("hover lock");
                    }
                }
                else if (!hoverUnlocked && !overrideInteractive && !IsForegroundChrome() &&
                    (GetAsyncKeyState(VK_MENU) & 0x8000) != 0)
                {
                    hoverUnlocked = true;
                    Log("hover unlock");
                }

                wantPassThrough = !overrideInteractive && !hoverUnlocked && !IsForegroundChrome();

                if (wantPassThrough)
                {
                    if (!passThroughApplied)
                    {
                        ApplyPassThrough(targetHwnd);
                        passThroughApplied = true;
                        Log("pass-through ON");
                    }
                    else
                    {
                        long ex = GetWindowLongPtr(targetHwnd, GWL_EXSTYLE).ToInt64();
                        if ((ex & PASS_THROUGH_BITS) != PASS_THROUGH_BITS)
                        {
                            // Chrome or Windows reset the styles; put them back.
                            SetWindowLongPtr(targetHwnd, GWL_EXSTYLE, new IntPtr(ex | PASS_THROUGH_BITS));
                        }
                    }
                }
                else
                {
                    long ex = GetWindowLongPtr(targetHwnd, GWL_EXSTYLE).ToInt64();
                    if (passThroughApplied || (ex & PASS_THROUGH_BITS) != 0)
                    {
                        // Also clears pass-through bits left by an earlier helper
                        // run, so the window works again in Chrome.
                        SetWindowLongPtr(targetHwnd, GWL_EXSTYLE,
                            new IntPtr((ex & ~PASS_THROUGH_BITS) | (originalExStyle & PASS_THROUGH_BITS)));
                        passThroughApplied = false;
                        Log("pass-through OFF");
                    }
                }
            }
        }

        // ------------------------------------------------------------------
        // Loopback HTTP endpoint for the extension
        // ------------------------------------------------------------------

        private static void StartHttpServer()
        {
            Thread thread = new Thread(delegate()
            {
                try
                {
                    TcpListener listener = new TcpListener(IPAddress.Loopback, HELPER_PORT);
                    listener.Start();
                    Log("listening on 127.0.0.1:" + HELPER_PORT);
                    while (true)
                    {
                        TcpClient client = listener.AcceptTcpClient();
                        try
                        {
                            HandleClient(client);
                        }
                        catch (Exception error)
                        {
                            Log("request error " + error.Message);
                        }
                        try
                        {
                            client.Close();
                        }
                        catch
                        {
                            // Ignore close errors.
                        }
                    }
                }
                catch (Exception error)
                {
                    Log("server error " + error.Message);
                }
            });
            thread.IsBackground = true;
            thread.Start();
        }

        private static void HandleClient(TcpClient client)
        {
            NetworkStream stream = client.GetStream();
            stream.ReadTimeout = 2000;
            MemoryStream buffer = new MemoryStream();
            byte[] chunk = new byte[4096];
            int headerEnd = -1;
            int contentLength = 0;

            while (true)
            {
                int read = stream.Read(chunk, 0, chunk.Length);
                if (read <= 0)
                {
                    break;
                }
                buffer.Write(chunk, 0, read);
                byte[] data = buffer.ToArray();
                if (headerEnd < 0)
                {
                    string soFar = Encoding.ASCII.GetString(data);
                    int index = soFar.IndexOf("\r\n\r\n", StringComparison.Ordinal);
                    if (index >= 0)
                    {
                        headerEnd = index + 4;
                        Match lengthMatch = Regex.Match(soFar.Substring(0, index), @"Content-Length:\s*(\d+)", RegexOptions.IgnoreCase);
                        if (lengthMatch.Success)
                        {
                            contentLength = int.Parse(lengthMatch.Groups[1].Value, CultureInfo.InvariantCulture);
                        }
                    }
                }
                if (headerEnd >= 0 && data.Length >= headerEnd + contentLength)
                {
                    break;
                }
                if (data.Length > 65536)
                {
                    break;
                }
            }

            string request = Encoding.UTF8.GetString(buffer.ToArray());
            int headerPos = request.IndexOf("\r\n\r\n", StringComparison.Ordinal);
            if (headerPos < 0)
            {
                WriteResponse(stream, "400 Bad Request", "{\"ok\":false}");
                return;
            }
            string head = request.Substring(0, headerPos);
            string body = request.Substring(headerPos + 4);
            string firstLine = head.Split('\n')[0].Trim();

            if (firstLine.StartsWith("OPTIONS ", StringComparison.Ordinal))
            {
                WriteResponse(stream, "204 No Content", "");
                return;
            }
            if (!firstLine.StartsWith("POST /pip", StringComparison.Ordinal))
            {
                WriteResponse(stream, "404 Not Found", "{\"ok\":false}");
                return;
            }

            if (Regex.IsMatch(body, "\"clear\"\\s*:\\s*true"))
            {
                ClearTarget();
                WriteResponse(stream, "200 OK", "{\"ok\":true,\"cleared\":true}");
                return;
            }

            double left, top, width, height;
            if (!TryReadNumber(body, "left", out left) ||
                !TryReadNumber(body, "top", out top) ||
                !TryReadNumber(body, "width", out width) ||
                !TryReadNumber(body, "height", out height) ||
                width <= 0 || height <= 0)
            {
                WriteResponse(stream, "200 OK", "{\"ok\":false,\"error\":\"bad bounds\"}");
                return;
            }

            double innerWidth = 0;
            double innerHeight = 0;
            bool hasInner = TryReadNumber(body, "innerWidth", out innerWidth) &&
                TryReadNumber(body, "innerHeight", out innerHeight) &&
                innerWidth > 0 && innerHeight > 0;
            SetPendingBounds(left, top, width, height, hasInner, innerWidth, innerHeight);
            bool matched;
            lock (stateLock)
            {
                matched = targetHwnd != IntPtr.Zero;
            }
            WriteResponse(stream, "200 OK", "{\"ok\":true,\"matched\":" + (matched ? "true" : "false") + "}");
        }

        private static bool TryReadNumber(string json, string key, out double value)
        {
            value = 0;
            Match match = Regex.Match(json, "\"" + key + "\"\\s*:\\s*(-?\\d+(?:\\.\\d+)?)");
            if (!match.Success)
            {
                return false;
            }
            return double.TryParse(match.Groups[1].Value, NumberStyles.Float, CultureInfo.InvariantCulture, out value);
        }

        private static void WriteResponse(NetworkStream stream, string status, string json)
        {
            byte[] body = Encoding.UTF8.GetBytes(json);
            string headers =
                "HTTP/1.1 " + status + "\r\n" +
                "Content-Type: application/json; charset=utf-8\r\n" +
                "Access-Control-Allow-Origin: *\r\n" +
                "Access-Control-Allow-Methods: POST, OPTIONS\r\n" +
                "Access-Control-Allow-Headers: Content-Type\r\n" +
                "Access-Control-Allow-Private-Network: true\r\n" +
                "Content-Length: " + body.Length + "\r\n" +
                "Connection: close\r\n\r\n";
            byte[] head = Encoding.ASCII.GetBytes(headers);
            stream.Write(head, 0, head.Length);
            if (body.Length > 0)
            {
                stream.Write(body, 0, body.Length);
            }
            stream.Flush();
        }

        // ------------------------------------------------------------------

        private static void Main(string[] args)
        {
            bool createdNew;
            using (Mutex mutex = new Mutex(true, "Local\\LockedPipHelper", out createdNew))
            {
                if (!createdNew)
                {
                    return; // One helper is enough.
                }

                Log("helper start version " + HELPER_VERSION);
                bool toggleOk = RegisterHotKey(IntPtr.Zero, HOTKEY_TOGGLE,
                    MOD_CONTROL | MOD_ALT | MOD_NOREPEAT, VK_L);
                bool exitOk = RegisterHotKey(IntPtr.Zero, HOTKEY_EXIT,
                    MOD_CONTROL | MOD_ALT | MOD_SHIFT | MOD_NOREPEAT, VK_L);
                Log("hotkey toggle=" + toggleOk + " exit=" + exitOk);

                foregroundHookProc = delegate(IntPtr hook, uint eventType, IntPtr hwnd,
                    int idObject, int idChild, uint eventThread, uint ms)
                {
                    if (eventType == EVENT_SYSTEM_FOREGROUND)
                    {
                        Tick();
                    }
                };
                foregroundHook = SetWinEventHook(EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_FOREGROUND,
                    IntPtr.Zero, foregroundHookProc, 0, 0, WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS);

                StartHttpServer();
                SetTimer(IntPtr.Zero, new UIntPtr(TIMER_ID), POLL_MS, IntPtr.Zero);
                Tick();

                MSG msg;
                while (GetMessage(out msg, IntPtr.Zero, 0, 0) > 0)
                {
                    if (msg.message == WM_TIMER)
                    {
                        Tick();
                    }
                    else if (msg.message == WM_HOTKEY)
                    {
                        int id = unchecked((int)msg.wParam.ToUInt64());
                        if (id == HOTKEY_TOGGLE)
                        {
                            lock (stateLock)
                            {
                                overrideInteractive = !overrideInteractive;
                                Log("hotkey: interactive=" + overrideInteractive);
                            }
                            Tick();
                        }
                        else if (id == HOTKEY_EXIT)
                        {
                            Log("hotkey: exit");
                            PostQuitMessage(0);
                        }
                    }
                }

                KillTimer(IntPtr.Zero, new UIntPtr(TIMER_ID));
                if (foregroundHook != IntPtr.Zero)
                {
                    UnhookWinEvent(foregroundHook);
                    foregroundHook = IntPtr.Zero;
                }
                UnregisterHotKey(IntPtr.Zero, HOTKEY_TOGGLE);
                UnregisterHotKey(IntPtr.Zero, HOTKEY_EXIT);
                lock (stateLock)
                {
                    if (targetHwnd != IntPtr.Zero && IsWindow(targetHwnd))
                    {
                        if (passThroughApplied)
                        {
                            RemovePassThrough(targetHwnd);
                            passThroughApplied = false;
                        }
                        RestoreFrame(targetHwnd);
                    }
                }
                Log("helper stop");
            }
        }
    }
}
