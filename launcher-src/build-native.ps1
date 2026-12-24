param([Parameter(Mandatory)][string]$OutputPath)
$ErrorActionPreference='Stop'
$out=[IO.Path]::GetFullPath($OutputPath)
$tool=Split-Path (Get-Command clang.exe).Source
Push-Location $PSScriptRoot
try {
  $obj=Join-Path ([IO.Path]::GetDirectoryName($out)) 'launcher-obj'
  [void][IO.Directory]::CreateDirectory($obj)
  $formats=Get-Content -LiteralPath "$PSScriptRoot/../apps/desktop/electron/formats.json" -Raw | ConvertFrom-Json
  $lines=foreach($ext in $formats.extensions){
    if($ext -cnotmatch '^[a-z0-9]+(\.[a-z0-9]+)*$'){throw "invalid format $ext"}
    'L".'+$ext+'",'
  }
  if(!$lines){throw 'empty format list'}
  Set-Content -LiteralPath "$obj/Formats.generated.h" -Encoding ascii -Value $lines
  $res="$obj/Launcher.res.o"
  & "$tool/x86_64-w64-mingw32-windres.exe" Launcher.rc -O coff -o $res
  if($LASTEXITCODE){throw 'resource build failed'}
  & "$tool/clang.exe" -target x86_64-w64-mingw32 -O2 -municode -mwindows -I $obj '-Wl,--no-insert-timestamp' -s Launcher.c $res -lshell32 -o $out
  if($LASTEXITCODE){throw 'launcher build failed'}
}finally {Pop-Location}
