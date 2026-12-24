#requires -Version 7.0
# Copy the installed binaries into a new sandbox and instrument its entry point only.
param(
 [Parameter(Mandatory)][string]$Install,
 [Parameter(Mandatory)][string]$Scratch,
 [Parameter(Mandatory)][string]$EditableDocx,
 [Parameter(Mandatory)][string]$Epub,
 [ValidateRange(1,30)][int]$Rounds=5
)
$ErrorActionPreference='Stop'
$base=(Resolve-Path -LiteralPath $Install).Path
$release="$base/_mdtex_internal/release-1.0.0"
$prod="$release/apps/desktop"
if(Get-Process electron -ErrorAction SilentlyContinue|Where-Object {$_.Path -like "$base*"}){
 throw 'Close MDTeX before measuring cold starts'
}
$lean=(New-Item -ItemType Directory -Path (Join-Path $Scratch ("startup-"+[guid]::NewGuid()))).FullName
Write-Host $lean
$stage="$lean/launch";$mini="$stage/_mdtex_internal/release-1.0.0";$appdir="$mini/apps/desktop";$null=New-Item -Force -ItemType Directory "$appdir/electron","$lean/data";if(!(Test-Path "$mini/node_modules")){Copy-Item "$release/node_modules" "$mini" -Recurse;Copy-Item "$prod/package.json" "$appdir"}
Copy-Item "$prod/electron/*.cjs" "$appdir/electron" -Force
Copy-Item "$prod/dist" "$appdir" -Recurse -Force

Copy-Item "$PSScriptRoot/startup-probe.cjs" "$appdir/electron/bench.cjs"
$entry=Get-Content "$prod/electron/entry.cjs" -Raw
"require('./bench.cjs')`n$entry"|Set-Content "$appdir/electron/entry.cjs"
Copy-Item "$base/MDTeX.exe" "$stage/MDTeX.exe" -Force;
$folder="$lean/data"
[IO.File]::WriteAllText("$folder/now.md","MDTEXCOLD **Markdown**`r`n`r`n"+("这是一篇测试文稿，正文包括公式 $"+'x^2+y^2'+"$ 和 **粗体**。`r`n`r`n")*42)
[IO.File]::WriteAllText("$folder/now.tex","\documentclass{article}`r`n\begin{document}`r`nMDTEXCOLD`r`n"+("\section{Test section} This is text with a formula $"+'x^2+y^2'+"$.`r`n`r`n")*42+"\end{document}")
[IO.File]::WriteAllText("$folder/now.txt","MDTEXCOLD`r`n"+("这是一篇测试文稿，含中文、English 和标点符号。`r`n")*47)

$line=('这是一个用于测试冷启动速度的段落。'+('abcdefgh '*8)+"`r`n");$data=$line*[int][math]::Floor(8MB/[Text.Encoding]::UTF8.GetByteCount($line))
[IO.File]::WriteAllText("$folder/big.txt","MDTEXCOLD`r`n"+$data);foreach($i in 1..100){$f="$folder/sleep-$i.txt";if(!(Test-Path $f)){New-Item -ItemType HardLink -Path $f -Target "$folder/big.txt"|Out-Null}}

Copy-Item -LiteralPath $EditableDocx -Destination "$folder/paper.docx"
Copy-Item -LiteralPath $Epub -Destination "$folder/book.epub"
$names='now.txt','now.md','now.tex','paper.docx','book.epub','big.txt'
$jobs=for($k=0;$k -lt $Rounds;$k++){
 foreach($j in 0..2){
  foreach($f in 0..5){
    [string]@(0,10,100)[($k+$j+$f)%3]+':'+$names[($f+$k)%6]
  }
 }
}
& {
param($jobs,$tag)
$stage="$lean/launch";$folder="$lean/data";$files=@(foreach($i in 1..100){[IO.Path]::GetFullPath("$folder/sleep-$i.txt")})
foreach($job in $jobs.Split(',')){
 $n,$name=$job.Split(':');$n=[int]$n
 $dir=New-Item -ItemType Directory (Join-Path $lean ($tag+'-'+[guid]::NewGuid().ToString()))
 $profile="$lean/shared"
 $env:TEST_DIR=$profile;$env:TEST_LOG=$dir.FullName;$env:COUNT="$n";$env:TARGET=$name;New-Item -ItemType Directory -Force "$profile/MDTeX"|Out-Null
 $lst=@($files|Select-Object -First $n)
 @{enabled=$true;files=$lst;active=$lst[0]}|ConvertTo-Json|Set-Content "$profile/MDTeX/workspace-session.json"
 $env:START=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
 $p=Start-Process -WindowStyle Hidden -FilePath "$stage/MDTeX.exe" -ArgumentList ('"'+$folder+'/'+$name+'"') -WorkingDirectory $stage -PassThru
 for($t=0;$t -lt 480 -and !(Test-Path "$dir/timing.json");$t++){Start-Sleep -Milliseconds 50}
 if(!(Test-Path "$dir/timing.json")){throw "test launcher timeout"}
 Start-Sleep -Milliseconds 180;Get-Content "$dir/timing.json"
 for($t=0;$t -lt 80 -and (Get-Process electron -ErrorAction SilentlyContinue|Where-Object {$_.Path -like "$stage*" -or $_.Path -like "$base*"});$t++){Start-Sleep -Milliseconds 100}
 if(Get-Process electron -ErrorAction SilentlyContinue|Where-Object {$_.Path -like "$stage*" -or $_.Path -like "$base*"}){throw 'residual process'}
}
} ($jobs -join ',') 'cold'
$data=Get-Content "$lean/cold-*/timing.json"|ConvertFrom-Json; $data.Count;$data|Group-Object -Property target,count|ForEach-Object {$g=$_.Group;$e=@($g.editable|Sort-Object);$m=[math]::Floor($e.Count/2);[PSCustomObject]@{group=$_.Name;win=($g.window|Sort-Object)[$m];shell=($g.shell|Sort-Object)[$m];editable=$e[$m];all=$e -join ',';reads=($g.old|Measure-Object -Sum).Sum}}|Format-Table; $data|Where-Object {$_.error -or $_.old -or $_.tabs -ne ($_.count+1) -or $_.views -ne 1}|ConvertTo-Json -Compress
$data|Select-Object target,count,window,shell,sample,editable,views,tabs,old,error|Export-Csv "$lean/timing.csv" -Encoding utf8BOM
if($data.Count -ne $Rounds*18 -or ($data|Where-Object {$_.error -or $_.old -or $_.tabs -ne ($_.count+1) -or $_.views -ne 1})){throw 'Inspect failing rows'}
