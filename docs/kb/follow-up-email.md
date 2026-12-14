---
title: How do I get a follow-up email drafted after a meeting?
product: Meeteor
version: 2.1.0
tags: [history, email, follow-up, to-dos, ai]
applies_to: History, Draft follow-up email
---

## Short answer
Open a finished meeting in **History** and select **Draft follow-up email**, next to **Copy recap**. Your own AI key writes a subject and a short opening; Meeteor adds the decisions and every open to-do with its owner and due date from the saved meeting. The draft appears in a box you can edit. Select **Copy**, or **Open in mail program** to start an email there. Meeteor never sends the email itself.

## Steps
1. Select **History**, then the meeting. The button shows when the meeting is finished and has a recap or at least one open to-do. If it has neither, select [Summarize](summarize-meeting.md) first or add a to-do.
2. Select **Draft follow-up email**. The box opens under the buttons with a subject line and a message.
3. Change anything you like in the **Subject** and **Message** boxes.
4. Select **Copy** to put the subject and message on your clipboard, then paste into any email. Or select **Open in mail program** to open your default mail program with the subject and message filled in; add the recipients there.
5. A very long message is cut at a line end in the mail link, because mail programs refuse very long links. When that happens, Meeteor copies the full text to your clipboard and says so; paste it over the message in your mail program.

## For a whole project
Choose a project in the **Project** box at the top of History, then select **Draft project follow-up email**. It lists the open to-dos of every meeting in that project, grouped by owner (to-dos with no owner come last), in the same editor.

## What leaves your computer
The draft is written by the AI provider you chose (OpenAI or Anthropic) with your own saved key. Only the meeting title, date, saved recap, decisions and open to-dos (owner and due date included) are sent. The transcript, cards, documents and ticked-off to-dos are not sent. For a project draft, the project name and the open to-dos with their owners are sent. **Copy** and **Open in mail program** send nothing to the AI provider.

## If the draft fails
- **No key saved:** the message says to open Settings and add your key. A draft built on your computer without AI is shown anyway, with the recap, decisions and open to-dos, so you do not have to retype anything.
- **Key rejected or provider down:** the message says which, and the same no-AI draft is shown. Fix the key in Settings, or try again later, then select **Draft follow-up email** again.
- Check the draft before you send it. To-dos you ticked as done are left out. Owner and due date appear only when you set them.

## Related
- [Copy a meeting recap](copy-recap.md)
- [Open to-dos](open-todos.md)
- [Data privacy](data-privacy.md)
- Meeteor does not send email or reminders itself; it only writes the draft.
