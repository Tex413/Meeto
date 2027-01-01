---
title: What are the known limitations of this version?
product: MinutesBoss
version: 2.1.0
tags: [limitations, privacy]
applies_to: Settings and live meeting screen
---

## Short answer
The first spoken answer needs a voice download from the internet that can take several minutes; if it fails, read answers on their cards and the consent announcement aloud. The LM Studio backend is not yet verified as fully local, and there is no guaranteed source citation or speaker identification, and earlier meetings reach live cards only if you turn on project memory. The consent step uses draft wording that no lawyer has approved, and the room camera is turned off.

## Steps
1. Do not treat the consent step as proof of consent or of meeting any law; it records the host's statement. Ask a lawyer what your meetings require.
2. Choose **OpenAI**, **Anthropic (Claude)** or **LM Studio (local)**. Claude Code and Codex are not available. With a cloud provider, meeting text leaves your network.
3. Verify answers and cards. Answers are told to name a document they draw a fact from, but may not, and cards do not name sources. A recap is written by AI from the transcript, so check it against the transcript. Typed questions work only after consent is recorded.
4. Do not expect **Others only** to keep your words out of cards, or any speaker identification.
5. Use the app for cards and action items. It does not create plans, documents, slides or code changes, and only uploaded documents serve as organisational data. No bot joins Zoom, Teams or Meet.
6. Projects group saved meetings so you can filter, ask and list to-dos for them. Choosing a project before **Record** shows **Last time** and lets you carry open to-dos forward. **Use earlier meetings in this project** is off by default; when you turn it on and confirm, recaps and to-dos (not transcripts) of up to five earlier meetings in that project, about 6,000 characters, go to your AI provider with each live card and answer. It cannot find meetings that use different words from yours, and a meeting without a recap or to-dos adds nothing. After **End**, starting the next meeting on the same page clears the live transcript, cards and to-dos. See [how recurring meetings work](recurring-meetings.md).
7. Review saved to-dos in History and use its separate text export. Each to-do can have an optional owner (free text) and a due date; MinutesBoss does not send reminders or notify the owner, and owners are names only, not accounts. The open to-dos spreadsheet (.csv) is the only CSV that holds to-dos. CSV contains saved cards only, excluding deleted cards. AI transcript cleanup does not change the saved transcript.
8. An interrupted meeting keeps only what was saved at the last autosave (every 15 seconds); words after that are lost. It needs **Finish this meeting** in History before it counts as ended. A meeting open in another window is not called interrupted for about three minutes after its last save.
9. Text boxes and on-screen meeting text have no browser spell-check or writing suggestions, so that the text is not sent to the browser's cloud services. Those switches did not stop Microsoft Edge's AI autofill, and the later change for it is [not yet proven](data-privacy.md).
10. **Record A/V** and **Generate transcript** need the desktop app; **Web Speech** needs Chrome. The orb is not an avatar.
11. Pressing **Esc** in a one-line text box, such as the session title, question, action item or search box, clears what is in it.
12. **Extract** works only while the meeting's consent is recorded, so run it before **End**. Afterwards you can only type [action items](action-items.md).
13. A local model can be slow. In testing on one computer, a spoken answer and the cards each timed out in some runs; the app waits 2 minutes. See [LM Studio errors](lm-studio-error.md).
14. A trial upload that is refused shows a code, **Upload failed: trial_doc_limit** or **Upload failed: trial_expired**, not a sentence. See [failed uploads](document-upload-fails.md).
