param(
 [Parameter(Mandatory)][string]$Install,
 [Parameter(Mandatory)][string]$AppRoot,
 [Parameter(Mandatory)][string]$Samples,
 [Parameter(Mandatory)][string]$Directory,
 [string]$Cases='missing,all,inactive,direct,reader,new,first,lock,large,mixed,safety-mixed,safety-child,safety-resume,safety-close,safety-many,safety-race,safety-low,safety-cap,life'
)
$ErrorActionPreference='Stop'
$env:UNI_ROOT=(New-Item -ItemType Directory $Directory).FullName
$env:UNI_APP=(Resolve-Path -LiteralPath $AppRoot).Path
$env:SAMPLES=(Resolve-Path -LiteralPath $Samples).Path
$bin="$Install/_mdtex_internal/release-1.0.0/node_modules/electron/dist/electron.exe"
$failures=@()
foreach($mode in $Cases.Split(',')){
 $env:MODE=$mode
 $p=Start-Process -WindowStyle Hidden -FilePath $bin -ArgumentList ('"'+$PSScriptRoot+'/reader-regression.cjs"') -WorkingDirectory $Directory -PassThru
 if(!$p.WaitForExit(75000)){throw "Timeout in $mode"}
 $log=Get-ChildItem "$Directory/session-*/run.log"|Sort-Object LastWriteTime -Descending|Select-Object -First 1
 if($p.ExitCode -or !(Select-String -LiteralPath $log.FullName -SimpleMatch 'ALL PASS')){
  $failures+=$mode
  "FAIL $mode"
  Get-Content $log.FullName -Tail 10
 }else{"PASS $mode"}
}
if($failures.Count){throw "Failed $failures"}

