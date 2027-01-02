---
title: Can I use LM Studio, Claude Code, Codex or a fully local setup?
product: MinutesBoss
version: 2.1.0
tags: [limitations, privacy, ai-provider]
applies_to: Settings, AI provider
---

## Short answer
LM Studio can be selected; Claude Code and Codex cannot. With **LM Studio (local)**, AI requests go to the LM Studio server your administrator configured, and Web Speech, web research and Microsoft To Do are blocked. MinutesBoss has not yet been verified as fully local, so do not rely on it as such.

## Steps
1. Open **Settings**, choose **LM Studio (local)** under **AI provider**, select **Save**, then **Test AI**. LM Studio must be running with its model loaded.
2. If your organisation does not allow meeting text to leave its network, have your administrator check the installation first. See [Does my meeting data leave my computer?](data-privacy.md).
3. Speech can be handled on your computer: **Whisper** runs locally after its first model download, but **Web Speech** (Chrome) sends audio to the browser vendor.
4. Even with Whisper, the transcript text goes to your AI provider for cards, answers and to-do extraction. With OpenAI or Anthropic, Whisper alone does not make a meeting private.
5. The spoken voice and some screens also download files from the internet. See [What are the known limitations of this version?](known-limitations.md).
6. The browser itself can send data: Microsoft Edge's autofill was seen doing so in a test. See [Does my meeting data leave my computer?](data-privacy.md).
7. Ask your administrator before relying on this app where a cloud service is not allowed.

## If it still does not work
Check [How do I set up and test the AI provider?](configure-ai.md) for key and model problems. An error starting **Local AI (LM Studio)** means the LM Studio server is stopped, has no model loaded or is configured with the wrong address: ask your administrator.
