# Acceptance in a separate SketchUp process on blank fixtures. Never touches other SketchUp windows.
# run_native.ps1 -Extension <extension folder> -Recipe <final.json> -Out <new folder>
param([Parameter(Mandatory)]$Extension,[Parameter(Mandatory)]$Recipe,[Parameter(Mandatory)]$Out,[int]$Seconds=100)
$ErrorActionPreference='Stop'
$here=$PSScriptRoot; $main=(git -C $here worktree list --porcelain | Select-Object -First 1) -replace '^worktree ',''
if(Test-Path $Out){throw "exists: $Out"}
$d=(New-Item -ItemType Directory $Out).FullName
Copy-Item "$main\outputs\product-4\native-02\blank.skp","$main\outputs\product-4\native-02\other.skp" $d
Copy-Item "$here\isolated_review.rb" "$d\review.rb"; Copy-Item "$here\send_recipe.rb" "$d\product_scene.rb"
Copy-Item $Recipe "$d\recipe.json"; Set-Content "$d\product.json" '{}' -NoNewline
Copy-Item $Extension "$d\rbz" -Recurse
$p=Start-Process 'C:\Program Files\SketchUp\SketchUp 2025\SketchUp\SketchUp.exe' -ArgumentList '-RubyStartup',"`"$d\review.rb`"","`"$d\blank.skp`"" -PassThru
Set-Content "$d\pid.txt" $p.Id -NoNewline
$log="$d\review.jsonl"
for($i=0;$i -lt $Seconds -and -not $p.HasExited;$i++){Start-Sleep 1; if((Test-Path $log) -and (Select-String $log -Pattern '"failure"' -Quiet)){Start-Sleep 5;break}}
Get-Content $log -Encoding utf8 | ForEach-Object {$_.Substring(0,[Math]::Min(900,$_.Length))}
"pid $($p.Id) exited $($p.HasExited)"
