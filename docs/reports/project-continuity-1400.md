# Recurring-meeting flow: browser test report (1400 px wide)

Run on 2026-12-14 by `python scripts/drive-continuity.py 1400` against the product run from source (`node server.js`) with the mock AI provider
(`tests/fixtures/flow-provider-preload.js`), in headless Microsoft Edge driven by Playwright. Screenshots: `docs/reports/browser-evidence/c-*-1400.png`.

Stand-ins: the consent announcement needs a microphone, so the page's `mayShareMeetingText` is set to true; the spoken reply (local Piper voice) is a no-op.
The server, database, routes, prompts sent to the provider (read from the provider log) and every control clicked are the real ones.

## Steps

- [x] the project picker is in the toolbar before Record
- [x] no Last time panel while no project is chosen
- [x] a new project is made and chosen from the live page
- [x] Last time says there are no earlier meetings yet
- [x] meeting 1 is filed in the project from its first save
- [x] meeting 1 ended with two open to-dos
- [x] meeting 1 has a recap
- [x] Last time names the previous meeting and shows its recap
- [x] Last time lists the open to-dos with their meeting
- [x] project memory is off and unticked by default
- [x] visible and inside the window: #liveProject, Record
- [x] Last time panel not clipped
- [x] Still open and the Carry button are not clipped
- [x] Project note box not clipped
- [x] Memory switch and its explanation not clipped
- [x] one chosen to-do carried and labelled with its meeting
- [x] the carried to-do is no longer offered again
- [x] the project note is saved
- [x] the confirmation is fully on screen
- [x] turning memory on asks first and says what is sent and to whom
- [x] memory is on after the confirmation
- [x] carried to-do saved with the new meeting
- [x] the answer card names the earlier meeting by title and date
- [x] the [M1] tag is not shown in the answer
- [x] the provider received the earlier recap
- [x] the live screen says which meetings were sent
- [x] the card link opens the earlier meeting in History
- [x] ticking the carried to-do also closes it in the earlier meeting
- [x] while recording, the strip is folded but says memory is on
- [x] with memory off no earlier meeting text is sent
- [x] an answer that used no earlier meeting has no label
- [x] after deletion Last time no longer shows the deleted meeting
- [x] the carried to-do stays in meeting 2 and says it came from a deleted meeting
- [x] no console errors on the page

## Result

Failures: 0. Console errors: 0.
