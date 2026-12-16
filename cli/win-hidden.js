// Windows: runs a program without a window and starts it again until it ends with 0 (JScript for
// wscript.exe, part of every Windows). The sign-in tasks run this, because a task that runs a console
// program directly opens a window. scripts/add-pc.ps1 holds the same code for a PC without Scinco.
//   wscript //B //Nologo //E:JScript win-hidden.js <seconds between starts> [NAME=value ...] <program> [arguments ...]
var shell = new ActiveXObject('WScript.Shell'), env = shell.Environment('PROCESS'), line = [], i, m;
for (i = 1; i < WScript.Arguments.length; i++) {
  m = line.length ? null : /^([A-Z_]+)=([\s\S]*)$/.exec(WScript.Arguments(i));
  if (m) env(m[1]) = m[2];
  else line.push('"' + WScript.Arguments(i) + '"');
}
while (shell.Run(line.join(' '), 0, true) !== 0) WScript.Sleep(1000 * WScript.Arguments(0));
