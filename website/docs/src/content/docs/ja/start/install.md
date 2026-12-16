---
title: ブリッジのインストール
description: macOS、Linux、Windowsに1行でScincoのブリッジを入れます。
sidebar:
  order: 2
---

**ブリッジ**は自分のPCで動く小さなプログラムです。メガネからの指示をPCのエージェントに渡し、返答をメガネに届けます。

## macOS・Linux

ターミナルで実行します。

```sh
curl -fsSL %INSTALL_URL% | sh
```

音声入力が不要なら、末尾を `| sh -s -- --no-voice` に変えてください。

インストーラーは次の作業をします。sudoは使いません。

1. Orcaが起動し、ログイン済みで、Claudeを使えるか確認
2. アプリを `~/.local/share/scinco` に、`scinco` コマンドを `~/.local/bin` に配置
3. cloudflaredを入手し、無料のCloudflareトンネルを開く（アカウント不要）
4. 音声認識（faster-whisper）を専用の環境に導入
5. 最初のボット「%NAME%」を作成し、Orcaに登録
6. 再起動後も自動で立ち上がるようサービスに登録
7. **PCのアドレス**と**6桁のコード**を表示

:::tip[Linuxで、ログインしなくても起動させるには]
`sudo loginctl enable-linger $USER` を一度だけ実行してください。
:::

## Windows <span class="beta">ベータ版</span>

管理者権限は不要です。開いているウィンドウに合わせて、どちらか1行を貼り付けてください。

**PowerShell**（行が `PS C:\>` で始まるウィンドウ）

```powershell
irm %INSTALL_PS1_URL% | iex
```

**コマンド プロンプト（cmd）**（行が `C:\>` で始まるウィンドウ）。この行はPowerShellでも使えます。

```bat
powershell -ExecutionPolicy Bypass -Command "irm %INSTALL_PS1_URL% | iex"
```

音声入力が不要なら、PowerShellで次を実行します。

```powershell
& ([scriptblock]::Create((irm %INSTALL_PS1_URL%))) --no-voice
```

- `scinco` コマンドの場所は `%USERPROFILE%\.local\bin` で、PATHにも追加されます。cmdからインストールした場合は、**新しいウィンドウ**から使えます。
- ブリッジとトンネルはタスク スケジューラに登録され、Windowsにサインインするとウィンドウなしで起動します。
- 音声入力には [Python 3](https://python.org) が必要です。なければ音声だけをオフにしてインストールします。あとで使うには、Pythonを入れてから新しいウィンドウで `scinco setup` を実行します。

:::note[Windows版はベータ版です]
Windows 11で確認しました。実際にサインアウトしてからのサインインと、Windows 10、ARM搭載PC、WSLはまだ確認していません。問題があれば[GitHubのIssues](%GITHUB%/issues)でお知らせください。

まだできないこと:

- サインインする前は起動せず、サインアウトすると止まります。
- WindowsのPCは、ほかのPCをまとめる[ハブ](/ja/multi-pc/)にはなれません。ハブに登録することと、スマホに追加することはできます。
- 会社のポリシーでPowerShellスクリプトやWindows Script Hostが止められているPCでは動きません。
:::

## コマンド

| コマンド | |
|---|---|
| `scinco pair` | 新しい6桁のコードとPCのアドレスを表示 |
| `scinco status` | サービス、トンネル、ボット、接続済みデバイスの状態 |
| `scinco url` | PCのアドレスを表示 |
| `scinco devices` / `scinco revoke <id>` | 接続済みデバイスの一覧 / 接続の解除 |
| `scinco logs` | 最近のログ |
| `scinco start` / `stop` / `restart` | サービスの起動 / 停止 / 再起動 |
| `scinco setup` | 設定をやり直す（デバイスは残ります） |
| `scinco update` | 新しいバージョンを入れる（設定は残ります） |
| `scinco add-pc` | ハブで実行：別のPCに貼り付ける1行を表示 |

## アンインストール

```sh
scinco uninstall          # サービス、アプリ、音声モデルを削除（設定は残す）
scinco uninstall --purge  # 設定と接続済みデバイスも削除
```

ボットのフォルダーは残ります。不要なら自分で削除してください。

次へ：[ペアリング](/ja/start/pairing/)
