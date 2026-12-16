---
title: ブリッジのインストール
description: macOSとLinuxにScincoのブリッジを入れます。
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

Windowsにはまだ対応していません。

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

## アンインストール

```sh
scinco uninstall          # サービス、アプリ、音声モデルを削除（設定は残す）
scinco uninstall --purge  # 設定と接続済みデバイスも削除
```

ボットのフォルダーは残ります。不要なら自分で削除してください。

次へ：[ペアリング](/ja/start/pairing/)
