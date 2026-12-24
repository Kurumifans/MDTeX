#requires -Version 7.0
# Give each process an isolated profile. Samples is the data directory produced by
# Measure-Startup.ps1. Add huge.txt there for the optional ~100 MiB benchmark.
param(
  [Parameter(Mandatory)][string]$Install,
  [Parameter(Mandatory)][string]$Samples,
  [Parameter(Mandatory)][string]$Scratch,
  [ValidateRange(1,30)][int]$Rounds=5,
  [string]$AppRoot
)
$ErrorActionPreference='Stop'
$release=Join-Path $Install '_mdtex_internal/release-1.0.0'
$electron=(Resolve-Path "$release/node_modules/electron/dist/electron.exe").Path
$dir=(New-Item -ItemType Directory -Path (Join-Path $Scratch ("prefetch-"+[guid]::NewGuid()))).FullName
$probe=Join-Path $PSScriptRoot 'prefetch-probe.cjs'
$env:UNI_APP=if($AppRoot){(Resolve-Path $AppRoot).Path}else{$release}
$env:UNI_ROOT=$dir
$env:SAMPLES=(Resolve-Path $Samples).Path
$env:RESULT=Join-Path $dir 'timings.jsonl'
Write-Output $env:RESULT
$modes=@('mix','big','input','hover')
if(Test-Path "$Samples/huge.txt"){$modes+=@('huge')}
foreach($round in 1..$Rounds){
  foreach($mode in $modes){
    $env:MODE=$mode
    $p=Start-Process -WindowStyle Hidden -FilePath $electron -ArgumentList ('"'+$probe+'"') -WorkingDirectory $dir -PassThru
    if(!$p.WaitForExit(35000)){throw "Timeout in $mode. See $dir"}
    if($p.ExitCode){
      Get-Content (Get-ChildItem "$dir/session-*/run.log"|Sort-Object LastWriteTime -Descending|Select-Object -First 1).FullName -Tail 12
      throw "Probe failed in $mode"
    }
  }
}
$rows=Get-Content $env:RESULT|ConvertFrom-Json
if($rows.Count -ne $Rounds*$modes.Count){throw 'Incomplete benchmark'}
$rows|Select-Object mode,views,initial,before,after,prepared,now.tex,now.md,paper.docx,book.epub,big.txt,huge.txt,full|Format-Table

