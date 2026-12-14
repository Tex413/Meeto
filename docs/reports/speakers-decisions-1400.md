# Restore, speaker names and project decisions: browser test report (1400 px wide)

Run on 2026-12-14 by `python scripts/drive-speakers-decisions.py 1400` against the product run from source (`node server.js`) with the mock AI provider
(`tests/fixtures/flow-provider-preload.js`), in headless Microsoft Edge driven by Playwright. Screenshots (committed): `docs/reports/speakers-decisions-images/s-*-1400.png`.

Stand-ins: no microphone or consent announcement headless, so `mayShareMeetingText` is set to true and the spoken lines and cards are fed through the page's own
`pushTurn()` and `addCards()`. The server, database, routes, prompts sent to the provider (read from the provider log) and every control clicked are the real ones.

## Steps

- [x] two cards are on the live screen, one of them pinned, before the reload
- [x] after the reload both kept cards are back and the deleted card is not
- [x] the pin survived the reload (the pinned card is first)
- [x] the live screen shows End, the meeting title and the "brought it back" note
- [x] the transcript so far is back
- [x] the restored note, End button and cards fit inside the window
- [x] End after a restore saves the meeting as finished
- [x] after End nothing is restored on the next load
- [x] the speaker editor shows Me and Others boxes, Save names and four lines
- [x] lines now read Dana, Client, Jamie, Dana
- [x] the editor fits at this width with nothing clipped
- [x] the names are stored with the meeting
- [x] after a reload the names are still there
- [x] the transcript sent to the AI provider for the recap carries the names
- [x] the follow-up email draft lists Dana and Client
- [x] the project lists the decision from the recap, labelled with its meeting and date
- [x] the meeting with no recap is named plainly
- [x] the decisions panel fits at this width with its buttons visible
- [x] writing the missing recap adds its decision and clears the "No recap yet" list
- [x] both meetings are named in the list
- [x] newest meeting is listed first
- [x] no console errors on the page

## Result

Failures: 0. Console errors: 0.
