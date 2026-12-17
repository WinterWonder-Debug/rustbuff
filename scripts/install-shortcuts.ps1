param([switch]$Remove)
# Adds (or removes) Desktop and Start Menu shortcuts for both apps.
$root = Split-Path -Parent $PSScriptRoot
$icon = Join-Path $root "rustbuff\icons\icon.ico"
$apps = @(
    @{ Name = "Rustbuff"; Target = Join-Path $root "rustbuff\target\release\rustbuff.exe" },
    # The AppUserModelID lets Windows show toasts as "Rustbuff CLI" with its icon.
    @{ Name = "Rustbuff CLI"; Target = Join-Path $root "target\release\rustbuff-cli-launcher.exe"; AppId = "Rustbuff.CLI" }
)
$desktop = [Environment]::GetFolderPath("Desktop")
$programs = [Environment]::GetFolderPath("Programs")
$startMenu = Join-Path $programs "Rustbuff"
if (-not $Remove) {
    New-Item -ItemType Directory -Force -Path $startMenu | Out-Null
}

if (-not $Remove) {
    Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using System.Text;
public static class ShortcutAumid {
    [ComImport, Guid("00021401-0000-0000-C000-000000000046")]
    private class ShellLink { }
    [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("000214F9-0000-0000-C000-000000000046")]
    private interface IShellLinkW {
        void GetPath([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszFile, int cchMaxPath, IntPtr pfd, int fFlags);
        void GetIDList(out IntPtr ppidl);
        void SetIDList(IntPtr pidl);
        void GetDescription([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszName, int cchMaxName);
        void SetDescription([MarshalAs(UnmanagedType.LPWStr)] string pszName);
        void GetWorkingDirectory([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszDir, int cchMaxPath);
        void SetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)] string pszDir);
        void GetArguments([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszArgs, int cchMaxPath);
        void SetArguments([MarshalAs(UnmanagedType.LPWStr)] string pszArgs);
        void GetHotkey(out short pwHotkey);
        void SetHotkey(short wHotkey);
        void GetShowCmd(out int piShowCmd);
        void SetShowCmd(int iShowCmd);
        void GetIconLocation([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszIconPath, int cchIconPath, out int piIcon);
        void SetIconLocation([MarshalAs(UnmanagedType.LPWStr)] string pszIconPath, int iIcon);
        void SetRelativePath([MarshalAs(UnmanagedType.LPWStr)] string pszPathRel, int dwReserved);
        void Resolve(IntPtr hwnd, int fFlags);
        void SetPath([MarshalAs(UnmanagedType.LPWStr)] string pszFile);
    }
    [StructLayout(LayoutKind.Sequential)]
    private struct PROPERTYKEY { public Guid fmtid; public uint pid; }
    [StructLayout(LayoutKind.Sequential)]
    private struct PROPVARIANT { public ushort vt; public ushort r1, r2, r3; public IntPtr p; public IntPtr p2; }
    [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99")]
    private interface IPropertyStore {
        void GetCount(out uint cProps);
        void GetAt(uint iProp, out PROPERTYKEY pkey);
        void GetValue(ref PROPERTYKEY key, out PROPVARIANT pv);
        void SetValue(ref PROPERTYKEY key, ref PROPVARIANT pv);
        void Commit();
    }
    public static void Set(string lnkPath, string appId) {
        var link = (IShellLinkW)new ShellLink();
        ((IPersistFile)link).Load(lnkPath, 2);
        var store = (IPropertyStore)link;
        var key = new PROPERTYKEY { fmtid = new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3"), pid = 5 };
        var pv = new PROPVARIANT { vt = 31, p = Marshal.StringToCoTaskMemUni(appId) };
        try {
            store.SetValue(ref key, ref pv);
            store.Commit();
        } finally {
            Marshal.FreeCoTaskMem(pv.p);
        }
        ((IPersistFile)link).Save(lnkPath, true);
    }
}
"@
}

$shell = New-Object -ComObject WScript.Shell
foreach ($app in $apps) {
    foreach ($dir in @($desktop, $startMenu)) {
        $lnkPath = Join-Path $dir ($app.Name + ".lnk")
        if ($Remove) {
            if (Test-Path $lnkPath) { Remove-Item $lnkPath -Force; Write-Output "removed $lnkPath" }
            continue
        }
        if (-not (Test-Path $app.Target)) {
            Write-Output "missing $($app.Target) - build the release exe first"
            continue
        }
        $lnk = $shell.CreateShortcut($lnkPath)
        $lnk.TargetPath = $app.Target
        $lnk.WorkingDirectory = $root
        $lnk.IconLocation = $icon
        $lnk.Description = $app.Name
        $lnk.Save()
        if ($app.AppId) {
            [ShortcutAumid]::Set($lnkPath, $app.AppId)
        }
        Write-Output "created $lnkPath -> $($app.Target)"
    }
}
if ($Remove) {
    if ((Test-Path $startMenu) -and -not (Get-ChildItem $startMenu -ErrorAction SilentlyContinue)) {
        Remove-Item $startMenu -Force
    }
}
