---
title: How do I download all my meetings in one file as a backup?
product: Meeteor
version: 2.1.0
tags: [history, export, backup, data]
applies_to: History, All my data
---

## Short answer
Open **History** and select **All my data**. Your browser saves one file named like `meeteor-all-my-data-2026-12-13.json` with every saved meeting: its transcript, cards, to-dos (with owner and due date), recap, project and project note. Nothing is sent to an AI provider.

## Steps
1. Select **History**. **All my data** sits beside **Open to-dos** above the meeting list.
2. Select **All my data**. The download starts at once.
3. Keep the file somewhere safe. It is plain text in JSON format, so any text editor opens it. Each meeting lists its title, start and end time, project, transcript, recap, cards and to-dos. A card that drew on an uploaded document names that file.
4. The file holds only your own account's meetings. It leaves out meetings and cards you deleted, and it never contains your AI keys, your password or license details. An account with no meetings gets a valid file that says `"meeting_count": 0`.
5. You must be signed in. If your session ended, sign in again and repeat.
6. The file is not encrypted and holds everything said in your meetings. Store and share it with care. Deleting a meeting later does not change copies you downloaded; see [data privacy](data-privacy.md).
7. To load the file back into Meeteor on a new PC, after a reinstall or into a fresh account, see [restore my meetings from a backup](restore-backup.md).
8. Uploaded documents themselves, recordings and consent records are not in this file; only the names of documents a card drew on are. For a spreadsheet of cards use **Export CSV**, and for one meeting see [Download recap](download-recap.md).
