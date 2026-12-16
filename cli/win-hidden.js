// Windows: runs a program without a window and starts it again until it ends with 0 (JScript for
// wscript.exe, part of every Windows). The sign-in tasks run this, because a task that runs a console
// program directly opens a window. scripts/add-pc.ps1 holds the same code for a PC without Scinco.
//   wscript //B //Nologo //E:JScript win-hidden.js <seconds between starts> [NAME=value ...] [<program> ... --then] <program> [arguments ...]
// A program before --then runs to its end before every start; its result does not matter.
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
