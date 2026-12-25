---
title: Why did MinutesBoss not answer my spoken question?
product: MinutesBoss
version: 2.1.0
tags: [troubleshooting, voice, questions]
applies_to: Live meeting screen, wake word badge
---

## Short answer
If a card appeared but you heard nothing, the voice may still be downloading (the first use needs the internet and can take several minutes), your computer may be muted, or **Mute voice** may be on. If no card appeared, the wake word may have been transcribed differently, the question may have run into an earlier one, or the AI request failed.

## Steps
1. Check the wake word on the badge and make sure the app is listening.
2. Look in **Live transcript** to see how your wake word was written. If it is wrong, choose an ordinary first name as the **Wake word** and select **Save**.
3. Pause for at least 8 seconds, then say the wake word and question together.
4. Open **Debug log** and select **Test AI**. Correct any AI error first.
5. If a card appeared but you heard nothing, read the answer on the card. Make sure **Voice muted · Unmute** is not active and check your speaker output and volume. The first spoken answer needs a voice download, so connect to the internet and wait for **Piper voice download** to finish in the log; the voice model is then saved for later answers. A **Piper TTS failed** line in the log gives the reason.
6. If a model or voice asset download failed, check network access to Hugging Face and jsDelivr, reload, and try again. Read the answer on the card meanwhile. If the consent announcement cannot play, read it aloud and confirm that you did so.
