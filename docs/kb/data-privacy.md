---
title: Does my meeting data leave my computer?
product: MinutesBoss
version: 2.1.0
tags: [privacy, data, ai]
applies_to: Settings, live meeting screen
---

## Short answer
Yes, it can. This build is not fully local: with OpenAI or Anthropic selected and a key saved, cards, spoken and typed answers, extraction, recaps and transcript cleanup send meeting text to that provider, even when you use Whisper. With **LM Studio (local)** selected, those requests go to your configured LM Studio server instead.

## Steps
1. Know what is sent to the AI provider: recent transcript, **Context**, matching document excerpts, questions (spoken or typed) and related on-screen card titles. **Summarize** in History sends that meeting's whole saved transcript. **Ask your past meetings** in History sends your question and short excerpts (title, date, transcript, cards, action items, recap) of up to five matching saved meetings; if you chose a [project](projects.md) first, only that project's meetings can be sent. If you turn on **Use earlier meetings in this project** (off by default, confirmed once per project), each live card and spoken answer in that project's meetings also sends the recaps and to-dos of up to five earlier meetings in that project, about 6,000 characters, and the project's standing note is sent like **Context** (see [recurring meetings](recurring-meetings.md)). Searching History, **Open to-dos** and downloading a transcript or recap send nothing to a provider. **AI transcript cleanup** is on by default; clearing it stops only the cleanup requests, not cards or answers.
2. With Anthropic, company names heard in a meeting are also web-searched.
3. **Web Speech** sends audio to the browser vendor's speech service. Use **Whisper** to transcribe on the app's own server instead. In the web app, that server is the hosting server, which also stores your data.
4. **Send tasks** sends open action items to Microsoft.
5. With a cloud provider selected and no key saved, these AI requests are not made, and cards, answers, extraction, recaps and cleanup do not work. The app still contacts market, news, model-download and icon services.
6. Each [consent record](meeting-consent.md) stores the typed name of the person who confirmed, with the time and what was announced, alongside the meeting data. Tell that person before they type it.
7. If meeting content must stay on your network, do not use OpenAI or Anthropic, **Web Speech** or **Send tasks**. [LM Studio](use-lm-studio.md) blocks Web Speech, web research and Microsoft To Do. Have your administrator review the installation. This has not been verified as a fully local setup.
8. In the web app, your browser can send data too. In a test on 26 December 2026, Microsoft Edge's AI autofill sent the meeting title, the **Context** notes and the name of the person confirming consent to Microsoft, with LM Studio selected. The text boxes have since been changed to stop this. A rehearsal with a stand-in model then showed no such request, but it has not been confirmed with a real model. Chrome and the desktop app have not been proven either way. For confidential meetings, ask your administrator about the Edge autofill setting before using Edge.

Saved API keys, transcript text, cards, to-dos and document excerpts are held in the server data directory. The app does not encrypt the database. Deleting a meeting does not change exports or backups; uploaded documents are account-wide and must be removed separately under Documents.
