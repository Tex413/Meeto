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
| 1-3 | Implemented. Stand-in tests are in `tests/lmstudio-gate.node-test.js`. |
| 4 | **Failed** in a browser (Edge 159), so for a Docker or web install opened in Edge. **Unknown** for the Electron desktop app: not captured. |
| 5 | No local claim was added. The public landing page is unchanged (see Owner action). |
| Docker | **Passed** on 2026-12-30 on SKYNETWIN with a small model (see [Docker reach result](#docker-reach-result-2026-12-30-task-37834)). |

## Capture of 2026-12-26 (real model)

The real `server.js` and page ran in headless Edge on Thunderpeak with local Whisper and LM Studio. All content was
invented. In one run all nine steps passed: select LM Studio, upload a document, consent, transcribe, cards, spoken
question, typed question, end, summary. In other runs the spoken answer once, and the cards once, timed out.

Model: `openai/gpt-oss-20b`, the only model loaded on this computer. Ruling R4802 names `qwen/qwen3.8-27b`, which was
not listed; no model was loaded or swapped.

**What failed:** Edge's own AI autofill sent `POST https://edge.microsoft.com/autofillservice/core/aiSuggestions`.
Its body, read from a verbose network log, held the meeting title, the Context notes and the name of the person
confirming consent, and Microsoft's reply echoed the title and notes. That run had `autocomplete="off"` added to the
title, to-do and Context fields; the Ask and confirmer fields already had it. It did not stop the request, so the
added attributes were removed. The page's `spellcheck="false"` and `writingsuggestions="false"` did not either. A small
test page did not reproduce the request.

The product's server sent no meeting data out: its only meeting text went to LM Studio at `localhost:1234`.

Every destination in the run where all nine steps passed (unmodified page):

| From | Destination | Methods |
| --- | --- | --- |
| Server | `localhost:1234` (LM Studio, this computer) | connection |
| Server | `huggingface.co`, `us.aws.cdn.hf.co` (model downloads), port 443 | read |
| Server | `api.eia.gov`, `www.eia.gov`, `oilprice.com`, `www.rigzone.com` (ticker and news), port 443 | read |
| Page | `127.0.0.1` (this product, this computer) | GET, POST |
| Page | `cdn.jsdelivr.net`, `huggingface.co`, `us.aws.cdn.hf.co` (screen assets and voice), port 443 | GET |
| Edge itself | `arc.msn.com`, `www.bing.com`, `edge-consumer-static.azureedge.net`, port 443 | GET |
| Edge itself | `edge.microsoft.com`, ports 80 and 443 | GET, **POST** (autofill, above) |
| Edge itself | `wpad` (name lookup only) | none |

Connections logged by address only went to `150.171.28.11` (ports 80 and 443), `150.171.110.5`, `151.101.193.229`,
`20.99.134.80`, `23.198.7.180`, `34.193.216.181` and `52.84.217.102` (port 443).

The server side of the capture does not see native add-ons that open their own sockets, or child processes. The
automatic browser check looks for meeting text in addresses and headers only, and fails any upload outside the network.

Checked on Thunderpeak about 02:50 on 2026-12-27; no capture or container build was run:

- LM Studio listed only `openai/gpt-oss-20b`.
- No Docker engine answered: `docker version` had its connection closed at `127.0.0.1:2375`, and `ssh skynetwin` was
  aborted before sign-in. `amd-halo` has Podman 5.4.2 and could build the Dockerfile, but has not been tried and has
  no route to LM Studio on Thunderpeak set up.
- This checkout had no `node_modules/electron/dist`, so `--desktop` also needs the Electron binary installed
  (`node node_modules/electron/install.js`).

Still to do (2026-12-27):

- Stop the autofill request in Edge and re-run.
- Capture the desktop app: `node scripts/lmstudio-capture.js --desktop <output-dir>`. The option is written but has
  **not been run** (no verification capacity). It runs the unpackaged `main.js`, not the installer, and opens a real
  window, so on the owner's PC run it between 23:00 and 06:00.

The Docker check passed on 2026-12-30 (below). To repeat it, run it on one machine with both Docker and LM Studio. From
Thunderpeak (where `docker` drives SKYNETWIN via `TESTCONTAINERS_HOST_OVERRIDE`), the script instead needs an explicit
non-loopback `LM_STUDIO_URL` reachable from the container; that path has not been observed.

## Docker reach result, 2026-12-30 (task #37834)

**Passed.** A container built from the Dockerfile got an answer from a real model in LM Studio on its own host.

- Host: SKYNETWIN, Docker Engine 29.8.0, Node v24.24.0, source at commit `49262df`.
- Model: `qwen2.5-0.5b-instruct`, a small model already on that machine, not the `qwen/qwen3.8-27b` that ruling R4802
  pins on Thunderpeak. This shows the network path, not answer quality.
- LM Studio's server used its default address (this computer only); no local-network serving was needed.
- Command, with `TESTCONTAINERS_HOST_OVERRIDE`, `LM_STUDIO_URL` and `SOFTBOSS_LOCAL_LLM_URL` unset:
  `LM_STUDIO_MODEL=qwen2.5-0.5b-instruct node scripts/lmstudio-capture.js --docker` (no `--stand-in`).
- Output:

  ```
  PASS  the container got an answer: "OK" (model qwen2.5-0.5b-instruct, host host.docker.internal (192.168.65.254))
  ```

This does not change gate item 4: the whole-session capture is still open.

## Autofill follow-up, 2026-12-27 (task #37832)

**The leak is not fixed.** No product code changed, because no Edge was available to show that a change stops it.

**Recommendation:** on a computer with Edge and LM Studio, try one page-level change first: make the meeting text
fields `contenteditable="plaintext-only"` elements instead of `input` and `textarea`. The reasoning, not yet tested, is
that autofill reads form controls only. If Edge still sends the request, the owner decides whether the local claim for
browser use requires the browser setting below, stated in the admin guide and wherever the claim is made.

**Browser setting:** Microsoft documents the Edge policy `EdgeAutofillMlEnabled` (Edge 132 or later on Windows). When
disabled, "autofill no longer uses cloud-based machine learning models". On Windows it is the `REG_DWORD` value `0`
under `SOFTWARE\Policies\Microsoft\Edge`. The same page says "Applies to a profile that is signed in with a Microsoft
account: No". We have not checked that it stops `aiSuggestions`. Source:
`https://learn.microsoft.com/en-us/deployedge/microsoft-edge-policies/edgeautofillmlenabled` (fetched 2026-12-27).

**Rehearsal in Chromium on Linux** (`--stand-in`, so not evidence about LM Studio, Edge or Google Chrome):

- The check reported three problems, all requests to Google that the browser makes itself: `POST` to
  `accounts.google.com/ListAccounts`, `update.googleapis.com` and `optimizationguide-pa.googleapis.com`. It found no
  meeting text in their addresses or headers; their bodies were not read. A Chrome run is likely to report the same.
- The typed question, end and summary steps failed: the Settings window was open over the page. The cause was the
  script: a new installation opens Settings itself 600 ms after loading, after the script had already closed it. The
  script now waits for that window, and all nine steps pass.
- A later run also reported a `GET` to `cdn.jsdelivr.net` (the voice's `piper_phonemize.data`) as carrying meeting text
  (`42000`). The network log is not kept, so whether that number was meeting text or a chance match is not known.

**Chrome:** the script then started its browser with `AutofillServerCommunication` and `OptimizationHints` disabled,
so a Chrome run that found no autofill request did not show that a user's Chrome sends none. It no longer disables them
(see the check repair below).

## Autofill change and rehearsal, 2026-12-28

**The gate is still not passed.** Every plain text box on the meeting page is now `type="search"`, and the capture
script fills the title before the Context notes. This replaces the `contenteditable` recommendation above.

A rehearsal in Edge on this change (`--stand-in`, so not evidence about LM Studio) passed all nine steps with no
problems. Only `GET` requests went to `edge.microsoft.com`; the autofill `POST` seen on 2026-12-26 did not appear. The
report is in the history at commit `9db0155` (`.capture-before/final/report.json`).

Still unproven, checked about 04:30 on 2026-12-28:

- The real-model browser capture: LM Studio on Thunderpeak listed no loaded model.
- The desktop app capture: not run. The Electron binary is now installed in the checkout used for this task.
- The Docker check: `docker version` on Thunderpeak did not answer within 20 s, and SSH to SKYNETWIN reset the
  connection on two of three tries.

## Check repair, 2026-12-30 (task #38026)

**The gate is still not passed, the real-browser run is outstanding, and the Edge leak is not shown to be fixed.** The
capture script now leaves autofill and form hints on, looks for meeting text only in the network log's strings, and
names the browser it ran in the report's `build`.

A `--stand-in` rehearsal in Chromium on Linux (not evidence about LM Studio, Edge or Google Chrome) passed all nine
steps. It now lists `GET` requests to `content-autofill.googleapis.com`, which the script had hidden. It reported no
meeting text in addresses or headers. It reported three problems, all requests the browser makes itself: `POST` to
`accounts.google.com`, `update.googleapis.com` and `optimizationguide-pa.googleapis.com`. Their bodies were not read.
A Chrome run is likely to report the same, so read its report for meeting text and for where each request came from.

Still needed (task #38080, on Thunderpeak), with the resident model loaded in LM Studio:
`node scripts/lmstudio-capture.js <output-dir>` in Edge, then the same with `EDGE_PATH` set to `chrome.exe`.

## Run attempt, 2027-01-01 (task #37875)

**No capture ran, so the gate is unchanged.** On Thunderpeak:

- `quiet node scripts/lmstudio-capture.js` waited 300 s for verification capacity and exited 75 before the script
  started. This is not a pass or a failure of the capture.
- Google Chrome was not found under `Program Files`, `Program Files (x86)` or the user's `AppData\Local`. The Chrome
  run needs it installed, or a machine that has both Chrome and LM Studio. Playwright's Chromium builds are not Chrome.
- LM Studio's `/v1/models` listed only `openai/gpt-oss-20b`, not the `qwen/qwen3.8-27b` of ruling R4802. No model was
  loaded or swapped. Check which model is resident before the run and name it in `LM_STUDIO_MODEL`.

Still open: the Edge run, whether `aiSuggestions` still occurs with the `type="search"` boxes, the Chrome run, and
whether Settings stays open after the spoken question.

A second attempt the same day ran on `amd-halo` (Linux), not Thunderpeak, and is **not evidence about the gate**:

- Neither Edge nor Google Chrome was found, and `node scripts/lmstudio-capture.js` stopped with `LM Studio does not
  answer at http://localhost:1234/v1`. This run needs a machine that has them.
- `--stand-in` in Chromium (twice) and `node scripts/consent-ui-run.js` (once) stopped with `DevTools timeout:
  Page.navigate`. Chromium rendered a `data:` page. The cause is not known; check that the page loads before relying
  on a rehearsal there.
- `npm test` passed, 368 of 368.

## How to check

### Docker reach retry, 2026-12-28 (task #37834)

The Docker row remains **Unknown**; this retry did not get a real-model answer or print `PASS`.
On Thunderpeak, `lms ps` found no running LM Studio installation, and
`curl.exe --max-time 5 http://127.0.0.1:1234/v1/models` could not connect.
`docker info --format '{{.ServerVersion}}'` could not reach the configured
`127.0.0.1:2375` bridge. `ssh skynetwin hostname` failed name resolution;
connecting directly to its documented tailnet address with the existing key
returned `Permission denied` on port 22. No model was loaded or swapped, and
the real-model `--docker` command was not run without a loaded model and engine.

Retry gate item 4 when the resident model is already loaded and a Docker engine
is reachable from the same execution host. Use the resident model ID from
`lms ps` and an LM Studio URL reachable from the container, then record the
command's real-model `PASS` line here.

On 2026-12-29, a new retry found the same gate unmet. `lms ps` reported no
running LM Studio installation, and `http://127.0.0.1:1234/v1/models` did not
connect. The configured Docker bridge at `127.0.0.1:2375` did not answer;
`docker-up` reported that Docker pipes are denied in this sandbox. Both
`ssh skynetwin` and `nucssh skynetwin` failed name resolution, while direct
SSH to its documented tailnet address was denied on port 22. No model was
loaded or changed. A direct check of Docker's `desktop-linux` context found
that its engine pipe does not exist, and the local Tailscale status pipe was
denied. `node scripts/lmstudio-capture.js --docker` exited 1 with `FAIL Remote
Docker host 100.95.164.53 requires an explicit LM_STUDIO_URL reachable from
the container`; there was no loaded model or reachable LM Studio URL to supply.
No real-model `PASS` was observed.

Gate item 4, with the resident model already loaded in LM Studio and named in `LM_STUDIO_MODEL` (the script never
loads one):

- `node scripts/lmstudio-capture.js <output-dir>` runs a whole session with invented content, lists every destination
  in the output and `report.json`, and fails if meeting text or an upload could have left the private network.
- `--desktop` captures the Electron app instead of `server.js` in Edge.
- `node scripts/lmstudio-capture.js --docker` builds the Dockerfile and requires the container to get an answer from
  LM Studio on its host.

`--stand-in` rehearses either command and is not evidence. The server side of the capture does not see native add-ons
that open their own sockets, or child processes.

For a quicker look, run `node scripts/probe-outbound.js` (about 45 s). `OUTBOUND` lines are attempted destinations; nothing is sent by the
intercepted calls. The probe covers only server `https.request` and `fetch` calls for the steps in the table. It can
show that the gate fails, but passing it does not satisfy item 4.
