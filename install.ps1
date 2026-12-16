# Scinco installer for Windows 10 and 11 (Windows PowerShell 5.1 and PowerShell 7):
#   irm https://scinco.dev/install.ps1 | iex
# From the Command Prompt (cmd.exe):
#   powershell -ExecutionPolicy Bypass -Command "irm https://scinco.dev/install.ps1 | iex"
#   (the same file: https://raw.githubusercontent.com/Imperfective/scinco/main/install.ps1)
# Options are passed to `scinco setup`:
#   & ([scriptblock]::Create((irm https://scinco.dev/install.ps1))) --no-voice
# Installs into %USERPROFILE%\.local\share\scinco (no administrator), puts `scinco` in %USERPROFILE%\.local\bin,
# adds that folder to your PATH (not with $env:SCINCO_NO_PATH = '1') and runs setup.
# This file stays plain ASCII: Windows PowerShell 5.1 does not read it as UTF-8. Everything is in a function,
# because it runs inside your own PowerShell window: no setting or variable of yours changes, nothing calls exit.

& {
function Install-Scinco {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue' # the progress bar makes 5.1 downloads many times slower
  # `&` and `iex` hand the options over as strings or as one list.
  $setupArgs = @($args | ForEach-Object { $_ } | Where-Object { $_ })

  $repo = if ($env:SCINCO_REPO) { $env:SCINCO_REPO } else { 'Imperfective/scinco' }
  $ref = if ($env:SCINCO_REF) { $env:SCINCO_REF } else { 'main' }
  $userHome = $env:USERPROFILE
  $data = if ($env:SCINCO_DATA) { $env:SCINCO_DATA } else { Join-Path $userHome '.local\share\scinco' }
  $bin = Join-Path $userHome '.local\bin'

  function Stop-Install([string]$Message) {
    Write-Host "x $Message" -ForegroundColor Red
    throw 'Scinco was not installed.'
  }
  # Node 22.18+ runs the bridge's TypeScript directly.
  function Test-Node([string]$File) {
    try { & $File -e 'const [a,b]=process.versions.node.split(String.fromCharCode(46)).map(Number); process.exit(a>22||(a===22&&b>=18)?0:1)' | Out-Null; return $LASTEXITCODE -eq 0 } catch { return $false }
  }

  if ([Environment]::OSVersion.Version.Major -lt 10) { Stop-Install 'Windows 10 or 11 is needed.' }
  Write-Host 'Windows support is beta. Problems: https://github.com/Imperfective/scinco/issues'

  # Orca ships its own Node: Orca.exe itself, when ELECTRON_RUN_AS_NODE is set. Used if the system has none.
  $node = $null
  $orcaNode = $false
  foreach ($c in @(Get-Command node -CommandType Application -All -ErrorAction SilentlyContinue)) {
    if ($c.Source -like '*.exe' -and (Test-Node $c.Source)) { $node = $c.Source; break }
  }
  if (-not $node) {
    $apps = @(Get-Command orca -CommandType Application -All -ErrorAction SilentlyContinue | ForEach-Object { Join-Path (Split-Path $_.Source) '..\..\Orca.exe' })
    $apps += Join-Path $env:LOCALAPPDATA 'Programs\orca\Orca.exe'
    $before = $env:ELECTRON_RUN_AS_NODE
    $env:ELECTRON_RUN_AS_NODE = '1'
    try {
      foreach ($app in $apps) {
        if ((Test-Path -LiteralPath $app) -and (Test-Node $app)) { $node = (Resolve-Path -LiteralPath $app).ProviderPath; $orcaNode = $true; break }
      }
    } finally { $env:ELECTRON_RUN_AS_NODE = $before }
  }
  if (-not $node) {
    Stop-Install "Node.js 22.18 or newer is needed: https://nodejs.org, or run: winget install OpenJS.NodeJS.LTS`n  If Orca is not installed yet, install it from https://orca.dev (it brings its own Node). Then open a new terminal and run this again."
  }
  Write-Host "Node: $node"

  $tar = Join-Path $env:SystemRoot 'System32\tar.exe' # not a tar from PATH: Git's reads C: as a host name
  if (-not (Test-Path $tar)) { Stop-Install 'tar.exe is needed (Windows 10 version 1803 or newer has it).' }

  $tmp = Join-Path ([IO.Path]::GetTempPath()) ('scinco-' + [Guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $tmp | Out-Null
  try {
    $archive = $env:SCINCO_TARBALL # a local copy (tests, offline installs): a .tar.gz of the repository
    if (-not $archive) {
      Write-Host "Downloading $repo ($ref)..."
      $archive = Join-Path $tmp 'scinco.tar.gz'
      [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
      try { Invoke-WebRequest -UseBasicParsing "https://codeload.github.com/$repo/tar.gz/$ref" -OutFile $archive } catch { Stop-Install "Download failed: $($_.Exception.Message)" }
    }
    $out = Join-Path $tmp 'src'
    New-Item -ItemType Directory -Path $out | Out-Null
    & $tar -xzf $archive -C $out
    if ($LASTEXITCODE -ne 0) { Stop-Install 'The download could not be unpacked.' }
    $src = Get-ChildItem -LiteralPath $out -Directory | Select-Object -First 1
    if (-not $src -or -not (Test-Path -LiteralPath (Join-Path $src.FullName 'cli\scinco.mjs'))) { Stop-Install 'The download looks wrong (no cli/scinco.mjs).' }

    $app = Join-Path $data 'app'
    $cli = Join-Path $app 'cli\scinco.mjs'
    $electron = $env:ELECTRON_RUN_AS_NODE
    if ($orcaNode) { $env:ELECTRON_RUN_AS_NODE = '1' }
    try {
      # An update: the running bridge is stopped while its files are replaced. Setup starts it again.
      $update = Test-Path -LiteralPath $cli
      if ($update) { & $node $cli stop | Out-Null }
      New-Item -ItemType Directory -Force -Path $data, $bin | Out-Null
      $new = Join-Path $data 'app.new'
      foreach ($d in $new, $app) { if (Test-Path -LiteralPath $d) { Remove-Item -LiteralPath $d -Recurse -Force } }
      Move-Item -LiteralPath $src.FullName -Destination $new
      Rename-Item -LiteralPath $new -NewName 'app'

      # cmd.exe reads a .cmd file in the PC's old code page, so a user name such as a Korean one must not be
      # written out: the profile folder is %USERPROFILE%. Everything runs from one line, because updating
      # replaces this file and uninstalling removes it while it runs.
      $asCmd = { param($p) if ($p.StartsWith($userHome + '\', 'OrdinalIgnoreCase')) { '%USERPROFILE%' + $p.Substring($userHome.Length) } else { $p.Replace('%', '%%') } }
      $run = "`"$(& $asCmd $node)`" `"$(& $asCmd $cli)`" %*"
      if ($orcaNode) { $run = "cmd /d /s /c `"set `"ELECTRON_RUN_AS_NODE=1`"& $run`"" }
      # The failing goto ends the file before the program runs (npm's .cmd files do the same).
      $line = "@goto #_undefined_# 2>NUL || title %COMSPEC% & $run`r`n"
      $shim = Join-Path $bin 'scinco.cmd'
      # PowerShell does not wait for Orca.exe, a program with windows; a .cmd file does.
      $scinco = { if ($orcaNode) { & $shim @args } else { & $node $cli @args } }
      $oem = [Text.Encoding]::GetEncoding([Globalization.CultureInfo]::CurrentCulture.TextInfo.OEMCodePage)
      [IO.File]::WriteAllText($shim, $line, $oem)
      Write-Host "Installed: $shim"

      if (-not $env:SCINCO_NO_PATH) {
        & $scinco path
        if ($LASTEXITCODE -ne 0) { Write-Host "(could not change your PATH: add $bin yourself to run scinco from anywhere)" }
        if (($env:Path -split ';') -notcontains $bin) { $env:Path = "$env:Path;$bin" } # this window; new ones have it
      }

      & $scinco setup @setupArgs
      $code = $LASTEXITCODE
      if ($code -ne 0) {
        if ($update) { & $scinco start | Out-Null } # the bridge that ran before runs again
        Stop-Install 'scinco setup stopped (see above). After fixing it, run: scinco setup'
      }
    } finally { $env:ELECTRON_RUN_AS_NODE = $electron }
  } finally {
    Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
  }
}

try { Install-Scinco @args } catch {
  # The reason is already on the screen: no PowerShell error block after it, but a failing exit code.
  $how = [Environment]::GetCommandLineArgs()
  if ($_.Exception.Message -ne 'Scinco was not installed.' -or $how -match '^[-/]f(ile)?$') { throw }
  if (($how -match '^[-/]c(ommand)?$') -and -not ($how -match '^[-/]noe')) { exit 1 }
  $global:LASTEXITCODE = 1
}
} @args
