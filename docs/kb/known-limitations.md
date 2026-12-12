---
title: What are the known limitations of this version?
product: Meeteor
version: 2.1.0
tags: [limitations, privacy]
applies_to: Settings and live meeting screen
---

## Short answer
The first voice-model download can take several minutes; if it fails, read answers on their cards and the consent announcement aloud. There is no local AI backend, reliable source citation, speaker identification or cross-meeting memory. The consent step uses draft wording that no lawyer has approved, and the room camera is turned off.

## Steps
1. Do not treat the consent step as proof of consent or of meeting any law; it records the host's statement. Ask a lawyer what your meetings require.
2. Choose only **OpenAI** or **Anthropic (Claude)**. LM Studio, Claude Code and Codex are not available, and meeting text can leave your network.
3. Verify answers and cards; they do not reliably name sources. A recap is written by AI from the transcript, so check it against the transcript. Typed questions work only after consent is recorded.
4. Do not expect **Others only** to keep your words out of cards, or any speaker identification.
5. Use the app for cards and action items. It does not create plans, documents, slides or code changes, and only uploaded documents serve as organisational data. No bot joins Zoom, Teams or Meet.
6. Projects only group saved meetings so you can filter, ask and list to-dos for them. No project memory carries over into a live meeting. After **End**, starting the next meeting on the same page clears the live transcript, cards and to-dos.
7. Review saved to-dos in History and use its separate text export. CSV contains saved cards only, excluding deleted cards. AI transcript cleanup does not change the saved transcript.
8. An interrupted meeting keeps only what was saved at the last autosave (every 15 seconds); words after that are lost. It needs **Finish this meeting** in History before it counts as ended. A meeting open in another window is not called interrupted for about three minutes after its last save.
9. **Record A/V** and **Generate transcript** need the desktop app; **Web Speech** needs Chrome. The orb is not an avatar.
