---
title: How do I see what was left open last time and use earlier meetings in a recurring meeting?
product: MinutesBoss
version: 2.1.0
tags: [projects, last-time, carry-forward, project-memory, privacy]
applies_to: Main screen, Project box, Last time panel
---

## Short answer
Before you press **Record**, choose the meeting's project in the **Project** box next to the title. A **Last time** panel shows the previous meeting, its recap and the to-dos still open. Tick the to-dos you want and select **Carry chosen into this meeting**. Optionally turn on **Use earlier meetings in this project**; it is off by default, and when it is on, recaps and to-dos from that project's earlier meetings are sent to your AI provider.

## Steps
1. On the main screen, open the **Project** box beside **Record** and choose a project, or select the folder button next to it to make one. Choose **No project** to record without one. The meeting is saved in the project from its first autosave; you do not need to file it in History afterwards.
2. Read **Last time**: the previous meeting's title and date, its recap if you wrote one with **Summarize**, and **Still open**, the to-dos nobody has ticked. A project with no earlier meetings says so. It shows only this project's meetings in your account.
3. In **Still open**, untick any to-do you do not want, then select **Carry chosen into this meeting**. Each carried to-do appears in the live **To-dos** list marked *carried from* the meeting it came from. Ticking it off in the new meeting also closes it in the old one, so it is never open twice. If you remove it from the new meeting, it becomes open in the old one again.
4. In **Project note**, write a short standing note (up to 1,000 characters): purpose, people, jargon. Select **Save note**. It is used like the **Context** box: it is sent to your AI provider with live cards and answers in that project's meetings.
5. To let live cards and spoken answers draw on earlier meetings, tick **Use earlier meetings in this project**. The first time for each project, a box asks you to confirm and names your provider (OpenAI, Anthropic or LM Studio). Select **Yes, use earlier meetings** to continue, or **Keep it off**. Changing your AI provider in Settings asks again.
6. **What is sent when memory is on:** with each live card or spoken answer, the recaps and to-dos of up to five earlier meetings in this project, newest first, at most about 6,000 characters in total. Nothing from other projects, from meetings in no project or from deleted meetings is sent, and neither is any earlier transcript. The line under the box lists which meetings were sent with the last card or answer.
7. When an answer or card used an earlier meeting, it shows **From** and that meeting's title and date. Select it to open that meeting in History. Answers that used no earlier meeting show no label. The AI can still be wrong; check the source.
8. Press **Record**. The panel folds to one line that still says whether memory is on; select **Show Last time and memory** to reopen it, or untick the box to stop sending earlier meetings at once.
9. **Deleting a meeting** removes its text from Last time and from memory straight away. To-dos carried from it stay in the new meeting and say they were carried from a deleted meeting.

If nothing is listed under **Still open**, every to-do from earlier meetings is ticked or carried. If memory will not turn on, save an AI key in Settings first. See [Group meetings into projects](projects.md), [Does my meeting data leave my computer?](data-privacy.md) and [How do I delete a past meeting?](delete-meeting.md).
