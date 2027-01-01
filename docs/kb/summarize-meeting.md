---
title: How do I get a recap of a meeting?
product: MinutesBoss
version: 2.1.0
tags: [history, summary, ai]
applies_to: History, Summarize button
---

## Short answer
<<<<<<< HEAD
Open a saved meeting in **History** and select **Summarize**. MinutesBoss sends the saved transcript to your AI provider with your own key and shows a recap with **Summary**, **Decisions** and **Open questions**. The recap is saved with the meeting.
=======
Open a saved meeting in **History** and select **Summarize**. Meeteor sends the saved transcript to your AI provider (using your own cloud key, or your LM Studio server) and shows a recap with **Summary**, **Decisions** and **Open questions**. The recap is saved with the meeting.
>>>>>>> softboss/work

## Steps
1. Make sure [your AI key is saved](configure-ai.md) in **Settings**.
2. Select **History**, then the meeting.
3. Select **Summarize** and wait; it can take up to a minute.
4. Read the recap above the tabs. If the transcript has no decisions or no open questions, that section says **None recorded in this transcript**.
5. Reopen the meeting later: the saved recap shows again with no new AI call. Select **Summarize again** to replace it.
6. Check the recap against the **Transcript** tab. It is written by AI and can be wrong.
7. If it fails, the message says what to fix. A meeting with no transcript, or fewer than 20 words, cannot be summarized: record a longer meeting or use [Generate transcript](generate-transcript.md). A missing or rejected key: fix it in **Settings**. A provider error: try again later. Nothing is saved after a failure.
8. Deleting the meeting also deletes its recap. Generating a new transcript from a recording removes the old recap.
