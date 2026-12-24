// Only the test harness starts an individual engine. All user files share the desktop.
if (process.argv.includes('--probe')) require('./native.cjs')
else if (process.argv.includes('--mdtex-rollback-probe')) require('./main.cjs')
else {
  process.argv.push('--mdtex-host')
  require('./workspace.cjs')
}
