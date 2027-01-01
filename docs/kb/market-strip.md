---
title: What do the market prices and headlines show?
product: MinutesBoss
version: 2.1.0
tags: [market, energy, news]
applies_to: Market strip, stock badge, Stock symbol setting, EIA.gov API Key setting
---

## Short answer
The strip shows WTI Crude, Brent Crude, Henry Hub, NGL Conway and energy headlines; if you save a stock symbol, a badge shows its quote. These are indications, not live trading data, and **NGL Conway is an estimate derived from WTI**.

## Steps
1. Read the strip above the transcription controls. Henry Hub is the published figure adjusted by the app.
2. Point at headlines to pause them; select a linked headline to open it.
3. Select **Refresh market prices** to update prices. It does not refresh headlines.
4. Optionally save your **EIA.gov API Key** in **Settings**; it is used when you refresh. Without it, a rate-limited demo key is used.
5. **Market prices unavailable**, **No energy headlines available** or a stock badge showing your symbol followed by **--** mean that data could not be fetched. Other features still work.
6. The strip's markets cannot be changed on screen.
7. No stock symbol is set to begin with. To show a stock badge, enter a **Stock symbol** in **Settings** and select **Save**; clear the box and save to remove it. The quote comes from Yahoo Finance and is included with the market data sent to your AI provider.
