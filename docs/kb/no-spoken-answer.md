---
title: Why did Meeteor not answer my spoken question?
product: Meeteor
version: 2.1.0
tags: [troubleshooting, voice, questions]
applies_to: Live meeting screen, wake word badge
---

## Short answer
If a card appeared but you heard nothing, the voice may still be downloading (the first use needs internet once), your computer may be muted, or **Mute voice** may be on. If no card appeared, the wake word may have been transcribed differently, the question may have run into an earlier one, or the AI request failed.

## Steps
1. Check the wake word on the badge and make sure the app is listening.
2. Look in **Live transcript** to see how your wake word was written. If it is wrong, choose an ordinary first name as the **Wake word** and select **Save**.
3. Pause for at least 8 seconds, then say the wake word and question together.
4. Open **Debug log** and select **Test AI**.
5. If a card appeared but you heard nothing, read the answer on the card. Check that **Mute voice** is off and your computer's volume is up. The first spoken answer needs a one-time voice download, so connect to the internet and wait for **Piper voice download** to finish in the log; later answers use the saved voice. A **Piper TTS failed** line in the log gives the reason.
