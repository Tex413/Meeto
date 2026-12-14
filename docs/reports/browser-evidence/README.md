# Browser evidence (headless Edge, Playwright, mock AI provider, fresh data folder each run)

Every script below starts its own server from source (`node server.js` with `tests/fixtures/flow-provider-preload.js`), drives the real page, and exits 1 on a failed step or a console error. All were rerun on this build; every step printed PASS. The screenshots in this folder are from those runs.

| Row | Command | Screenshots |
| --- | --- | --- |
| P1 follow-up email | `python scripts/drive-follow-up-email.py 700` and `1200` | `fu-*-700.png`, `fu-*-1200.png` |
| P3 checklist, document label, Copy recap, All my data | `python scripts/drive-new-screens.py 800` | `ns-*-800.png` |
| P4, P5 owner and due date | `python scripts/drive-owner-due.py 700 1200` | `owner-due-*-700.png`, `-1200.png` |
| P7 recurring-meeting flow | `python scripts/drive-continuity.py 800` and `1400` (reports in `docs/reports/project-continuity-*.md`) | `c-*-800.png`, `c-*-1400.png` |
| P8, P11 History controls, projects, interrupted meetings | `python scripts/drive-projects.py 900` | `2*-900.png` |
| P13 search, Summarize, Download | `python scripts/drive-history-recap.py 900` | `p7-*.png` |

Stand-ins: no microphone or consent announcement headless (the page's consent test or the live meeting is handled as stated in each script's header). Since a reload now restores the newest open meeting on the live screen, `drive-projects.py` starts two never-ended meetings: the newest is restored and then ended, the older one is the one the Interrupted banner and History flow are about.
