---
title: What are the known limitations of this version?
product: Meeteor
version: 2.1.0
tags: [limitations, privacy]
applies_to: Settings and live meeting screen
---

## Short answer
<<<<<<< HEAD
There is no local AI backend, guaranteed source citation, typed question box, speaker identification or cross-meeting memory. The consent step uses draft wording that no lawyer has approved, and the room camera is turned off.
=======
The first voice-model download can take several minutes; if it fails, read answers on their cards and the consent announcement aloud. There is no local AI backend, reliable source citation or speaker identification, and earlier meetings reach live cards only if you turn on project memory. The consent step uses draft wording that no lawyer has approved, and the room camera is turned off.
>>>>>>> origin/main

## Steps
1. Do not treat the consent step as proof of consent or of meeting any law; it records the host's statement. Ask a lawyer what your meetings require.
2. Choose only **OpenAI** or **Anthropic (Claude)**. LM Studio, Claude Code and Codex are not available, and meeting text can leave your network.
<<<<<<< HEAD
3. Verify answers and cards. Spoken answers are told to name a document they draw a fact from, but may not, and cards do not name sources. Questions are by voice only.
=======
3. Verify answers and cards; they do not reliably name sources. A recap is written by AI from the transcript, so check it against the transcript. Typed questions work only after consent is recorded.
>>>>>>> origin/main
4. Do not expect **Others only** to keep your words out of cards, or any speaker identification.
5. Use the app for cards and action items. It does not create plans, documents, slides or code changes, and only uploaded documents serve as organisational data. No bot joins Zoom, Teams or Meet.
6. Projects group saved meetings so you can filter, ask and list to-dos for them. Choosing a project before **Record** shows **Last time** and lets you carry open to-dos forward. **Use earlier meetings in this project** is off by default; when you turn it on and confirm, recaps and to-dos (not transcripts) of up to five earlier meetings in that project, about 6,000 characters, go to your AI provider with each live card and answer. It cannot find meetings that use different words from yours, and a meeting without a recap or to-dos adds nothing. After **End**, starting the next meeting on the same page clears the live transcript, cards and to-dos. See [how recurring meetings work](recurring-meetings.md).
7. Review saved to-dos in History and use its separate text export. Each to-do can have an optional owner (free text) and a due date; Meeteor does not send reminders or notify the owner, and owners are names only, not accounts. The open to-dos spreadsheet (.csv) is the only CSV that holds to-dos. CSV contains saved cards only, excluding deleted cards. AI transcript cleanup does not change the saved transcript.
8. An interrupted meeting keeps only what was saved at the last autosave (every 15 seconds); words after that are lost. It needs **Finish this meeting** in History before it counts as ended. A meeting open in another window is not called interrupted for about three minutes after its last save.
9. **Record A/V** and **Generate transcript** need the desktop app; **Web Speech** needs Chrome. The orb is not an avatar.
