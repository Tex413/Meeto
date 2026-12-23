---
title: Can I use LM Studio, Claude Code, Codex or a fully local setup?
product: MinutesBoss
version: 2.1.0
tags: [limitations, privacy, ai-provider]
applies_to: Settings, AI provider
---

## Short answer
Not in this version. **AI provider** offers only **OpenAI** and **Anthropic (Claude)**, so meeting text sent for analysis goes to the provider you choose. LM Studio, Claude Code and Codex are not available, and no setting makes the app fully local.

## Steps
1. Open **Settings** and check **AI provider**. Only the two cloud providers are listed.
2. If your organisation does not allow meeting text to leave its network, do not start a meeting with a saved AI key. See [Does my meeting data leave my computer?](data-privacy.md).
3. Speech can be handled on your computer: **Whisper** runs locally after its first model download, but **Web Speech** (Chrome) sends audio to the browser vendor.
4. Even with Whisper, the transcript text goes to your AI provider for cards, answers and to-do extraction. Whisper alone does not make a meeting private.
5. The spoken voice and some screens also download files from the internet. See [What are the known limitations of this version?](known-limitations.md).
6. Ask your administrator before relying on this app where a cloud service is not allowed. Local backends are not available yet; do not plan around a date.

## If it still does not work
Check [How do I set up and test the AI provider?](configure-ai.md) for key and model problems. A request for a local backend is a feature request, not a setup fault.
