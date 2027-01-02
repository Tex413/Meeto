---
title: How do I switch MinutesBoss to a local model with LM Studio?
product: MinutesBoss
version: 2.1.0
tags: [lm-studio, local, ai-provider, settings]
applies_to: Settings, AI Provider
---

## Short answer
Choose **LM Studio (local)** under **AI Provider** in **Settings** and select **Save**. No key is needed; your administrator sets the server address and model. This setup has not yet been verified as fully local.

## Steps
1. Ask your administrator to confirm that LM Studio is running with the configured model loaded.
2. Select **Settings** (gear) and choose **LM Studio (local)**. The **Model** box cannot be changed there.
3. Select **Save**. If capture is running, it stops and you are asked for [consent](meeting-consent.md) again; the announcement names the LM Studio server.
4. Select **Debug log**, then **Test AI**, and look for **AI test passed**.
5. Use **Whisper** for transcription. **Web Speech** is blocked because it sends audio to the browser vendor.
6. Company web research and [Microsoft To Do](microsoft-to-do.md) are blocked. If the server cannot be used you see an error; MinutesBoss does not fall back to a cloud provider.
7. Market prices, headlines, icons and model downloads still use the internet. Before relying on this where a cloud service is not allowed, have your administrator check the installation.
8. If you use the web app in Microsoft Edge, read the note about Edge autofill in [Does my meeting data leave my computer?](data-privacy.md).
