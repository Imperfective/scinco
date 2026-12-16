# Scinco Link (VS Code extension spike)

Registers the editor with the Scinco bridge so the glasses can open a file, list/run a task, send a
terminal command (confirmed in the editor unless `scinco.runTerminalWithoutAsking`), or show a
notification. Plain JavaScript, no build step, only stable VS Code APIs, so the same file runs in
VS Code, Cursor, Antigravity, Devin Desktop (Windsurf) and VSCodium.

Try it: `code --extensionDevelopmentPath=$PWD` (or package with `npx @vscode/vsce package`), run
"Scinco: Connect", enter the bridge URL and a pairing code from the phone. Then from anything with a
device token:

```sh
curl -H "authorization: Bearer $T" $BRIDGE/editors
curl -H "authorization: Bearer $T" -H 'content-type: application/json' \
  -d '{"action":"open","args":{"path":"README.md","line":3}}' $BRIDGE/editors/command
```

On the glasses: the bot list gets an "▣ 에디터" row while an editor is attached. Its screen shows the
workspace, the active file and the error / warning counts, and offers 문제 (tap a problem to open the
file at that line), 열린 파일, 작업 실행 and 알림 보내기 (by voice).

## Packaging (built, not published)

```sh
npm run package   # -> scinco-link-<version>.vsix
# VS Code Marketplace (needs a publisher + PAT):   npx @vscode/vsce publish --packagePath scinco-link-0.1.1.vsix
# Open VSX (Cursor, Antigravity, Devin Desktop, VSCodium; needs an open-vsx.org token):
#                                                  npx ovsx publish scinco-link-0.1.1.vsix -p $OVSX_TOKEN
```

Before publishing: the final license (MIT / Apache-2.0 decision), a repository URL, an icon, the
publisher id (`scinco` is a placeholder), and a check of the Marketplace / Open VSX publisher terms.

Bridge side: `bridge/src/integrations/editors.ts`.

## End-to-end test in a real editor (headless)

`node e2e/run.mjs` (VS Code stable) or `node e2e/run.mjs --codium` (VSCodium, the Open VSX build):
downloads the editor and two missing libraries without sudo, starts Xvfb, builds and installs the
.vsix with `--install-extension`, starts a throwaway bridge on port 8798 and checks from the
glasses' side: registration, real TypeScript problems with file:line, open tabs, tasks (one is run
and its output file checked), open-at-line, and that a notification is shown (the extension's
record plus a screenshot in `shots/`). The glasses' editor screen is rendered from those answers.
For scripts, `executeCommand('scinco.connectWith', { url, code })` pairs without input boxes.
Last run (2026-12-16): VS Code 1.151.0 13/13, VSCodium 1.143.17232 13/13.
