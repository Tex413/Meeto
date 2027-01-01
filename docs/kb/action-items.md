---
title: How do I create and export action items?
product: MinutesBoss
version: 2.1.0
tags: [tasks, export]
applies_to: To-dos panel, Export action items button
---

## Short answer
Type items, or use **Extract** before you select **End**, then export them before you leave the page.

## Steps
1. Type in **Add action item…** and press Enter or select plus.
2. Or select **Extract** after at least 20 words of transcript. It reads about the last 400 words; the button is then labelled **Extract from transcript**. Review the results. Extract fills **Owner** and **Due** only when the transcript clearly said who and by when (a due date such as "by Friday" is worked out from the meeting's own date); otherwise they stay blank. Check them before relying on them. If you see **Meeting text is sent to AI only while consent is recorded**, consent is not recorded for this meeting: during the meeting, select **Start listening** and record it, then select **Extract**. After **End**, **Extract** is greyed out and its tooltip says to extract before **End**; **Start listening** would start a new meeting and clear the screen, so type the items instead.
3. Check an item when it is done, or select **Remove** to delete it.
4. Optional: under an item, type an **Owner** and pick a **Due** date. Leave them empty if you do not need them; adding an item with only text works as always. An item whose due date has gone by shows the word **Overdue**.
5. Select **Export action items** on the toolbar to download `action-items.txt` with open and completed items, each with its owner and due date when set.
6. For a task file in `.ics` format, select **To Do**, then **Export .ics for Outlook**. This button appears only while no Microsoft client ID is saved, or while **LM Studio (local)** is selected. It contains open items only; import support depends on your other program.
7. To filter by owner, see what is late or save a spreadsheet across meetings, see [How do I set an owner and due date on an action item?](action-item-owner-due.md).
