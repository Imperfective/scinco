---
title: 安装桥接程序
description: 用一行命令在 macOS、Linux 或 Windows 上安装 Scinco 桥接程序。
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

## Windows <span class="beta">测试版</span>

无需管理员权限。请按你打开的窗口选择一行粘贴。

**PowerShell**（每行以 `PS C:\>` 开头的窗口）

```powershell
irm %INSTALL_PS1_URL% | iex
```

**命令提示符（cmd）**（每行以 `C:\>` 开头的窗口）。这一行在 PowerShell 里也能用。

```bat
powershell -ExecutionPolicy Bypass -Command "irm %INSTALL_PS1_URL% | iex"
```

不需要语音输入的话，在 PowerShell 中运行：

```powershell
& ([scriptblock]::Create((irm %INSTALL_PS1_URL%))) --no-voice
```

- `scinco` 命令位于 `%USERPROFILE%\.local\bin`，并会加入你的 PATH。如果是在 cmd 里安装的，请从**新打开的窗口**开始使用。
- 桥接程序和隧道登记在任务计划程序中，登录 Windows 后会在后台自动启动，不显示窗口。
- 语音输入需要 [Python 3](https://python.org)。没有时只关闭语音，其余照常安装。以后要开启，请安装 Python，再在新窗口中运行 `scinco setup`。

:::note[Windows 版目前是测试版]
已在 Windows 11 上验证。实际注销后重新登录、Windows 10、ARM 电脑和 WSL 尚未验证。遇到问题请到 [GitHub Issues](%GITHUB%/issues) 反馈。

暂不支持：

- 登录之前不会启动，注销后会停止。
- Windows 电脑还不能作为汇集其他电脑的[中心电脑](/zh/multi-pc/)，但可以登记到中心电脑，也可以在手机上直接添加。
- 如果公司策略禁止 PowerShell 脚本或 Windows Script Host，则无法运行。
:::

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
| `scinco update` | 安装新版本（保留设置） |
| `scinco add-pc` | 在中心电脑上：显示要粘贴到其他电脑的一行命令 |

## 卸载

```sh
scinco uninstall          # 删除服务、应用和语音模型（保留设置）
scinco uninstall --purge  # 同时删除设置和已配对设备
```

机器人的文件夹会保留，不需要时请自行删除。

下一步：[配对](/zh/start/pairing/)
