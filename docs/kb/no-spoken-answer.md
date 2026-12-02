---
title: Why did Meeteor not answer my spoken question?
product: Meeteor
version: 2.1.0
tags: [troubleshooting, voice, questions]
applies_to: Live meeting screen, wake word badge
---

## Short answer
If a card appeared but you heard nothing, check mute, output volume and the first voice download. Piper synthesizes speech in your browser after downloading its model and phonemization files. The first download can take several minutes. If no card appeared, check the wake word and AI connection.

## Steps
1. Check the wake word on the badge and make sure the app is listening.
2. Look in **Live transcript** to see how your wake word was written. If it is wrong, choose an ordinary first name as the **Wake word** and select **Save**.
3. Pause for at least 8 seconds, then say the wake word and question together.
4. Open **Debug log** and select **Test AI**. Correct any AI error first.
5. If the answer card appeared, make sure **Voice muted · Unmute** is not active, check your speaker output and volume, and allow time for the voice download. The log shows download progress and speech errors.
6. If a model or voice asset download failed, check network access to Hugging Face and jsDelivr, reload, and try again. Read the answer on the card meanwhile. If the consent announcement cannot play, read it aloud and confirm that you did so.
