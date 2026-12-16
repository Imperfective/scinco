---
title: 安装桥接程序
description: 在 macOS 或 Linux 上安装 Scinco 桥接程序。
sidebar:
  order: 2
---

**桥接程序**是运行在你电脑上的小程序。它把眼镜发来的指令转给电脑上的智能体，再把回答送回眼镜。

## macOS 和 Linux

在终端中运行：

```sh
curl -fsSL %INSTALL_URL% | sh
```

不需要语音输入的话，把结尾换成 `| sh -s -- --no-voice`。

安装程序会完成以下工作，全程不使用 sudo：

1. 确认 Orca 正在运行、已登录，并且可以使用 Claude
2. 把应用放到 `~/.local/share/scinco`，把 `scinco` 命令放到 `~/.local/bin`
3. 下载 cloudflared，打开免费的 Cloudflare 隧道（无需账号）
4. 在独立环境中安装语音识别（faster-whisper）
5. 创建第一个机器人“%NAME%”，并在 Orca 中登记
6. 注册为服务，重启电脑后自动运行
7. 显示**电脑地址**和 **6 位配对码**

:::tip[在 Linux 上无需登录即可启动]
运行一次 `sudo loginctl enable-linger $USER` 即可。
:::

目前还不支持 Windows。

## 命令

| 命令 | |
|---|---|
| `scinco pair` | 显示新的 6 位配对码和电脑地址 |
| `scinco status` | 查看服务、隧道、机器人和已配对设备 |
| `scinco url` | 显示电脑地址 |
| `scinco devices` / `scinco revoke <id>` | 列出已配对设备 / 断开设备 |
| `scinco logs` | 最近的日志 |
| `scinco start` / `stop` / `restart` | 启动 / 停止 / 重启服务 |
| `scinco setup` | 重新设置（保留已配对设备） |

## 卸载

```sh
scinco uninstall          # 删除服务、应用和语音模型（保留设置）
scinco uninstall --purge  # 同时删除设置和已配对设备
```

机器人的文件夹会保留，不需要时请自行删除。

下一步：[配对](/zh/start/pairing/)
