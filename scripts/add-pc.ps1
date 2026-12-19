# Adds THIS Windows computer to a Scinco hub, so its Orca bots and sessions show up on the glasses
# (docs/design/multi-pc.md). The Windows counterpart of add-pc.sh. Run it once, on the computer to add, in
# PowerShell or the Command Prompt (`scinco add-pc` on the hub prints this line with the hub filled in):
#
#   powershell -ExecutionPolicy Bypass -Command "& ([scriptblock]::Create((irm https://scinco.dev/add-pc.ps1))) <user>@<hub> 'PC name'"
#   ... --port <Orca port here>   --ssh-port <the hub's SSH port>
#   ... --remove                  undoes it: the tunnel, the pairing, the hub's entry, the limits job and the keys made here
#   ... --limits-only             for a PC the hub already reaches some other way: only the limits job (below)
#
# Needs: Orca running here, Orca on the hub (macOS or Linux), and SSH to the hub. If this computer cannot sign in
# to the hub with a key yet, it makes one and asks for the hub's password once.
# What it does: keeps an SSH tunnel from here to the hub (a sign-in task of yours, no administrator), asks the Orca
# here for a pairing link, and saves it in the hub's Orca. No port is opened on the router: the tunnel ends on the
# hub's own loopback address. The link is only sent over that SSH connection. Desktop control is never granted.
# It also adds a sign-in task that sends the hub what is left of this computer's AI accounts every 5 minutes
# (percentages, window lengths, reset times; never an account's name or email), with a key of its own that can only
# write that one report on the hub.
# Plain ASCII on purpose (Windows PowerShell 5.1), and no exit: it may run inside your own window.

& {
function Add-ScincoPc {
  $ErrorActionPreference = 'Stop'
  $words = @($args | ForEach-Object { $_ } | ForEach-Object { [string]$_ } | Where-Object { $_ })
  $utf8 = New-Object Text.UTF8Encoding($false)
  $dir = if ($env:SCINCO_CONFIG) { $env:SCINCO_CONFIG } else { Join-Path $env:USERPROFILE '.config\scinco' }
  $confFile = Join-Path $dir 'hub-tunnel'
  $guard = Join-Path $dir 'hub-tunnel.js'
  $keyFile = Join-Path $env:USERPROFILE '.ssh\scinco_hub'
  $task = 'Scinco hub connection'
  $limitsTask = 'Scinco hub limits'
  if ($env:SCINCO_CONFIG) { # a second setup (tests) gets its own tasks
    $sha = [Security.Cryptography.SHA256]::Create().ComputeHash($utf8.GetBytes($dir.ToLowerInvariant()))
    $task += ' ' + (-join ($sha[0..4] | ForEach-Object { $_.ToString('x2') }))
    $limitsTask += ' ' + (-join ($sha[0..4] | ForEach-Object { $_.ToString('x2') }))
  }
  $limitsConf = Join-Path $dir 'hub-limits'
  $limitsJob = Join-Path $dir 'hub-limits.ps1'
  $limitsLoop = Join-Path $dir 'hub-limits.js'
  $limitsOff = Join-Path $dir 'hub-limits.off'
  $limitsKey = Join-Path $env:USERPROFILE '.ssh\scinco_limits'

  function Say([string]$Text) { Write-Host $Text }
  function Stop-Here([string]$Text) { Write-Host "x $Text" -ForegroundColor Red; throw 'This computer was not added.' }
  function Show-Usage { Stop-Here "usage: add-pc.ps1 <user>@<hub> ['PC name'] [--port <Orca port here>] [--ssh-port <port>] [--limits-only]`n         add-pc.ps1 --remove" }

  # Runs a program with exact arguments and UTF-8 both ways: 5.1 drops quotes and empty arguments, and pipes text
  # to programs in the PC's old code page. The text given to a program never shows up in a process list.
  function ConvertTo-Argument([string]$Value) {
    if ($Value -ne '' -and $Value -notmatch '[\s"]') { return $Value }
    '"' + (($Value -replace '(\\*)"', '$1$1\"') -replace '(\\+)$', '$1$1') + '"'
  }
  function Invoke-Program([string]$File, [string[]]$Arguments, [string]$Text = '') {
    $p = New-Object Diagnostics.Process
    $p.StartInfo.FileName = $File
    $p.StartInfo.Arguments = (@($Arguments | ForEach-Object { ConvertTo-Argument $_ }) -join ' ')
    $p.StartInfo.UseShellExecute = $false
    $p.StartInfo.CreateNoWindow = $true
    $p.StartInfo.RedirectStandardInput = $true
    $p.StartInfo.RedirectStandardOutput = $true
    $p.StartInfo.RedirectStandardError = $true
    $p.StartInfo.StandardOutputEncoding = $utf8
    $p.StartInfo.StandardErrorEncoding = $utf8
    [void]$p.Start()
    $out = $p.StandardOutput.ReadToEndAsync()
    $err = $p.StandardError.ReadToEndAsync()
    try {
      $bytes = $utf8.GetBytes($Text.Replace("`r", ''))
      $p.StandardInput.BaseStream.Write($bytes, 0, $bytes.Length)
      $p.StandardInput.Close()
    } catch {} # it ended without reading
    $p.WaitForExit()
    [pscustomobject]@{ Code = $p.ExitCode; Out = $out.Result; Err = $err.Result }
  }
  function Find-Program([string]$Name, [string[]]$Places) {
    $c = @(Get-Command $Name -CommandType Application -All -ErrorAction SilentlyContinue | Where-Object { $_.Source -like '*.exe' -or $_.Source -like '*.cmd' })
    if ($c.Count) { return $c[0].Source }
    foreach ($p in $Places) { if (Test-Path -LiteralPath $p) { return $p } }
  }

  # The conf file holds plain `key=value` lines, the same ones as add-pc.sh, and is read, never executed.
  function Read-Conf([string]$Key, [string]$File = $confFile) {
    if (-not (Test-Path -LiteralPath $File)) { return '' }
    foreach ($l in [IO.File]::ReadAllLines($File, $utf8)) { if ($l.StartsWith("$Key=")) { return $l.Substring($Key.Length + 1) } }
    ''
  }
  function Add-Conf([string]$Line) { [IO.File]::AppendAllText($confFile, "$Line`n", $utf8) }

  # Windows' own ssh first: the one Git brings looks for keys and the password prompt elsewhere.
  $ssh = if ($env:SCINCO_SSH) { $env:SCINCO_SSH } else { "$env:SystemRoot\System32\OpenSSH\ssh.exe" }
  if (-not (Test-Path -LiteralPath $ssh)) { $ssh = Find-Program 'ssh' @() }
  if (-not $ssh) { Stop-Here 'ssh is not on this computer. In Windows: Settings -> System -> Optional features -> Add -> OpenSSH Client.' }
  $orca = if ($env:ORCA_BIN) { $env:ORCA_BIN } else { Find-Program 'orca' @("$env:LOCALAPPDATA\Programs\orca\resources\bin\orca.exe", "$env:USERPROFILE\.orca\cli\bin\orca.exe") }

  function Get-SshOptions([string]$Key, [string]$SshPort) {
    $o = @('-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15')
    if ($SshPort -and $SshPort -ne '22') { $o += '-p', $SshPort }
    if ($Key) { $o += '-i', $Key, '-o', 'IdentitiesOnly=yes' }
    $o
  }
  # A script for the hub goes in on stdin, so no quoting depends on the hub's login shell. That shell may not have
  # orca on its PATH for a plain command.
  function Invoke-Hub([string]$Hub, [string[]]$Options, [string]$Script) {
    $path = 'PATH="$PATH:$HOME/.local/bin:$HOME/.orca/cli/bin:/usr/local/bin:/opt/homebrew/bin"; export PATH'
    Invoke-Program $ssh ($Options + @($Hub, 'sh -s')) "$path`n$Script`n"
  }

  # ---- What is left of this computer's AI accounts, for the hub (docs/design/multi-pc.md "Limits of a paired PC") ----
  # A task runs hub-limits.ps1 every 5 minutes: it reads `orca account list --json` here and sends the hub only
  # percentages, window lengths, reset times and when Orca read them, per provider. It signs in with a key of its own
  # (scinco_limits): on the hub that key runs one fixed command, which writes this PC's report file and nothing else
  # (no shell, no forwarding), run as `exec sh -c '...'` whatever the hub user's login shell is. While the owner has
  # switched this PC's limits off in the app (PCID.off on the hub), it keeps nothing and answers "off" (add-pc.sh says
  # more, also on `touch -c` and a write that fails). add-pc.sh has the same line (a test compares them).
  $forced = 'cd && umask 077 && d=.config/scinco/pc-limits && mkdir -p $d && if [ -e $d/PCID.off ]; then touch -c $d/PCID.off; echo off; elif head -c 4097 > $d/PCID.$$; then if [ -s $d/PCID.$$ ]; then mv -f $d/PCID.$$ $d/PCID.json; else rm -f $d/PCID.$$; fi && echo on; else rm -f $d/PCID.$$; false; fi'
  # The PC's id on the hub, from its name (bridge/src/pcs.ts pcId): JavaScript's \s, then trimmed and lower case.
  # .NET lower-cases a few letters unlike JavaScript on the hub (a dotted I, a final sigma, letters newer than its
  # tables), so a name gets an id here only when every letter that has a case is one of A-Z, Latin-1, Latin
  # Extended-A without the dotted I, Greek without sigma, or Cyrillic A-YA; no unassigned characters; characters
  # beyond 16 bits only from the emoji and CJK planes. Else '' (never a wrong id): add-pc then says so.
  function Get-PcId([string]$Name) {
    $n = ($Name.Normalize([Text.NormalizationForm]::FormC) -replace '[\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+', ' ').Trim(' ')
    for ($i = 0; $i -lt $n.Length; $i++) {
      $c = $n[$i]; $u = [int]$c
      if ([char]::IsSurrogate($c)) {
        if (-not ($i + 1 -lt $n.Length -and [char]::IsSurrogatePair($c, $n[$i + 1]))) { return '' }
        $cp = [char]::ConvertToUtf32($c, $n[$i + 1]); $i++
        if (-not (($cp -ge 0x1F000 -and $cp -le 0x1FBFF) -or ($cp -ge 0x20000 -and $cp -le 0x3FFFF))) { return '' }
        continue
      }
      $cat = [string][Globalization.CharUnicodeInfo]::GetUnicodeCategory($c)
      if ($cat -eq 'OtherNotAssigned' -or $cat -eq 'LetterNumber' -or ($u -ge 0x24B6 -and $u -le 0x24E9)) { return '' }
      $cased = ([char]::ToLowerInvariant($c) -cne $c) -or ([char]::ToUpperInvariant($c) -cne $c) -or $cat -eq 'UppercaseLetter' -or $cat -eq 'TitlecaseLetter'
      $sure = ($u -lt 0x80) -or ($u -ge 0xC0 -and $u -le 0xFF -and $u -ne 0xD7 -and $u -ne 0xF7) -or ($u -ge 0x100 -and $u -le 0x17F -and $u -ne 0x130) -or
        ($u -ge 0x386 -and $u -le 0x3CE -and $u -ne 0x3A3 -and $u -ne 0x3C2) -or ($u -ge 0x410 -and $u -le 0x44F)
      if ($cased -and -not $sure) { return '' }
    }
    $h = [Security.Cryptography.SHA256]::Create().ComputeHash($utf8.GetBytes($n.ToLowerInvariant()))
    'pc-' + (-join ($h[0..3] | ForEach-Object { $_.ToString('x2') }))
  }
  function Get-NameTrouble([string]$Name) {
    "'$Name': Windows cannot work out the hub's id for some letters in this name (a dotted I, a sigma, or letters outside Latin, Greek and Cyrillic that have a case)"
  }
  # Whether the hub's Orca already reaches a PC (a paired environment) of this name.
  function Test-HubHas([string]$Name) {
    $id = Get-PcId $Name
    $r = Invoke-Hub $hub $o 'orca host list --json'
    try { $j = ConvertFrom-Json $r.Out } catch { return $false }
    $res = if ($null -ne $j.result) { $j.result } else { $j }
    foreach ($x in @($res.hosts)) {
      if ($x -and $x.kind -eq 'environment' -and $(if ($id) { (Get-PcId ([string]$x.name)) -eq $id } else { [string]$x.name -ceq $Name })) { return $true }
    }
    $false
  }
  # The one way add-pc changes the hub's ~/.ssh/authorized_keys, the same text as KEYS_SH in add-pc.sh (a test compares
  # them): the lines that end with " $M1" or " $M2" out, $LINE in, every byte of anyone else's lines as it was. Exits 3
  # (another add-pc holds the lock: later works) or 4 (refused until something on the hub changes) having changed nothing.
  $keysSh = @'
cd || exit 4
umask 077
# Bytes, not characters: no tool may take a line it cannot decode for "binary" (GNU grep in a UTF-8 locale did).
LC_ALL=C
export LC_ALL
say() { echo "scinco: $*" >&2; }
case "$M1$M2" in *[!a-z0-9-]*) say "not a key of add-pc"; exit 4 ;; esac
case "$M1" in scinco-?*) ;; *) say "not a key of add-pc"; exit 4 ;; esac
case "$M2" in scinco-?*) ;; *) say "not a key of add-pc"; exit 4 ;; esac
# Exit 3: another add-pc holds the lock now (later works). Exit 4: refused until something here changes.
mkdir -p .ssh 2>/dev/null && [ -w .ssh ] || { say "~/.ssh cannot be written here: ~/.ssh/authorized_keys was left as it was"; exit 4; }
[ "$(printf 'x\n' | grep -a -c -e x 2>/dev/null)" = 1 ] || { say "grep here has no -a (read every byte as text): ~/.ssh/authorized_keys was left as it was"; exit 4; }
f=.ssh/authorized_keys l=.ssh/.scinco-lock t=.ssh/.scinco-new.$$ o=.ssh/.scinco-old.$$ w=.ssh/.scinco-was.$$ c=.ssh/.scinco-cut.$$
n=0
until mkdir "$l" 2>/dev/null; do
  if [ ! -e "$l" ] && [ ! -L "$l" ]; then
    mkdir "$l" 2>/dev/null && break
    [ -e "$l" ] || { say "could not make ~/.ssh/.scinco-lock: ~/.ssh/authorized_keys was left as it was"; exit 4; }
  fi
  if [ -L "$l" ] || [ ! -d "$l" ]; then say "~/.ssh/.scinco-lock is not add-pc's lock: ~/.ssh/authorized_keys was left as it was"; exit 4; fi
  find "$l" -prune -mmin +2 -exec rmdir {} \; 2>/dev/null
  n=$((n + 1))
  if [ "$n" -gt 60 ]; then say "another add-pc has been changing ~/.ssh/authorized_keys for a minute: it was left as it was"; exit 3; fi
  sleep 1
done
trap 'rm -f "$t" "$o" "$w" "$c"; rmdir "$l" 2>/dev/null' EXIT
# What a run that was killed left: only add-pc's own names, plain files of this user, over 2 minutes old, of a
# process that is gone (this run holds the lock, so no other run is busy with them).
for x in .ssh/.scinco-new.* .ssh/.scinco-old.* .ssh/.scinco-was.* .ssh/.scinco-cut.*; do
  p=${x##*.}
  case "$p" in ''|*[!0-9]*) continue ;; esac
  [ -f "$x" ] && [ ! -L "$x" ] && [ -O "$x" ] || continue
  ! kill -0 "$p" 2>/dev/null || continue
  [ -n "$(find "$x" -prune -mmin +2 2>/dev/null)" ] && rm -f "$x"
done
cr=$(printf '\r')
mine() { m=$1; shift; grep -a "$@" -e " $M1\$" -e " $M2\$" -e " $M1$cr\$" -e " $M2$cr\$" "$m"; }
found=1
if [ -e "$f" ] || [ -L "$f" ]; then
  mine "$f" -q
  found=$?
  [ "$found" -le 1 ] || { say "could not read ~/.ssh/authorized_keys: it was left as it was"; exit 4; }
fi
if [ "$found" = 0 ] || [ -n "$LINE" ]; then
  if [ -L "$f" ] || { [ -e "$f" ] && [ ! -O "$f" ]; }; then say "~/.ssh/authorized_keys is a link or not yours: it was left as it was"; exit 4; fi
fi
if [ "$found" = 0 ]; then
  ok=
  for try in 1 2 3 4 5; do
    # All is worked out from one snapshot; the file is replaced only if it is that snapshot, or that and more after it.
    rm -f "$t" "$o" "$w" "$c"
    cp -p "$f" "$w" || break
    size=$(wc -c <"$w" | tr -d ' ')
    end=$(tail -c 1 "$w" | wc -l | tr -d ' ')
    keep=$(mine "$w" -c -v)
    ours=$(mine "$w" | wc -c | tr -d ' ')
    case "$keep$size$end$ours" in ''|*[!0-9]*) break ;; esac
    cp -p "$w" "$t" || break
    mine "$w" -v >"$t"
    [ $? -le 1 ] || break
    # Every byte accounted for: the lines kept and ours make up the snapshot exactly (grep ends each with a newline).
    kept=$(wc -c <"$t" | tr -d ' ')
    [ "$((kept + ours))" = "$((size + 1 - end))" ] || break
    [ "$(wc -l <"$t" | tr -d ' ')" = "$keep" ] || break
    # A last line without a newline that is not ours keeps having none (when nothing is added after it).
    if [ "$end" = 0 ] && [ -z "$LINE" ] && [ "$kept" -gt 0 ]; then
      tail -n 1 "$w" | mine - -q
      case $? in 0) ;; 1) head -c "$((kept - 1))" "$t" >"$c" && cat "$c" >"$t" || break ;; *) break ;; esac
    fi
    if [ -n "$LINE" ]; then printf '%s\n' "$LINE" >>"$t" || break; fi
    ln "$f" "$o" 2>/dev/null || o=
    if [ -n "$o" ]; then
      [ "$(head -c "$size" "$o" | cksum)" = "$(cksum <"$w")" ] || continue
    else
      [ "$(cksum <"$f")" = "$(cksum <"$w")" ] || continue
    fi
    mv -f "$t" "$f" && ok=1
    # Lines someone else appended meanwhile (ssh-copy-id) are in the old file: they go on the end of the new one.
    if [ -n "$ok" ] && [ -n "$o" ] && [ "$(wc -c <"$o" | tr -d ' ')" -gt "$size" ]; then tail -c +$((size + 1)) "$o" >>"$f"; fi
    break
  done
  if [ -z "$ok" ]; then say "could not change ~/.ssh/authorized_keys safely: it was left as it was"; exit 4; fi
elif [ -n "$LINE" ]; then
  if [ -s "$f" ] && [ "$(tail -c 1 "$f" | wc -l | tr -d ' ')" = 0 ]; then printf '\n' >>"$f" || { say "could not add to ~/.ssh/authorized_keys"; exit 4; }; fi
  printf '%s\n' "$LINE" >>"$f" || { say "could not add to ~/.ssh/authorized_keys"; exit 4; }
fi
'@
  function Get-KeysScript([string]$M1, [string]$M2, [string]$Line = '') {
    if ("$M1$M2" -cnotmatch '\A[a-z0-9-]+\z' -or $Line.Contains("`n")) { return "echo 'scinco: not a key of add-pc' >&2; exit 4`n" }
    "M1=$M1`nM2=$M2`nLINE=`$(cat <<'SCINCO_LINE'`n$Line`nSCINCO_LINE`n)`n" + $keysSh.Replace("`r", '') + "`n"
  }
  # For the hub's sh: the job key's line ($Mark, and an earlier one) out, $Line in, and the report files away.
  function Get-LimitsHubScript([string]$Mark, [string]$OldMark, [string]$Id, [string]$OldId, [string]$Line = '') {
    # The report first: it goes also when the hub then refuses to change authorized_keys. Taken out (no line): the
    # owner's switch for this PC goes too; an id this PC had before keeps none.
    $d = '.config/scinco/pc-limits'
    $off = $(if (-not $Line) { " $d/$Id.off $d/$Id.on" }) + $(if ($OldId -ne $Id) { " $d/$OldId.off $d/$OldId.on" })
    "cd && rm -f $d/$Id.json $d/$OldId.json$off`n" + (Get-KeysScript $Mark $OldMark $Line)
  }
  # The job key's line in the hub's authorized_keys, for this computer's id and the key's public half.
  function Get-LimitsLine([string]$Id, [string]$Public) { 'restrict,command="exec sh -c ''' + $forced.Replace('PCID', $Id) + '''" ' + $Public }
  function Stop-Limits {
    if (Get-ScheduledTask -TaskName $limitsTask -ErrorAction SilentlyContinue) {
      Stop-ScheduledTask -TaskName $limitsTask -ErrorAction SilentlyContinue; Unregister-ScheduledTask -TaskName $limitsTask -Confirm:$false
    }
    # The loop first, then a send it may have started (the job and its ssh): none of them may write the report again.
    $all = @(Get-CimInstance Win32_Process | Where-Object { $_.CommandLine })
    $run = @($all | Where-Object { $_.Name -eq 'wscript.exe' -and $_.CommandLine.Contains($limitsLoop) }) +
      @($all | Where-Object { $_.Name -match '^powershell(_ise)?\.exe$' -and $_.CommandLine.Contains($limitsJob) }) +
      @($all | Where-Object { $_.Name -eq 'ssh.exe' -and $_.CommandLine.Contains($limitsKey) })
    foreach ($x in $run) { Stop-Process -Id $x.ProcessId -Force -ErrorAction SilentlyContinue }
    Remove-Item -LiteralPath $limitsLoop, $limitsJob, $limitsOff -Force -ErrorAction SilentlyContinue
  }
  # The task stops in any case. 'ok'; 'busy' (another add-pc on the hub held its authorized_keys: the key and the conf
  # stay here, --remove again takes the line out); 'refused' (the hub would not change it: the lines are said, to
  # delete by hand, and nothing stays here); or 'unreachable'. -Moving: to another hub; the sign-in key is in use for
  # that one, so it stays (and its line too).
  function Remove-Limits([switch]$Moving) {
    $h = Read-Conf 'hub' $limitsConf; $mark = Read-Conf 'keymark' $limitsConf; $id = Read-Conf 'pcid' $limitsConf
    $login = Read-Conf 'login' $limitsConf; $loginMark = Read-Conf 'loginmark' $limitsConf
    $public = if (Test-Path -LiteralPath "$limitsKey.pub") { [IO.File]::ReadAllText("$limitsKey.pub").Trim() } else { '' }
    $loginPublic = if ($login -and (Test-Path -LiteralPath "$login.pub")) { [IO.File]::ReadAllText("$login.pub").Trim() } else { '' }
    Stop-Limits
    # A sign-in key made only for --limits-only goes too; the last sign-in with it takes its own line out.
    $drop = $loginMark -and $loginMark -ne (Read-Conf 'keymark') -and -not $Moving
    $other = if ($drop) { $loginMark } else { $mark }
    $r = if ($mark) { Invoke-Hub $h (Get-SshOptions $login (Read-Conf 'sshport' $limitsConf)) (Get-LimitsHubScript $mark $other $id $id) }
    $code = if ($r) { $r.Code } else { 255 }
    if ($code -eq 0) { Say "+ limits job removed, here and on $h" }
    elseif ($code -eq 3) {
      Say "! the limits task stopped here, but another add-pc on $h was changing ~/.ssh/authorized_keys: its line is still there. Run --remove again in a minute."
      return 'busy'
    } elseif ($code -eq 4) {
      Say "! the limits task stopped here, but $h would not change ~/.ssh/authorized_keys ($($r.Err.Trim())). Delete $(if ($drop) { 'these lines' } else { 'this line' }) from ~/.ssh/authorized_keys on $h by hand:"
      Say $(if ($public) { Get-LimitsLine $id $public } else { "  the line that ends with $mark" })
      if ($drop) { Say $(if ($loginPublic) { $loginPublic } else { "  the line that ends with $loginMark" }) }
    } else {
      Say "! could not reach ${h}: there, delete the lines that end with $mark$(if ($drop) { " or $loginMark" }) from ~/.ssh/authorized_keys, and ~/.config/scinco/pc-limits/$id.json"
    }
    if ($Moving -and $loginMark) { Say "! the line of the sign-in key ($loginMark) stays on $h; delete it there if this computer no longer signs in to it" }
    Remove-Item -LiteralPath $limitsKey, "$limitsKey.pub", $limitsConf -Force -ErrorAction SilentlyContinue
    if ($drop) { Remove-Item -LiteralPath $login, "$login.pub" -Force -ErrorAction SilentlyContinue }
    if ($code -eq 0) { 'ok' } elseif ($code -eq 4) { 'refused' } else { 'unreachable' }
  }
  # Starts (again) the task that sends this computer's limits to $hub as $Name. Says what went wrong, then returns
  # 'failed', or 'refused' when the hub would not change its authorized_keys (nothing was changed there); 'ok'.
  function Install-Limits([string]$Name, [string]$Login, [string]$LoginMark) {
    $id = Get-PcId $Name
    if (-not $id) { Say "! $(Get-NameTrouble $Name): the glasses will not show its limits. Give it a name without them to have them."; return 'failed' }
    $oldMark = Read-Conf 'keymark' $limitsConf; $oldId = Read-Conf 'pcid' $limitsConf
    # Running it again: one task, one line on the hub. Another hub: the old one's line goes first.
    if ((Test-Path -LiteralPath $limitsConf) -and (Read-Conf 'hub' $limitsConf) -ne $hub) {
      # Refused there: the line to delete by hand is said, and the task moves on. Busy there: try again in a minute.
      if ((Remove-Limits -Moving) -eq 'busy') { Say '! run this again in a minute'; return 'refused' }
      $oldMark = ''; $oldId = ''
    }
    Stop-Limits
    $keygen = Join-Path (Split-Path $ssh) 'ssh-keygen.exe'
    if (-not (Test-Path -LiteralPath $keygen)) { $keygen = "$env:SystemRoot\System32\OpenSSH\ssh-keygen.exe" }
    if (-not (Test-Path -LiteralPath $limitsKey)) {
      New-Item -ItemType Directory -Force -Path (Split-Path $limitsKey) | Out-Null
      $made = Invoke-Program $keygen @('-q', '-t', 'ed25519', '-N', '', '-C', ('scinco-limits-' + [Guid]::NewGuid().ToString('N').Substring(0, 12)), '-f', $limitsKey)
      if ($made.Code -ne 0) { Say "! ssh-keygen failed: the glasses will not show the limits of this computer's AI accounts"; return 'failed' }
    }
    $public = [IO.File]::ReadAllText("$limitsKey.pub").Trim()
    if ($public -notmatch '\Assh-ed25519 [A-Za-z0-9+/=]+ scinco-limits-[0-9a-f]{12}\z') { Say "! $limitsKey.pub was not made by add-pc. Move it away, then run this again."; return 'failed' }
    $mark = ($public -split ' ')[-1]
    $line = Get-LimitsLine $id $public
    $old = if ($oldMark) { $oldMark } else { $mark }
    $was = if ($oldId) { $oldId } else { $id }
    $saved = Invoke-Hub $hub $o (Get-LimitsHubScript $mark $old $id $was $line)
    if ($saved.Code -eq 3) { Say "! another add-pc on $hub was changing ~/.ssh/authorized_keys: the limits task was not added. Run this again in a minute."; return 'refused' }
    if ($saved.Code -eq 4) {
      Say "! $hub would not change its ~/.ssh/authorized_keys ($($saved.Err.Trim())): nothing was changed there, and the limits task was not added."
      return 'refused'
    }
    if ($saved.Code -ne 0) { Say "! could not save the limits key on $hub"; return 'failed' }
    $c = "hub=$hub`nsshport=$sshPort`npcid=$id`nkeymark=$mark`nkey=$limitsKey`nssh=$ssh`norca=$orca`nlogin=$Login`nloginmark=$LoginMark`n"
    [IO.File]::WriteAllText($limitsConf, $c, $utf8)
    [IO.File]::WriteAllText($limitsJob, @'
# Scinco (written by add-pc.ps1): sends the hub what is left of this computer's AI accounts, then ends; hub-limits.js
# starts it again every few minutes. Only percentages, window lengths, reset times and when Orca read them leave this
# computer, per provider; never an account's name, email or id. -From <file>: print the report for that JSON only.
param([string]$From = '')
$ErrorActionPreference = 'Stop'
$utf8 = New-Object Text.UTF8Encoding($false)
function ConvertTo-Argument([string]$Value) {
  if ($Value -ne '' -and $Value -notmatch '[\s"]') { return $Value }
  '"' + (($Value -replace '(\\*)"', '$1$1\"') -replace '(\\+)$', '$1$1') + '"'
}
function Invoke-Program([string]$File, [string[]]$Arguments, [string]$Text = '') {
  $p = New-Object Diagnostics.Process
  $p.StartInfo.FileName = $File
  $p.StartInfo.Arguments = (@($Arguments | ForEach-Object { ConvertTo-Argument $_ }) -join ' ')
  $p.StartInfo.UseShellExecute = $false
  $p.StartInfo.CreateNoWindow = $true
  $p.StartInfo.RedirectStandardInput = $true
  $p.StartInfo.RedirectStandardOutput = $true
  $p.StartInfo.RedirectStandardError = $true
  $p.StartInfo.StandardOutputEncoding = $utf8
  [void]$p.Start()
  $out = $p.StandardOutput.ReadToEndAsync()
  $err = $p.StandardError.ReadToEndAsync()
  try { $b = $utf8.GetBytes($Text); $p.StandardInput.BaseStream.Write($b, 0, $b.Length); $p.StandardInput.Close() } catch {}
  if (-not $p.WaitForExit(120000)) { try { $p.Kill() } catch {}; return [pscustomobject]@{ Code = -1; Out = '' } }
  [pscustomobject]@{ Code = $p.ExitCode; Out = $out.Result }
}
function Test-Number($v) { ($v -is [int] -or $v -is [long] -or $v -is [double] -or $v -is [decimal]) -and -not [double]::IsNaN([double]$v) -and -not [double]::IsInfinity([double]$v) }
function Test-Time($v) { (Test-Number $v) -and [double]$v -gt 1.5e12 -and [double]$v -lt 4.2e12 }
function Get-Round($v) { [long][Math]::Round([double]$v, [MidpointRounding]::AwayFromZero) }
# The same as hub-limits.cjs of add-pc.sh (a test compares them).
function ConvertTo-LimitReport([string]$Text) {
  $j = ConvertFrom-Json $Text
  if ($null -eq $j -or $j.ok -eq $false) { return '' }
  $res = if ($null -ne $j.result) { $j.result } else { $j }
  $r = $res.rateLimits
  $out = @()
  if ($r -is [Management.Automation.PSCustomObject]) {
    foreach ($prop in $r.PSObject.Properties) {
      $x = $prop.Value
      if ($out.Count -ge 8 -or $prop.Name -cnotmatch '\A[a-z][a-z0-9-]{0,23}\z' -or -not ($x -is [Management.Automation.PSCustomObject]) -or $x.status -ceq 'unavailable' -or -not (Test-Time $x.updatedAt)) { continue }
      $w = @()
      foreach ($k in 'session', 'weekly', 'monthly') {
        $y = $x.$k
        if (-not ($y -is [Management.Automation.PSCustomObject]) -or -not (Test-Number $y.usedPercent)) { continue }
        # Doubles throughout: with a plain 0 PowerShell picks Max(int, int) and rounds 0.4 away.
        $left = [Math]::Min([double]100, [Math]::Max([double]0, [double]100 - [double]$y.usedPercent))
        $minutes = if (Test-Number $y.windowMinutes) { Get-Round $y.windowMinutes } else { 0 }
        if ($minutes -lt 0 -or $minutes -gt 527040) { continue }
        $l = if ($left -gt 0) { [Math]::Max([long]1, (Get-Round $left)) } else { 0 }
        $at = if (Test-Time $y.resetsAt) { [string](Get-Round $y.resetsAt) } else { 'null' }
        $w += '{"kind":"' + $k + '","left":' + $l + ',"minutes":' + $minutes + ',"resetsAt":' + $at + '}'
      }
      if ($w.Count) { $out += '"' + $prop.Name + '":{"at":' + (Get-Round $x.updatedAt) + ',"windows":[' + ($w -join ',') + ']}' }
    }
  }
  # sent: this computer's clock now (the hub measures the reading's age as sent - at, see add-pc.sh).
  '{"v":1,"sent":' + [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() + ',"limits":{' + ($out -join ',') + '}}'
}
# The hub answers "off" (its last line) while the owner has switched this computer's limits off in the app. Then only
# that is asked, with nothing sent, until the answer is something else: then the limits go at once.
$off = Join-Path $PSScriptRoot 'hub-limits.off'
function Test-Off([string]$Said) { ("`n" + $Said.Replace("`r", '')).TrimEnd("`n") -cmatch '\noff\z' }
$conf = @{}
try {
  if ($From) { $text = [IO.File]::ReadAllText($From, $utf8) } else {
    foreach ($l in [IO.File]::ReadAllLines((Join-Path $PSScriptRoot 'hub-limits'), $utf8)) { $i = $l.IndexOf('='); if ($i -gt 0) { $conf[$l.Substring(0, $i)] = $l.Substring($i + 1) } }
    $o = @('-T', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15', '-o', 'IdentitiesOnly=yes', '-o', 'ClearAllForwardings=yes', '-o', 'ControlPath=none', '-i', $conf.key)
    if ($conf.sshport -and $conf.sshport -ne '22') { $o += '-p', $conf.sshport }
    if (Test-Path -LiteralPath $off) {
      $asked = Invoke-Program $conf.ssh ($o + @($conf.hub, 'true'))
      if ($asked.Code -ne 0) { exit 3 }
      if (Test-Off $asked.Out) { exit 0 }
      Remove-Item -LiteralPath $off -Force
    }
    $read = Invoke-Program $conf.orca @('account', 'list', '--json')
    if ($read.Code -ne 0) { exit 2 }
    $text = $read.Out
  }
  $report = ConvertTo-LimitReport $text
} catch { exit 2 }
if (-not $report) { exit 2 }
if ($From) { [Console]::Out.Write("$report`n"); exit 0 }
$sent = Invoke-Program $conf.ssh ($o + @($conf.hub, 'true')) "$report`n"
if ($sent.Code -ne 0) { exit 3 }
if (Test-Off $sent.Out) { [IO.File]::WriteAllText($off, '') }
exit 0
'@, $utf8)
    [IO.File]::WriteAllText($limitsLoop, @'
// Scinco (written by add-pc.ps1): runs hub-limits.ps1 without a window, every few minutes.
var sh = new ActiveXObject('WScript.Shell'), a = WScript.Arguments;
for (;;) {
  sh.Run('"' + a(1) + '" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' + a(2) + '"', 0, true);
  WScript.Sleep(1000 * a(0));
}
'@, $utf8)
    $every = if ("$env:SCINCO_LIMITS_EVERY" -match '\A[1-9][0-9]{0,5}\z') { $env:SCINCO_LIMITS_EVERY } else { '300' }
    $ps = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
    $first = (Invoke-Program $ps @('-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', $limitsJob)).Code
    $mins = [Math]::Max(1, [int]([int]$every / 60))
    if ($first -eq 0) {
      if (Test-Path -LiteralPath $limitsOff) { Say "+ limits: switched off on $hub (the app's settings). The task asks every $mins minutes and sends them again once they are switched on." }
      elseif ((Invoke-Hub $hub $o "head -c 7 .config/scinco/pc-limits/$id.json").Out -eq '{"v":1,') { Say "+ limits: sent to $hub, then every $mins minutes" }
      else { Say "! $hub did not keep this computer's limits: its sshd may be older than OpenSSH 7.2 (no `"restrict`"), or read keys from another file than ~/.ssh/authorized_keys (AuthorizedKeysFile). The task keeps trying." }
    } elseif ($first -eq 2) { Say "! could not read this computer's limits now (is Orca running?). The task tries again every $mins minutes." }
    else { Say "! could not send this computer's limits to $hub now. The task tries again every $mins minutes." }
    $line = (@('//B', '//Nologo', '//E:JScript', $limitsLoop, $every, $ps, $limitsJob) | ForEach-Object { "`"$_`"" }) -join ' '
    $wscript = "$env:SystemRoot\System32\wscript.exe"
    try {
      if ($env:SCINCO_NO_SERVICE) { throw 'SCINCO_NO_SERVICE' }
      $me = [Security.Principal.WindowsIdentity]::GetCurrent().Name
      Register-ScheduledTask -TaskName $limitsTask -Description 'Scinco (https://scinco.dev): the limits of the AI accounts here, to the hub. Remove it with add-pc.ps1 --remove' `
        -Action (New-ScheduledTaskAction -Execute $wscript -Argument $line) -Trigger (New-ScheduledTaskTrigger -AtLogOn -User $me) `
        -Principal (New-ScheduledTaskPrincipal -UserId $me -LogonType Interactive -RunLevel Limited) `
        -Settings (New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew) -Force | Out-Null
      Start-ScheduledTask -TaskName $limitsTask
    } catch {
      Start-Process -FilePath $wscript -ArgumentList $line -WindowStyle Hidden
      if (-not $env:SCINCO_NO_SERVICE) { Say "! no sign-in task ($($_.Exception.Message.Trim())): the limits are sent until this computer restarts" }
    }
    'ok'
  }

  # After a network drop the hub keeps the dead SSH session for many minutes, and with it the tunnel's port, so every
  # new tunnel fails with "Address already in use". So the tunnel's session writes down itself (its sshd process and when
  # that started) and the next try closes exactly that one first. add-pc.sh has the same lines (a test compares them).
  # No quotes in here: they go through the hub's login shell as exec sh -c '...'. /proc is Linux, ps is for macOS.
  $started = 'st() { if [ -r /proc/$1/stat ]; then cut -d\  -f22 /proc/$1/stat; else LC_ALL=C ps -o lstart= -p $1; fi | tr -cd 0-9A-Za-z; }'
  $hold = 'cd; umask 077; mkdir -p .config/scinco; ' + $started + '; echo $PPID $(st $PPID) > .config/scinco/tunnel-PORT.pid; while kill -0 $PPID 2>/dev/null; do sleep 20; done; exit 1'
  $close = 'cd; ' + $started + '; f=.config/scinco/tunnel-PORT.pid; if read p s < $f && [ x$s != x ] && [ x$(st $p) = x$s ]; then kill $p; sleep 1; fi 2>/dev/null; rm -f $f'
  function Get-HubCommand([string]$Script, [string]$P) { "exec sh -c '" + $Script.Replace('PORT', $P) + "'" }

  # Ends the task (or the hidden process) and the ssh it started: exactly the tunnel in the conf file, no other ssh.
  function Stop-Tunnel {
    $t = Get-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue
    if ($t) { Stop-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue; Unregister-ScheduledTask -TaskName $task -Confirm:$false }
    $h = Read-Conf 'hub'; $p = Read-Conf 'hport'
    if ($h -and $p) {
      $mine = @(Get-CimInstance Win32_Process -Filter "Name='wscript.exe' OR Name='ssh.exe'" | Where-Object {
        $_.CommandLine -and $_.CommandLine.Contains("127.0.0.1:${p}:127.0.0.1:") -and $_.CommandLine -match ('(^|[\s"])' + [regex]::Escape($h) + '("|\s|$)')
      })
      # First the one that would start the other again.
      foreach ($x in @($mine | Where-Object Name -eq 'wscript.exe') + @($mine | Where-Object Name -eq 'ssh.exe')) { Stop-Process -Id $x.ProcessId -Force -ErrorAction SilentlyContinue }
    }
    Remove-Item -LiteralPath $guard -Force -ErrorAction SilentlyContinue
  }

  if ($words -contains '--remove') {
    if (-not (Test-Path -LiteralPath $confFile) -and -not (Test-Path -LiteralPath $limitsConf)) { Stop-Here "this computer is not on a hub (no $confFile)" }
    # The hub refusing the job key's line does not stop the rest: the line was said; the end is an error. Another
    # add-pc holding the hub's authorized_keys does: the sign-in key may be the only way in, and the run a minute later
    # needs it to take the line out and to finish the rest.
    $limitsDone = if (Test-Path -LiteralPath $limitsConf) { Remove-Limits } else { 'ok' }
    if ($limitsDone -eq 'busy') { Stop-Here 'nothing else was removed yet: run --remove again in a minute' }
    $limitsLeft = $limitsDone -eq 'refused'
    if (-not (Test-Path -LiteralPath $confFile)) {
      if ($limitsLeft) { Stop-Here "a line of this computer's stays in ~/.ssh/authorized_keys on the hub (above)" }
      return
    }
    $hub = Read-Conf 'hub'; $envId = Read-Conf 'env'; $device = Read-Conf 'device'; $key = Read-Conf 'key'; $mark = Read-Conf 'keymark'
    $loginPublic = if ($mark -and (Test-Path -LiteralPath "$key.pub")) { [IO.File]::ReadAllText("$key.pub").Trim() } else { '' }
    $o = Get-SshOptions $key (Read-Conf 'sshport')
    Stop-Tunnel # first, or it would come back
    [void](Invoke-Program $ssh ($o + @($hub, (Get-HubCommand $close (Read-Conf 'hport')))))
    $clean = if ($envId) { "rc=0; orca environment rm --environment '$envId' >/dev/null || rc=1" } else { 'rc=0' }
    if ($mark) {
      # The last sign-in with this key takes the key's own line out of the hub's list.
      $clean += "`n" + (Get-KeysScript $mark $mark)
    }
    $done = (Invoke-Hub $hub $o "$clean`nexit `$rc").Code
    # 3, 4: the hub would not change its authorized_keys; said, and not a silent success at the end.
    $keysKept = $done -eq 3 -or $done -eq 4
    if ($done -eq 0) { Say "+ removed from $hub" } elseif ($keysKept) {
      Say "! $hub did not change its ~/.ssh/authorized_keys (this computer's key is deleted here). Delete this line from ~/.ssh/authorized_keys on $hub by hand:"
      Say $(if ($loginPublic) { $loginPublic } else { "  the line that ends with $mark" })
    } else {
      Say "! $(if ($done -eq 1) { "$hub did not remove it" } else { "could not reach $hub" }): run there: orca environment rm --environment '$(Read-Conf 'name')'"
      if ($mark -and $done -ne 1) { Say "! and delete the line that ends with $mark from ~/.ssh/authorized_keys there" }
    }
    if ($device) {
      if ($orca -and (Invoke-Program $orca @('pair', 'revoke', $device)).Code -eq 0) { Say '+ pairing revoked here' } else { Say '! could not revoke the pairing: run: orca pair devices' }
    }
    if ($mark) { Remove-Item -LiteralPath $key, "$key.pub" -Force -ErrorAction SilentlyContinue }
    Remove-Item -LiteralPath $confFile -Force
    Say '+ tunnel removed'
    if ($keysKept -or $limitsLeft) { Stop-Here "a line of this computer's stays in ~/.ssh/authorized_keys on $hub (above)" }
    return
  }

  $hub = ''; $name = ''; $port = '6768'; $sshPort = '22'; $only = $false
  for ($i = 0; $i -lt $words.Count; $i++) {
    $w = $words[$i]
    if ($w -eq '--limits-only') { $only = $true }
    elseif ($w -eq '--port') { $i++; $port = $words[$i] }
    elseif ($w -eq '--ssh-port') { $i++; $sshPort = $words[$i] }
    elseif ($w.StartsWith('-')) { Show-Usage }
    elseif (-not $hub) { $hub = $w }
    elseif (-not $name) { $name = $w }
    else { Show-Usage }
  }
  if (-not $hub) { Show-Usage }
  if ($hub -notmatch '\A[A-Za-z0-9_][A-Za-z0-9@._-]*\z') { Stop-Here 'hub must look like user@host' }
  if ("$port" -notmatch '\A[0-9]{1,5}\z') { Stop-Here '--port must be a number' }
  if ("$sshPort" -notmatch '\A[0-9]{1,5}\z') { Stop-Here '--ssh-port must be a number' }
  if (-not $name) { $name = $env:COMPUTERNAME }
  # The name goes through the hub's shell inside single quotes.
  $name = ($name -replace '[''"\\`$\r\n]', '').Trim()
  if ($name.Length -gt 60) { $name = $name.Substring(0, 60) }
  if (-not $name) { Stop-Here 'give this computer a name' }
  Say 'Windows support is beta. Problems: https://github.com/Imperfective/scinco/issues'

  if (-not $orca) { Stop-Here "orca is not on this computer's PATH. In Orca: Settings -> CLI, or install it from https://orca.dev" }
  if ((Invoke-Program $orca @('status', '--json')).Out -notmatch '"reachable":\s*true') { Stop-Here 'Orca is not running here. Open it, then run this again.' }
  if (-not $only) {
    $tcp = New-Object Net.Sockets.TcpClient
    try { $tcp.Connect('127.0.0.1', [int]$port) } catch { Stop-Here "nothing listens on port $port here. Find Orca's port in Settings -> Remote Orca Servers, then add --port <port>." } finally { $tcp.Close() }
  }
  New-Item -ItemType Directory -Force -Path $dir | Out-Null

  # 1. Sign in to the hub without a password: the key that works already, else one made here for this.
  $key = ''; $mark = ''
  $try = Invoke-Hub $hub (Get-SshOptions '' $sshPort) 'echo scinco-ok'
  if ($try.Out -notmatch 'scinco-ok' -and (Test-Path -LiteralPath $keyFile)) {
    $key = $keyFile
    $try = Invoke-Hub $hub (Get-SshOptions $key $sshPort) 'echo scinco-ok'
  }
  if ($try.Out -notmatch 'scinco-ok') {
    $why = $try.Err.Trim()
    if ($why -match 'IDENTIFICATION HAS CHANGED') { Stop-Here "ssh says that $hub is not the computer it knew (its host key changed). If you reinstalled the hub: ssh-keygen -R $($hub -replace '^.*@', ''), then run this again." }
    if ($why -match 'resolve hostname|timed out|refused|unreachable|No route|not known') { Stop-Here "cannot reach ${hub}: $why" }
    if ($why -notmatch 'Permission denied|Host key verification failed') { Stop-Here "ssh $hub does not work, or its shell is not one of macOS or Linux: $why" }
    $key = $keyFile
    $keygen = Join-Path (Split-Path $ssh) 'ssh-keygen.exe'
    if (-not (Test-Path -LiteralPath $keygen)) { $keygen = "$env:SystemRoot\System32\OpenSSH\ssh-keygen.exe" }
    if (-not (Test-Path -LiteralPath $key)) {
      New-Item -ItemType Directory -Force -Path (Split-Path $key) | Out-Null
      $made = Invoke-Program $keygen @('-q', '-t', 'ed25519', '-N', '', '-C', ('scinco-' + [Guid]::NewGuid().ToString('N').Substring(0, 12)), '-f', $key)
      if ($made.Code -ne 0) { Stop-Here "ssh-keygen failed: $($made.Err.Trim())" }
    }
    $public = [IO.File]::ReadAllText("$key.pub").Trim()
    if ($public -notmatch '\Assh-ed25519 [A-Za-z0-9+/=]+ scinco-[0-9a-f]{12}\z') { Stop-Here "$key.pub was not made by this script. Move it away, then run this again." }
    Say "This computer has no key for $hub yet. ssh now asks for the password of $hub, once"
    Say '(the first time it also shows the fingerprint of the hub: compare it, then type yes):'
    $o = @('-o', 'ConnectTimeout=15'); if ($sshPort -ne '22') { $o += '-p', $sshPort }
    # No double quotes in here: 5.1 would drop them.
    & $ssh @o $hub "umask 077; mkdir -p ~/.ssh; printf '\n%s\n' '$public' >> ~/.ssh/authorized_keys"
    if ((Invoke-Hub $hub (Get-SshOptions $key $sshPort) 'echo scinco-ok').Out -notmatch 'scinco-ok') {
      Stop-Here "that did not work. If $hub takes no passwords, add this line to ~/.ssh/authorized_keys there, then run this again:`n$public"
    }
    Say "+ key saved on $hub"
  }
  if ($key) { $mark = ([IO.File]::ReadAllText("$key.pub").Trim() -split ' ')[-1] }
  $o = Get-SshOptions $key $sshPort
  if ((Invoke-Hub $hub $o 'command -v orca').Code -ne 0) { Stop-Here "orca was not found on $hub" }
  Say "+ Orca here, Orca on $hub"

  # A PC the hub already reaches some other way (paired by hand, or an earlier add-pc whose conf is gone): no second
  # entry for it. --limits-only adds only the limits task, and leaves the connection to the hub as it is.
  if ($only) {
    if (-not (Get-PcId $name)) { Stop-Here "$(Get-NameTrouble $name). Rename it in Orca on the hub and give that name here." }
    if (-not (Test-HubHas $name)) { Stop-Here "$hub has no PC named '$name'. Give the name exactly as the glasses show it under PC." }
    # A sign-in key made by add-pc without a tunnel of its own is this task's: --remove takes it away too.
    $loginMark = if ($key -and -not (Test-Path -LiteralPath $confFile)) { $mark } else { '' }
    if ((Install-Limits $name $key $loginMark) -ne 'ok') { Stop-Here 'the limits task was not added' }
    Say "+ ${name}: its limits show on the glasses within a few minutes. The connection to the hub was left as it was."
    return
  }
  if (-not (Test-Path -LiteralPath $confFile) -and (Test-HubHas $name)) {
    Stop-Here "$hub already has a PC named '$name', added some other way. To send it only this computer's limits, run the same line with --limits-only. (A leftover of an earlier add-pc? Remove it on the hub first: orca environment rm --environment '$name')"
  }

  # 2. Running it again (a new name, a new hub) starts clean.
  $oldEnv = Read-Conf 'env'; $oldHub = Read-Conf 'hub'; $oldDevice = Read-Conf 'device'
  $hport = if ($oldHub -eq $hub) { Read-Conf 'hport' } else { '' }
  Stop-Tunnel
  if ($oldEnv) { [void](Invoke-Hub $oldHub (Get-SshOptions (Read-Conf 'key') (Read-Conf 'sshport')) "orca environment rm --environment '$oldEnv' >/dev/null 2>&1") }
  if ($oldDevice) { [void](Invoke-Program $orca @('pair', 'revoke', $oldDevice)) }

  # 3. A free port on the hub's loopback for this computer: ask ssh itself, it fails when the port is taken.
  function Test-HubPort([string]$P) { (Invoke-Program $ssh ($o + @('-o', 'ExitOnForwardFailure=yes', '-R', "127.0.0.1:${P}:127.0.0.1:$port", $hub, 'true'))).Code -eq 0 }
  if ($hport) { [void](Invoke-Program $ssh ($o + @($hub, (Get-HubCommand $close $hport)))) }
  if (-not $hport -or -not (Test-HubPort $hport)) {
    $hport = ''
    $sum = 0; foreach ($b in $utf8.GetBytes($name)) { $sum = ($sum * 31 + $b) % 300 }
    foreach ($n in 0..9) { if (Test-HubPort (47600 + $sum + $n)) { $hport = [string](47600 + $sum + $n); break } }
    if (-not $hport) { Stop-Here "$hub does not allow the tunnel (AllowTcpForwarding in its sshd_config?)" }
  }

  # 4. The tunnel: a task that starts at sign-in, has no window and starts ssh again when it ends.
  $conf = "hub=$hub`nname=$name`nhport=$hport`nsshport=$sshPort`n"
  if ($key) { $conf += "key=$key`nkeymark=$mark`n" }
  [IO.File]::WriteAllText($confFile, $conf, $utf8)
  # The same code as cli/win-hidden.js (a test compares them).
  [IO.File]::WriteAllText($guard, @'
var shell = new ActiveXObject('WScript.Shell'), env = shell.Environment('PROCESS'), first = [], line = [], i, a, m;
for (i = 1; i < WScript.Arguments.length; i++) {
  a = WScript.Arguments(i);
  m = first.length || line.length ? null : /^([A-Z_]+)=([\s\S]*)$/.exec(a);
  if (m) env(m[1]) = m[2];
  else if (a === '--then') { first.push(line.join(' ')); line = []; }
  else line.push('"' + a + '"');
}
for (;;) {
  for (i = 0; i < first.length; i++) shell.Run(first[i], 0, true);
  if (shell.Run(line.join(' '), 0, true) === 0) break;
  WScript.Sleep(1000 * WScript.Arguments(0));
}
'@, $utf8)
  $o2 = @('-n', '-T') + $o + @('-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=3')
  $tunnel = @($ssh) + $o2 + @('-o', 'ExitOnForwardFailure=yes', '-R', "127.0.0.1:${hport}:127.0.0.1:$port", $hub, (Get-HubCommand $hold $hport))
  $line = (@('//B', '//Nologo', '//E:JScript', $guard, '15', $ssh) + $o2 + @($hub, (Get-HubCommand $close $hport), '--then') + $tunnel | ForEach-Object { "`"$_`"" }) -join ' '
  $wscript = "$env:SystemRoot\System32\wscript.exe"
  try {
    if ($env:SCINCO_NO_SERVICE) { throw 'SCINCO_NO_SERVICE' }
    $me = [Security.Principal.WindowsIdentity]::GetCurrent().Name
    Register-ScheduledTask -TaskName $task -Description 'Scinco (https://scinco.dev): SSH tunnel to the hub. Remove it with add-pc.ps1 --remove' `
      -Action (New-ScheduledTaskAction -Execute $wscript -Argument $line) -Trigger (New-ScheduledTaskTrigger -AtLogOn -User $me) `
      -Principal (New-ScheduledTaskPrincipal -UserId $me -LogonType Interactive -RunLevel Limited) `
      -Settings (New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew) -Force | Out-Null
    Start-ScheduledTask -TaskName $task
  } catch {
    Start-Process -FilePath $wscript -ArgumentList $line -WindowStyle Hidden
    Say "! no sign-in task ($($_.Exception.Message.Trim())): the tunnel runs until this computer restarts"
  }
  $up = $false
  foreach ($n in 1..10) {
    if ((Invoke-Hub $hub $o "bash -c '(exec 3<>/dev/tcp/127.0.0.1/$hport) 2>/dev/null'").Code -eq 0) { $up = $true; break }
    Start-Sleep 1
  }
  if (-not $up) { Stop-Here "the tunnel did not come up. Try: ssh $(($tunnel | Select-Object -Skip 1 | Select-Object -SkipLast 1) -join ' ')" }
  Say "+ tunnel: $hub 127.0.0.1:$hport -> here 127.0.0.1:$port"

  # 5. A pairing link from the Orca here, saved in the hub's Orca. Desktop control stays off.
  $offer = Invoke-Program $orca @('pair', '--address', "127.0.0.1:$hport", '--json')
  $link = if ($offer.Out -match '"pairingUrl":\s*("(?:[^"\\]|\\.)*")') { ConvertFrom-Json "[$($Matches[1])]" | Select-Object -First 1 }
  $device = if ($offer.Out -match '"deviceId":\s*"([A-Za-z0-9_-]+)"') { $Matches[1] }
  if (-not $link -or $link -match '[''\s]') { Stop-Here "Orca here gave no pairing link: orca pair --address 127.0.0.1:$hport  (or update Orca, then run this again)" }
  Add-Conf "device=$device"
  $added = Invoke-Hub $hub $o "link='$link'`norca environment add --name '$name' --pairing-code `"`$link`" --json 2>&1"
  # The first id that is an environment's (the reply's own id is "local").
  $envId = if ($added.Out -match '"id":\s*"([0-9a-f-]{36})"') { $Matches[1] }
  if (-not $envId -or $added.Out -match '"ok":\s*false') {
    $message = if ($added.Out -match '"message":\s*"([^"]*)"') { $Matches[1] } else { $added.Err.Trim() }
    Stop-Here "the hub did not save it: $message"
  }
  Add-Conf "env=$envId"
  if ((Invoke-Hub $hub $o "orca bot list --environment '$envId' --json").Out -notmatch '"ok":\s*true') {
    Stop-Here "the hub saved it but cannot reach the Orca here yet. Check that port $port is Orca's, then run this again."
  }
  $limits = Install-Limits $name $key ''
  Say "+ $name is on the hub. It shows up on the glasses under PC within half a minute."
  if ($limits -eq 'refused') { Stop-Here "$hub did not take the limits key (above): the PC is on the hub, its limits are not" }
}
try { Add-ScincoPc @args } catch {
  # The reason is already on the screen: no PowerShell error block after it, but a failing exit code.
  $how = [Environment]::GetCommandLineArgs()
  if ($_.Exception.Message -ne 'This computer was not added.' -or $how -match '^[-/]f(ile)?$') { throw }
  if (($how -match '^[-/]c(ommand)?$') -and -not ($how -match '^[-/]noe')) { exit 1 }
  $global:LASTEXITCODE = 1
}
} @args
