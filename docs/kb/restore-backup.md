---
title: How do I restore my meetings from a backup?
product: Meeteor
version: 2.1.0
tags: [history, backup, restore, data, new-pc]
applies_to: History, Restore from backup, sign-in screen
---

## Short answer
Open **History**, select **Restore from backup** and choose the `meeteor-all-my-data-(date).json` file you downloaded with **All my data**. Your meetings come back with their titles, dates, transcripts, recaps, to-dos (owner and due date), cards (pinned state and document names), speaker names, projects, project notes and decisions. Your browser uploads the file to the Meeteor server you are signed in to (your own computer for the desktop app or a local install; your administrator's server for a hosted one) and it is saved in your account there. Nothing is sent to an AI provider or any other address, and no AI key is needed.

## Steps
1. **On your old computer, or before you uninstall:** open **History**, select **All my data** and keep the downloaded file somewhere safe (see [download all my data](download-all-data.md)). You cannot restore a backup you never made.
2. **On the new PC, after a reinstall or on a new account, first get Meeteor running.** Install and start it. Web app: open the address your administrator gave you (a local server on the default port is `http://localhost:7432`), select **Create account** and sign in ([sign-in](sign-in.md)). Desktop app: start it and activate your license if asked ([activate](activate-license.md)); it has no sign-in. Copy the backup file onto this computer.
3. You do **not** need to save an AI key or complete the consent step to restore. Do that later, in **Settings**, when you want new cards, recaps or answers ([get started](getting-started.md)).
4. Select **History**. Beside **All my data** you see **Restore from backup**.
5. Select **Restore from backup** and choose the `.json` file. Beside the button you see the progress ("Reading...", then "Restoring..."), then one result line such as **Added 3 meetings. 1 project added.** The restored meetings appear in the list at once.
6. Restoring the same file again, or a file that overlaps meetings you already have, is safe. Meeteor treats a meeting as already there when it has the same start time and the same transcript (even if you renamed it) and leaves it as it is. The result line tells you how many were added and how many were already there, for example **Added 1 meeting; 2 were already in History and left as they are.**
7. Check your meetings: open one to see its recap, cards and to-dos, and open its **Transcript** tab to see speaker names. Restored meetings behave like any other: you can search, file them in projects, ask about them, export, rename and delete them.

## What a refusal looks like
A file is refused, with a message in red beside the button and nothing changed in History, when it is not JSON, is another product's file, comes from a newer Meeteor, has been cut off or damaged, or is larger than 50 MB. Download a fresh **All my data** file, or update Meeteor, and try again. Meeteor checks the whole file first, so a damaged file never leaves half a restore.

## What restore does not bring back
- **Recordings and uploaded documents.** Only the names of documents a card drew on are in the file. Upload the documents again under **Documents** if you want to ask about them.
- **Consent records, AI keys, your password and license details.** They are never in the file. Save your key in **Settings** and activate your license again.
- **The project memory switch.** Every project comes back with **Use earlier meetings in this project** off; turn it on again and confirm ([recurring meetings](recurring-meetings.md)).
- **Meetings you deleted before making the backup, and deleted cards.** They are not in the file.
- Restored meetings get new internal numbers and always go into the account you are signed in to, whatever account name the file says. A meeting that was never ended when you made the backup comes back as finished, with the text it had. A file made by an older Meeteor restores without speaker lines.
- Document names on restored cards are labels only. They reach a provider only as already described for cards, when you use an AI feature on that meeting.
- A restored meeting is not sent to an AI provider until you ask for something that does that, such as **Summarize** ([data privacy](data-privacy.md)). The file is not encrypted and holds everything said in your meetings, so keep it safe.
