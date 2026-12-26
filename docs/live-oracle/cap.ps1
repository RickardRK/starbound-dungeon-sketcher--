param([string]$Out = 'G:\starbound workshop dsh\tools\starbound_dungeon_editor\docs\live-oracle\screen.png', [long]$HwndValue = 7604754)
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System; using System.Runtime.InteropServices;
public class WinCap {
 [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr hwnd, IntPtr hdcBlt, uint nFlags);
 [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
 public struct RECT { public int Left, Top, Right, Bottom; }
}
"@
$h=[IntPtr]$HwndValue
$r=New-Object WinCap+RECT
[WinCap]::GetWindowRect($h,[ref]$r) | Out-Null
$w=$r.Right-$r.Left; $hh=$r.Bottom-$r.Top; if($w -le 0 -or $hh -le 0){ throw 'window has no rect' }
$bmp=New-Object System.Drawing.Bitmap $w,$hh
$g=[System.Drawing.Graphics]::FromImage($bmp); $hdc=$g.GetHdc()
$ok=[WinCap]::PrintWindow($h,$hdc,2); $g.ReleaseHdc($hdc); $g.Dispose()
$bmp.Save($Out,[System.Drawing.Imaging.ImageFormat]::Png); $bmp.Dispose()
"captured $Out ${w}x${hh} ok=$ok"
