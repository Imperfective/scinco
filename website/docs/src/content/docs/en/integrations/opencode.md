---
title: OpenCode
description: Use OpenCode from your glasses (beta).
sidebar:
  order: 4
  badge:
    text: Beta
    variant: caution
---

1. Install OpenCode on your PC and sign in once with your own account.
2. On the glasses or the phone, choose **+ New session** or **+ New bot**.
3. Pick **OpenCode** as the agent, pick the project folder, and say the task.

Its questions and approvals appear on the glasses as numbered buttons. The agent runs on your PC with your account, under that tool’s own terms and prices.

OpenCode normally runs things without asking. Started from your glasses, it asks before running commands, editing files, opening web pages and using MCP tools ([read-only commands](/en/security/) run right away). What you denied in your OpenCode settings stays denied, and commands you allowed narrowly, such as `git status *`, are not asked. Subagents (task) are off, because their approval requests do not reach the glasses.

Only folders inside your home folder can be picked.
