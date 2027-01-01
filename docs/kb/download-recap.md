---
title: How do I download a meeting recap as a Markdown file?
product: MinutesBoss
version: 2.1.0
tags: [history, recap, export]
applies_to: History, Download recap (.md)
---

## Short answer
Open a saved meeting in **History** and select **Download recap (.md)**. Your browser saves a Markdown file named after the meeting, such as `Release review - recap.md`, with the title, date, summary, decisions, open questions, key cards and the action items with their done state. Nothing is sent to an AI provider.

## Steps
1. Select **History**, then the meeting.
2. To include a summary, select [Summarize](summarize-meeting.md) first. Without one, the file says that no recap has been written yet and still lists the cards and action items.
3. Select **Download recap (.md)**.
4. Open the `.md` file in any text editor, or paste it into a notes tool that reads Markdown. Done action items show as `- [x]`, open ones as `- [ ]`.
5. Characters Windows does not allow in file names are replaced by spaces. You must be signed in as the meeting's owner to download it.
6. The recap is written by AI from the transcript and says so at the bottom of the file; check it before sharing. The file leaves the app's protection: store and share it with care. Deleting the meeting does not change copies you downloaded.
7. The file starts with the meeting's current title (see [rename](rename-meeting.md)) and, if it is in a [project](projects.md), a **Project** line. A meeting that was [interrupted](interrupted-meeting.md) and not yet finished carries a note saying so.
