---
title: How do I run a spoken daily or weekly briefing?
product: Meeteor
version: 2.1.0
tags: [briefing, voice, action items]
applies_to: Briefing screen
---

## Short answer
Select **Briefing** on the toolbar, choose **Daily** or **Weekly**, then **Start briefing**. The AI assistant reads what your saved meetings hold, and you can ask follow-up questions by typing or talking.

## Steps
1. End any running meeting, then select **Briefing**.
2. Choose **Daily** (the last 24 hours) or **Weekly** (the last 7 days), and all meetings or one project. Open action items are listed however old they are. The page shows the time the figures are from, and marks missing or stale records.
3. To talk, select **Turn mic on**. Read out or play the announcement, type your name, tick that everyone agreed, then select **Start listening**. Talking while the assistant speaks stops its voice.
4. Ask, for example, "what is overdue?", "who owns the first one?", "what about Sam?" or "what did we decide last time?".
5. Say "action item: send the report for Sam by Friday", "decision: we ship on Tuesday", "mark the first one done" or "schedule the next briefing tomorrow at 9". Nothing is saved until you answer **yes** or select **Save**.
6. **Stop talking** interrupts, **Mute voice** keeps the voice silent, and **Mic on · turn off** closes the microphone.
7. Select **End briefing** to hear the recap. **Add to calendar** downloads a file for the next briefing; no invitation is sent.

## The on-screen assistant
The briefing screen shows a drawn assistant that is labelled as an AI. An administrator who has the Avatomic character files can set `AVATOMIC_DIR` to the folder holding `avatomic.js`, `avatomic.wasm` and `robot.avpack` and restart the server to show that character instead. It plays a talking movement while the voice is heard; its mouth is not matched to the sound.

## Your data
A briefing sends nothing to a cloud AI provider and shares nothing. With LM Studio selected you can let it answer free-form questions. Under **Your saved briefings** you can export or delete them; **Keep briefing history** turns saving off. Action items saved in a briefing stay in briefings and are not added to a meeting.
