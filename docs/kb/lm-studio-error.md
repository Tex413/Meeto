---
title: How do I fix a "Local AI (LM Studio) error"?
product: MinutesBoss
version: 2.1.0
tags: [troubleshooting, lm-studio, local]
applies_to: Error card, question box, Test AI
---

## Short answer
The message after **LM Studio:** says what failed: the server cannot be reached, the address is refused, no answer came in time, or the model's reply was unusable. Nothing is sent to a cloud provider instead.

## Steps
1. **could not connect** or **the connection failed**: ask your administrator to start LM Studio's server and check the address.
2. **not on this computer or your private network**: the administrator must set a loopback or private-network address. Nothing was sent.
3. **not a valid http or https URL**: the administrator must correct the server address setting.
4. **the request failed with HTTP** a number: read the reason in brackets; check that the configured model is the one loaded.
5. **the request timed out**: the app waits 2 minutes. Ask your administrator about a smaller or faster model, then try again.
6. **used the whole reply limit without answering** or **the reply had no text**: try again; if it repeats, ask your administrator to load a different model.
7. Select **Debug log**, then **Test AI**, to confirm the fix. After changing the server settings, the administrator must restart MinutesBoss.
