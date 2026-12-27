# Is the LM Studio backend required before the first sale?

Task #22753, written 2026-11-25. **Decision: yes.** Meeteor is not sold, or described as local, until the LM Studio
backend ships and passes the gate below. The decision applies the owner's charter; it changes no price, code path or
public page.

## Owner action

> The public page `https://meetintel.io/landing` makes local claims this build does not meet. Approve removing them.

It needs the owner because it changes public text, and the owner's 2026-11-25 brief says meetintel.io stays as it is.
Recommendation: remove them now rather than wait for the backend. Fetched 2026-11-25 (HTTP 200), the page contained
"runs entirely on your machine", "No cloud. No subscription", "Bytes sent to the cloud" (shown with 0 in
`landing.html`), "audio ever leaves your machine" and "All processing local". The deployed server's code and checkout
were not inspected.

## Why

- Charter non-negotiables: the backend is switchable between LM Studio, Claude Code and Codex, and with a local backend
  no meeting audio, transcript or organisational data leaves the customer's network.
- The charter's current focus is the working-member loop "fully local", with the backend setting built first. The
  owner's market scan found the defensible ground to be a fully local, botless agent for teams that cannot use cloud
  bots.
- Selling first without the claim would mean selling to a different buyer than the charter describes.
- Claude Code and Codex do not satisfy the local claim here: it rests on a local backend. This record does not decide
  when those two must ship; the charter still requires them.

## What the build does today

Settings offers only OpenAI and Anthropic. Observed by running `server.js` with a fake key and outbound requests
blocked:

| Action | Observed |
| --- | --- |
| Save provider `lmstudio` | Returns `ok`, but saves `openai` without saying so |
| Ask (`/proxy`) | Tries `api.openai.com/v1/chat/completions` |
| Refine a transcript turn (`/transcribe/refine`) | Tries `api.openai.com/v1/chat/completions` |
| Start with an empty data folder | Tries to download the Whisper model from `huggingface.co` |
| Idle for 40 s | Tries `api.eia.gov` and `query1.finance.yahoo.com` (market ticker, BKV quote) |

Read in the code, not run:

- While listening, `maybeAnalyze` sends recent transcript and matching document excerpts through `/proxy`.
- AI transcript cleanup (`aiRefineToggle`) is on by default.
- With the Anthropic provider, `extractEntities` sends transcript to the cloud, and `researchEntity` web-searches the
  company names it finds.
- The optional Web Speech mode uses the browser vendor's speech service (the screen calls it cloud-based).
- Sending tasks to Microsoft To Do sends action-item text to Microsoft Graph.
- In the hosted web mode, audio goes to the server, not only the participant's machine.

Whisper transcription itself runs in the server's own worker.

## Gate for the local claim

All of these, observed on the build that will be sold:

1. LM Studio can be selected in Settings and stays selected. The server address and model name are configuration, not
   fixed in code. An unsupported provider value is rejected, not replaced.
2. Every AI call uses it: cards, spoken answers, Test AI, company extraction and transcript cleanup (`/proxy` and
   `llmComplete`). If LM Studio fails, the user sees an error; nothing falls back to a cloud provider.
3. With it selected, Web Speech, cloud web research and Microsoft To Do sending are blocked by the app, not only hidden.
4. A whole session (screen and server: start, speak, ask, cards, documents, end) is captured at the network level.
   No meeting audio, transcript or organisational data goes outside the customer's network.
5. The claim says only that. It does not say "offline" or "0 bytes": model downloads, the market ticker and news,
   and screen assets from public hosts still use the internet unless they are separately removed or bundled and
   verified. It applies to an installation inside the customer's network, not the hosted web app.

A Docker installation must also be shown to reach LM Studio on its host or the customer's network.

## Implementation status, 2026-12-26

**The gate has FAILED for use in a browser:** Edge sent meeting text to Microsoft (below). The table above describes
the build before the LM Studio backend.

Settings now offers LM Studio. `lm-studio.js` reads `LM_STUDIO_URL` and `LM_STUDIO_MODEL` from the environment or
`DATA_DIR/.env`, connects only to loopback or private-network addresses, forwards no cloud tools and has no cloud
fallback. With LM Studio selected, consent names that server, and the server refuses Web Speech consent and Microsoft
To Do routes. Docker Compose takes its host default from `docker-defaults.env`, which `data/.env` overrides.

| Gate item | State |
| --- | --- |
| 1-3 | Implemented. The stand-in server tests in `tests/lmstudio-gate.node-test.js` passed on 2026-12-26. No real model was used. |
| 4 | **Not observed.** No run with LM Studio has happened. One rehearsal with a stand-in model ran and failed (below); the run after its fixes was not admitted (verification capacity was full). |
| 5 | No local claim was added. The public landing page is unchanged (see Owner action). |
| Docker | **Not observed.** No container was built or run: Docker on SKYNETWIN was not answering and Thunderpeak has none. |

## Rehearsal of 2026-12-26 (stand-in model, not evidence for the gate)

The real `server.js` and page ran in headless Edge with local Whisper. Settings, document upload, consent,
transcription, cards and ending the meeting passed. The spoken question, the typed question and the summary failed.
The causes addressed since, none yet re-run: the capture bar covered the Ask box (`index.html`), the wake word was
missing from the transcript (the question is now spoken first), and the stand-in's summary was not a recap.

Destinations recorded, other than this computer:

| From | Destination | Methods seen |
| --- | --- | --- |
| Server | `huggingface.co`, `us.aws.cdn.hf.co` (model downloads) | read |
| Server | `api.eia.gov`, `www.eia.gov`, `oilprice.com`, `www.rigzone.com` (ticker and news) | read |
| Page | `cdn.jsdelivr.net`, `huggingface.co`, `us.aws.cdn.hf.co` (screen assets and voice) | GET |
| Edge itself | `arc.msn.com`, `www.bing.com`, `edge-consumer-static.azureedge.net`, `wpad`, `edge.microsoft.com` | GET |
| Edge itself | `turing-writingassistance.edge.microsoft.com`, `editor.svc.cloud.microsoft`, `edge.microsoft.com/autofillservice` | **POST** |

The last row fails the gate: these are the browser's text prediction, spelling and autofill services, which can be
sent what is typed. The capture does not hold request bodies, so it cannot say whether they were. The page now opts out
with `spellcheck="false"` and `writingsuggestions="false"`; whether that stops all three is unverified. For the same
reason the browser check looks for meeting text in addresses and headers only. The desktop app is Electron and was not
captured.

Which model: LM Studio listed only `openai/gpt-oss-20b` on 2026-12-26, not the `qwen/qwen3.8-27b` in softBoss's
configuration. Run with the one model it lists (`LM_STUDIO_MODEL`) and record its name here.

The Docker proof must run on a machine that has both Docker and LM Studio (SKYNETWIN once it is restarted):
`LM_STUDIO_MODEL=<listed id> node scripts/lmstudio-capture.js --docker`.

## How to check

Gate item 4, with the resident model already loaded in LM Studio and named in `LM_STUDIO_MODEL` (the script never
loads one):

- `node scripts/lmstudio-capture.js <output-dir>` runs a whole session with invented content, lists every destination
  in the output and `report.json`, and fails if meeting text or an upload could have left the private network.
- `node scripts/lmstudio-capture.js --docker` builds the Dockerfile and requires the container to get an answer from
  LM Studio on its host.

`--stand-in` rehearses either command and is not evidence. The server side of the capture does not see native add-ons
that open their own sockets, or child processes.

For a quicker look, run `node scripts/probe-outbound.js` (about 45 s). `OUTBOUND` lines are attempted destinations; nothing is sent by the
intercepted calls. The probe covers only server `https.request` and `fetch` calls for the steps in the table. It can
show that the gate fails, but passing it does not satisfy item 4.
