param([string]$Install,[string]$AppRoot,[string]$Samples,[string]$Directory,[string]$Cases='single,mix,six,many,big,huge,input,hover',[int]$Rounds=3)
$ErrorActionPreference='Stop'
$release="$Install/_mdtex_internal/release-1.0.0"
$env:UNI_ROOT=(New-Item -ItemType Directory $Directory).FullName
$env:MEMDIR=$env:UNI_ROOT
$env:UNI_APP=$AppRoot;$env:SAMPLES=$Samples;$env:RESULT="$Directory/runs.jsonl"
$probe="$PSScriptRoot/prefetch-probe.cjs"
$null=Get-CimInstance Win32_PerfRawData_PerfProc_Process -Filter "Name LIKE 'electron%'"
foreach($i in 1..$Rounds){
 foreach($mode in $Cases.Split(',')){
 $env:MODE=$mode
 $p=Start-Process -FilePath "$release/node_modules/electron/dist/electron.exe" -ArgumentList ('"'+$probe+'"') -WindowStyle Hidden -WorkingDirectory $Directory -PassThru
 foreach($phase in 'idle','used'){
  $mark="$Directory/$($p.Id)-$phase"
  for($j=0;$j -lt 1250 -and !$p.HasExited -and !(Test-Path "$mark.request");$j++){Start-Sleep -Milliseconds 20}
  if($p.HasExited -or !(Test-Path "$mark.request")){Get-Content (Get-ChildItem "$Directory/session-*/run.log"|Sort-Object LastWriteTime -Descending|Select-Object -First 1).FullName -Tail 10;throw "Missing $mode $phase"}
  $rows=@(Get-CimInstance Win32_PerfRawData_PerfProc_Process -Filter "Name LIKE 'electron%'"|Where-Object {$_.IDProcess -eq $p.Id -or $_.CreatingProcessID -eq $p.Id})
  if($rows.Count -lt 4){throw "Missing process"}
  @{processes=$rows.Count;ws=[Math]::Round(($rows.WorkingSet|Measure-Object -Sum).Sum/1MB,1);pws=[Math]::Round(($rows.WorkingSetPrivate|Measure-Object -Sum).Sum/1MB,1);commit=[Math]::Round(($rows.PrivateBytes|Measure-Object -Sum).Sum/1MB,1);detail=(($rows|Sort-Object ElapsedTime|ForEach-Object {[Math]::Round($_.WorkingSetPrivate/1MB,1)}) -join ',')}|ConvertTo-Json -Compress|Set-Content "$mark.json"
  New-Item "$mark.ready" -ItemType File|Out-Null
 }
 if(!$p.WaitForExit(15000) -or $p.ExitCode){throw "Failed $mode"}
 Get-Content $env:RESULT -Tail 1
 }
}
