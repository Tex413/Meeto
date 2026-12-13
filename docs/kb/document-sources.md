---
title: How do I see which uploaded document an answer or card came from?
product: Meeteor
version: 2.1.0
tags: [documents, cards, sources]
applies_to: Live cards, History cards, exports
---

## Short answer
When a card or a spoken answer uses a passage from a document you uploaded, the card shows **From document:** and the file name. Cards that did not use a document show no source. The name is saved with the card and appears in History, the cards CSV, the recap file and the transcript download.

## Steps
1. [Add the document](add-documents.md) under **Documents** before the meeting.
2. During the meeting, cards and answers that use a passage from it show **From document: Price list.txt** under the text.
3. Open the meeting in **History**: the same line appears on each such card.
4. In **Export CSV** the file name is in the `document_source` column. In **Download recap (.md)** it follows the card as *(from document: ...)*, and **Download transcript** lists such cards under **CARDS FROM YOUR DOCUMENTS**.
5. The AI says which excerpt it used and Meeteor checks that the file is one you uploaded. Words like "Source: other.pdf" in speech or inside a document never create a label. The AI can still be wrong about whether it used a passage, so check important facts in the file.
6. Deleting the document later does not remove the name from cards already saved. Your AI provider receives the matching passages with the file name and a short tag such as D1, as it did before; the tag is how it says which passage it used.
