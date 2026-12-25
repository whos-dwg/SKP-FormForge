# One offline V-Ray still of a delivered chair, in a separate SketchUp on a copy of the SKP, then
# vray.exe without a window. Uses the licence already active on this machine: it never signs in,
# accepts nothing and stops its own SketchUp if such a window shows. Usage: vray_render.ps1 Calicut|Morton
param([Parameter(Mandatory)][ValidateSet('Calicut','Morton')]$Case)
$ErrorActionPreference='Stop'
$root=(git rev-parse --show-toplevel)
$d="$root/outputs/product-7/final/vray/$Case"
if(Test-Path $d){throw "exists $d"}
New-Item -ItemType Directory $d | Out-Null
Copy-Item "$root/outputs/product-7/final/native/$Case/result.skp" "$d/chair.skp"
Copy-Item "$PSScriptRoot/vray_export.rb" "$d/export.rb"
$cams=Get-Content "$root/outputs/product-7/final/$Case/cameras.json" -Raw | ConvertFrom-Json
$view=if($Case -eq 'Morton'){'reverse'}else{'angle'}
@{camera=$cams.cameras.$view;scale=$cams.scale} | ConvertTo-Json | Set-Content "$d/camera.json"
$p=Start-Process 'C:\Program Files\SketchUp\SketchUp 2025\SketchUp\SketchUp.exe' -ArgumentList '-RubyStartup',"`"$d/export.rb`"","`"$d/chair.skp`"" -PassThru
Set-Content "$d/pid.txt" $p.Id -NoNewline
Add-Type @'
using System;using System.Text;using System.Collections.Generic;using System.Runtime.InteropServices;
public static class Win{
 delegate bool P(IntPtr h,IntPtr l);
 [DllImport("user32.dll")]static extern bool EnumWindows(P p,IntPtr l);
 [DllImport("user32.dll")]static extern uint GetWindowThreadProcessId(IntPtr h,out uint id);
 [DllImport("user32.dll")]static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)]static extern int GetWindowText(IntPtr h,StringBuilder s,int n);
 delegate bool C(IntPtr h,IntPtr l);
 [DllImport("user32.dll")]static extern bool EnumChildWindows(IntPtr h,C p,IntPtr l);
 public static string Text(uint pid,string title){var r=new StringBuilder();EnumWindows((h,l)=>{uint id;GetWindowThreadProcessId(h,out id);if(id==pid){var s=new StringBuilder(256);GetWindowText(h,s,256);if(s.ToString()==title)EnumChildWindows(h,(c,m)=>{var t=new StringBuilder(2000);GetWindowText(c,t,2000);if(t.Length>0)r.Append(t.ToString()+" | ");return true;},IntPtr.Zero);}return true;},IntPtr.Zero);return r.ToString();}
 public static List<string> Of(uint pid){var r=new List<string>();EnumWindows((h,l)=>{uint id;GetWindowThreadProcessId(h,out id);if(id==pid&&IsWindowVisible(h)){var s=new StringBuilder(256);GetWindowText(h,s,256);if(s.Length>0)r.Add(s.ToString());}return true;},IntPtr.Zero);return r;}
}
'@
$seen=@{}
for($i=0;$i -lt 180 -and -not $p.HasExited;$i++){
  Start-Sleep 1
  foreach($t in [Win]::Of($p.Id)){ if(-not $seen[$t]){$seen[$t]=$i; "window[$i s]: $t"; if($t -match '錯誤'){"  text: "+[Win]::Text($p.Id,$t)}}
    if($t -match '(?i)login|sign in|licen|agreement|terms|update|登入|授權|條款|更新'){ "BLOCKED by window: $t"; Stop-Process -Id $p.Id -Force } }
}
if(-not $p.HasExited){"timeout, stopping own pid $($p.Id)"; Stop-Process -Id $p.Id -Force}
if(Test-Path "$d/export.jsonl"){Get-Content "$d/export.jsonl" -Encoding utf8}
"pid $($p.Id) exited $($p.HasExited)"
if(-not (Test-Path "$d/chair.vrscene")){throw 'no scene exported'}
$d=(Resolve-Path "$root/outputs/product-7/final/vray/$Case").Path
$v='C:\Program Files\Chaos\V-Ray\V-Ray for SketchUp\extension\vray\bin\vray.exe'
$p=Start-Process $v -ArgumentList "-sceneFile=`"$d\chair.vrscene`"","-imgFile=`"$d\vray.png`"","-imgWidth=1200","-imgHeight=1200","-display=0","-autoClose=1" -PassThru -WindowStyle Hidden -RedirectStandardOutput "$d\vray.log" -RedirectStandardError "$d\vray.err"
if(-not $p.WaitForExit(600000)){Stop-Process -Id $p.Id -Force; 'timeout'}
"exit $($p.ExitCode)"; Get-Content "$d\vray.log" | Select-String -Pattern 'Frame took|error\(s\)' | ForEach-Object Line
