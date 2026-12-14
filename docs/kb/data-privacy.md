---
title: Does my meeting data leave my computer?
product: Meeteor
version: 2.1.0
tags: [privacy, data, ai]
applies_to: Settings, live meeting screen
---

## Short answer
Yes, it can. This build is not fully local: with an AI key saved, cards, spoken and typed answers, extraction, recaps and transcript cleanup send meeting text to OpenAI or Anthropic, even when you use Whisper.

## Steps
1. Know what is sent to the AI provider: recent transcript, **Context**, matching document excerpts, questions (spoken or typed) and related on-screen card titles. **Summarize** in History sends that meeting's whole saved transcript. **Ask your past meetings** in History sends your question and short excerpts (title, date, transcript, cards, action items, recap) of up to five matching saved meetings; if you chose a [project](projects.md) first, only that project's meetings can be sent. If you turn on **Use earlier meetings in this project** (off by default, confirmed once per project), each live card and spoken answer in that project's meetings also sends the recaps and to-dos of up to five earlier meetings in that project, about 6,000 characters, and the project's standing note is sent like **Context** (see [recurring meetings](recurring-meetings.md)). Searching History, **Open to-dos** and downloading a transcript or recap send nothing to a provider. **AI transcript cleanup** is on by default; clearing it stops only the cleanup requests, not cards or answers.
2. With Anthropic, company names heard in a meeting are also web-searched.
3. **Web Speech** sends audio to the browser vendor's speech service. Use **Whisper** to transcribe on the app's own server instead. In the web app, that server is the hosting server, which also stores your data.
4. **Send tasks** sends open action items to Microsoft.
5. With no AI key saved, these AI requests are not made, and cards, answers, extraction, recaps and cleanup do not work. The app still contacts market, news, model-download and icon services.
6. Each [consent record](meeting-consent.md) stores the typed name of the person who confirmed, with the time and what was announced, alongside the meeting data. Tell that person before they type it.
7. If meeting content must stay on your network, do not save an AI key, do not use **Web Speech** or **Send tasks**, and have your administrator review the installation. This has not been verified as a fully local setup.

**Draft follow-up email** sends the meeting title, date, saved recap, decisions and open to-dos (never the transcript) to your AI provider with your own key; a project draft sends the project name and its open to-dos with owners. Its **Copy** and **Open in mail program** buttons send nothing, and Meeteor never sends the email. **All my data** in History and **Copy recap** send nothing to an AI provider; the first saves a file to your computer, the second copies text to your clipboard. Document passages sent to the AI carry the file name and a short tag such as D1 (the tag is how the AI says which one it used); the label on a card is added on your side from your own documents list. [All my data](download-all-data.md) holds every saved meeting but never your keys or password.

**Restore from backup** (History) uploads a meeteor-all-my-data file from your browser to the Meeteor server you are signed in to (your own computer for the desktop app or a local install, your administrator's server for a hosted one) and saves it into your own account there. It sends nothing to an AI provider or any other address, needs no AI key or consent step, and writes no meeting text to the log. Document names on restored cards are labels only; the documents are not restored, and a name goes to a provider only as described above for cards, when you later use an AI feature on that meeting. Restored meetings are sent to a provider only when you later use an AI feature on them, as for any meeting. See [restore from a backup](restore-backup.md).

**Speaker names** you type in History never leave your computer when saved. They reach OpenAI or Anthropic only inside a transcript that **Summarize** already sends, and as a list of names in a **Draft follow-up email**. Meeteor does not recognise voices or identify anyone itself. A project's **Decisions** list is read from saved recaps and sends nothing; **Write the missing recap** sends those meetings' transcripts like **Summarize**. Restoring the live screen after a reload sends nothing. [All my data](download-all-data.md) also holds the speaker names and each project's decision list. See [name speakers](name-speakers.md).

Saved API keys, transcript text, cards, to-dos and document excerpts are held in the server data directory. The app does not encrypt the database. Deleting a meeting does not change exports or backups; uploaded documents are account-wide and must be removed separately under Documents.
