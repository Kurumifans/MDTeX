param(
  [ValidateSet('baseline','current')][string]$Engine = 'current',
  [ValidateSet('development','holdout')][string]$Split = 'development',
  [Parameter(Mandatory=$true)][ValidatePattern('^[a-zA-Z0-9_-]+$')][string]$Run,
  [string[]]$Groups = @('hep','astro','condmat','quantum','puremath','appliedmath','ai','computing','statistics','signals','biology','economics')
)
$ErrorActionPreference = 'Stop'
$repoPath = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
Push-Location -LiteralPath $repoPath
try {
  $manifest = Get-Content -LiteralPath 'benchmarks/arxiv/manifest.json' -Raw | ConvertFrom-Json
  foreach ($group in $Groups) {
    $papers = @($manifest.papers | Where-Object { $_.split -eq $Split -and $_.group -eq $group })
    if ($papers.Count -eq 0) { throw "No papers in group $group / $Split" }
    $completed = @($papers | Where-Object { Test-Path -LiteralPath "output/benchmark/runs/$Run/$($_.id).json" } | ForEach-Object { $_.id })
    if ($completed.Count -eq $papers.Count) { Write-Output "$Run $Split $group already complete"; continue }
    $skip = $completed -join ','
    $log = "output/benchmark/$Run-$Split-$group"
    $url = "http://127.0.0.1:4185/__benchmark/view?run=$Run&engine=$Engine&split=$Split&group=$group&completed=$skip"
    npx --yes --package @playwright/cli playwright-cli -s=benchmark goto $url *> "$log-navigation.log"
    if ($LASTEXITCODE -ne 0) { throw "Navigation failed: $group" }
    npx --yes --package @playwright/cli playwright-cli -s=benchmark run-code --filename scripts/benchmark/browser-run.js *> "$log.log"
    if ($LASTEXITCODE -ne 0 -or (Select-String -LiteralPath "$log.log" -Pattern '^### Error' -Quiet)) { throw "Benchmark failed: $group; see $log.log" }
    foreach ($paper in $papers) {
      if (!(Test-Path -LiteralPath "output/benchmark/runs/$Run/$($paper.id).json")) { throw "Result missing: $($paper.id)" }
    }
    Write-Output "$Run $group finished"
  }
} finally { Pop-Location }
