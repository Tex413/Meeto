---
title: What is the setup checklist on the main screen?
product: Meeteor
version: 2.1.0
tags: [setup, checklist, ai]
applies_to: Main screen, setup checklist
---

## Short answer
Until setup is finished, the main screen shows a checklist headed **Get ready for your first meeting** with three steps: **Save your AI key**, **Test the AI connection** and **Allow the microphone**. Each step shows **Done** or a button that opens the right place. When all three are done the checklist disappears.

## Steps
1. **Save your AI key:** select **Open Settings**, choose your provider, paste your OpenAI or Anthropic key and select **Save**. Meeteor shows only whether a key is saved, never the key.
2. **Test the AI connection:** select **Test AI**. Meeteor sends one short test message to your AI provider, and the step turns **Done** only if the provider answers. Changing your key or provider makes you test again.
3. **Allow the microphone:** select **Start listening**. Meeteor first asks everyone for [consent](meeting-consent.md), then your browser asks once to use the microphone: choose **Allow**. If you blocked it earlier, click the padlock beside the address, allow the microphone, then select **Try again**. See [microphone denied](microphone-denied.md).
4. When all three show **Done**, the checklist hides. If a step later stops being true, for example you change your key, it returns.
5. Then enter a session title and select **Record**; see [start a meeting](record-meeting.md).
