#requires -Version 7.4
param(
  [Parameter(Mandatory)] [string] $Benchmark,
  [Parameter(Mandatory)] [string] $Scratch,
  [switch] $SkipDesktop
)
$ErrorActionPreference='Stop'
$Benchmark=(Resolve-Path -LiteralPath $Benchmark).Path
$repo=Split-Path $PSScriptRoot
$run=[guid]::NewGuid().ToString('N')
$out=Join-Path $repo "output/native-tex/$run"
$test=Join-Path $Scratch $run
New-Item -ItemType Directory -Path $out,$test|Out-Null
Write-Output $out
function Invoke-Check([string]$log,[scriptblock]$command) {
  & $command *> "$out/$log.log"
  if($LASTEXITCODE){throw "$log failed, see $out/$log.log"}
}
function Invoke-DesktopCheck([string]$key,[string]$entry,[bool]$measure){
  $env:MDTEX_TEST_ROOT=Join-Path $test $key
  $env:MDTEX_PROBE_FILE=$entry
  $env:MDTEX_MEASURE=if($measure){'1'}else{'0'}
  cscript.exe //B //Nologo Start-Native.vbs /probe
  $rc=$LASTEXITCODE
  $profile=(Get-ChildItem $env:MDTEX_TEST_ROOT -Directory -Filter 'probe-*'|Select-Object -First 1).FullName
  Copy-Item -LiteralPath "$profile/events.log" -Destination "$out/$key.log"
  if($rc -or !(Select-String -SimpleMatch -Path "$out/$key.log" -Pattern "renderer $build")){throw "$key failed"}
  if($measure){Copy-Item -LiteralPath "$profile/measurement.json" -Destination "$out/$key.json"}
  Write-Output "$key pass"
}
Push-Location $repo
try{
  $env:MDTEX_OS_IME='0'
  Invoke-Check build {npm run build}
  $build=(Get-FileHash apps/desktop/dist/native.html).Hash.Substring(0,12).ToLowerInvariant()
  "renderer $build" |Set-Content "$out/build-id.txt"
  Invoke-Check lint {npm run lint}
  Invoke-Check tests {npm run test --workspace @mdtex/desktop}
  Invoke-Check scoring {node --test scripts/benchmark/scoring.test.mjs}
  Push-Location apps/desktop
  try{
    Invoke-Check audit {node tests/native-audit.mjs $Benchmark "$out/audit.json"}
    Invoke-Check supplemental {node tests/native-audit.mjs $Benchmark "$out/supplemental.json" --supplements}
    Invoke-Check corpus {node tests/native-corpus.mjs "$Benchmark/corpus/papers" "$out/corpus.json"}
  }finally{Pop-Location}
  $rows=Get-Content "$out/audit.json" -Raw|ConvertFrom-Json
  $extra=Get-Content "$out/supplemental.json" -Raw|ConvertFrom-Json
  if($rows.Count -ne 48 -or $extra.Count -ne 3 -or @($rows+$extra|Where-Object {$_.error}).Count -gt 0 -or (Get-Content "$out/corpus.json" -Raw|ConvertFrom-Json).Count -ne 144){throw 'incomplete audit'}
  if(!$SkipDesktop){
    Invoke-DesktopCheck session '' $false
    foreach($id in '2211.11538','2203.01275','2407.09256','2207.12826','2311.18412','2207.03512','2211.09653','2211.15679','2211.05908','2211.12518','2211.07130','2103.11489'){
      $entry=($rows|Where-Object id -eq $id).entry
      Invoke-DesktopCheck $id "$Benchmark/corpus/papers/$id/source/$entry" $false
    }
    foreach($r in 1..3){
      foreach($id in '2211.11538','2407.09256'){
        Invoke-DesktopCheck "$id-$r" "$Benchmark/corpus/papers/$id/source/main.tex" $true
      }
    }
  }
  if(!$SkipDesktop){Invoke-Check summary {node scripts/native-results.mjs $out}}
  Write-Output 'Evidence collected. Review semantic fallbacks and timings before making an acceptance decision.'
}finally{
  Pop-Location
}

