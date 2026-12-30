# Meeteor administrator guide

Supported application runtime: **2.1.0** (`GET /version`). Meeteor's package and Windows installer carry the label `Meetintel` and version `2.0.0`; the Docker image and Compose service are named `meetintel`. The admin console, desktop window title, license keys, password-reset email and some file names use the same label, and this guide quotes it only where you need to match it exactly. `Meeto` is an earlier name retained in `MEETO_BASE_URL` and the launcher filename. These labels do not mark a separate product or release. Source web defaults to port **7432**; desktop defaults to **7433**.

## Read before you deploy

- **Network exposure.** Outside desktop mode the server listens on all network interfaces. Anyone who can reach the web app can create an account. Compose publishes port 7432 on the host. Limit access with a firewall or private network.
- **The desktop app has no login.** Its embedded server (default port 7433) listens only on `127.0.0.1`, so other computers cannot connect to it. Any program on the same computer that connects acts as the local user. It answers `403 forbidden` to requests whose `Host` is not a loopback address, to requests whose `Origin` (when sent) is not the address they were sent to (including pages on other localhost ports), to cross-site browser requests and to proxied requests. Never put a proxy or tunnel in front of it.
- **Not a local-only product.** With a cloud provider selected, meeting text is sent to OpenAI or Anthropic. See "What leaves your computer" in the [user manual](user-manual/README.md). LM Studio is selectable but has not passed the [local-claim gate](decisions/local-ai-backend-pre-sale.md); Claude Code and Codex are not selectable. Do not advertise a fully local AI backend or zero outbound meeting data for this build.
- **Edge autofill can send meeting text to Microsoft.** A capture on 2026-12-26 (Edge 159, real LM Studio model) saw the meeting title, Context notes and consent confirmer's name go to `edge.microsoft.com`. Plain text boxes are now `type="search"`; a later rehearsal with a stand-in model showed no such request, but no real-model run has confirmed it. For Windows users who need certainty, Microsoft documents the Edge policy `EdgeAutofillMlEnabled` (`REG_DWORD` `0` under `SOFTWARE\Policies\Microsoft\Edge`) to turn off cloud-based autofill models; Microsoft says it does not apply to a profile signed in with a Microsoft account, and we have not checked that it stops this request. Chrome and the desktop app are not proven either way.
- **Checking outbound traffic (source checkout).** With Edge installed and a model already loaded in LM Studio, `node scripts/lmstudio-capture.js <output folder>` runs an invented meeting and lists every destination. Set `LM_STUDIO_URL` and `LM_STUDIO_MODEL` first. Adding `--docker` instead checks that a container built from the Dockerfile reaches LM Studio; that passed on 2026-12-30 on one Windows computer running both, with a small test model. See [how to check](decisions/local-ai-backend-pre-sale.md#how-to-check).
- **LM Studio.** Set `LM_STUDIO_URL` and `LM_STUDIO_MODEL` in the environment or in `DATA_DIR/.env` (the environment wins), then restart. The defaults are `http://localhost:1234/v1` and `qwen/qwen3.8-27b`; name the model LM Studio has loaded. The address must resolve only to loopback or private-network addresses (10.x, 172.16–31.x, 192.168.x, link-local or IPv6 local), or nothing is sent. Docker Compose defaults to the Docker host, `http://host.docker.internal:1234/v1` (`docker-defaults.env`), and `data/.env` overrides it. For another machine, use its private address and let LM Studio serve the local network. On Linux, LM Studio must listen on an address the container can reach, not only `127.0.0.1`. A request times out after 2 minutes. With LM Studio selected, Web Speech, web research and Microsoft To Do are refused and nothing falls back to a cloud provider; see [the error article](kb/lm-studio-error.md).
- **Consent step.** The app announces itself and waits for the host to record that everyone present agreed before normal meeting capture. For **Record A/V**, the host can first start a short microphone clip of the announcement and answers; the app discards it on decline. The server rejects transcription and recording uploads without a consent record. The wording is a draft that no lawyer has approved, and the record is not proof of consent. Your organisation remains responsible for notice and consent.
- **Room camera.** It is turned off. For development only, `ROOM_CAMERA_DEV=1` enables it, but never with `NODE_ENV=production` or in a packaged desktop app. Do not enable it in a sold or demonstrated build.

## Install

### Requirements

Use Node.js 24 with npm for a source installation, or Docker with Compose. The container image also uses Node.js 24. The server needs outbound internet access for AI calls and for the first download of the transcription and document-indexing models, which are cached under `DATA_DIR/models`. Users' browsers need access to the icon, voice and camera-model hosts listed in the user manual.

**Spoken voice.** The spoken answer uses the Piper voice `en_US-norman-medium`, chosen because its licence allows commercial use. The browser downloads the voice file once and keeps it; the speech runtime itself (`onnxruntime-web`, pinned to 1.18.0 in `package.json`) is served by the Meeteor server from `/vendor/onnxruntime-web/`, with `/vendor/piper-ort-shim.js` pointing Piper at it, so only the voice file needs the internet. Do not upgrade `onnxruntime-web` without testing a spoken answer: the voice models failed to load on version 1.29. If users report no voice, ask them to open **Debug log** and look for a **Piper TTS failed** line.

### Docker Compose

1. Copy or clone the repository.
2. Create `data/.env`. Compose requires the file to exist. Add only the settings you use, as described under [Configure](#configure). Restrict who can read it.
3. Set `PUBLIC_URL` in the shell that runs Compose, or in a `.env` file **beside `docker-compose.yml`**. For a local-only installation use `http://localhost:7432`. If you set nothing, Compose uses `http://localhost:7432`. Set your own HTTPS address if users connect from another computer. Compose's `environment` entry overrides `data/.env` for the container, so putting `PUBLIC_URL` only in `data/.env` does not change external links.
4. Run `docker compose up -d --build`.
5. Run `docker compose ps` and wait for the service to be healthy.
6. Open `http://localhost:7432/version` and confirm version `2.1.0`. `http://localhost:7432/auth/status` is the address the health check uses.
7. Open `http://localhost:7432` and create the first account.

Microphone and camera access in browsers generally requires HTTPS for any address other than `localhost`. Provide HTTPS if people connect from other computers.

The service stores everything in the host's `./data` directory, mounted at `/app/data`.

The optional `tunnel` profile starts `cloudflared` (`docker compose --profile tunnel up -d --build`). The Compose command reads its configuration from `data/cloudflared/config.yml`, so you must supply that file and whatever it references. This is a locally managed tunnel configuration, not a `TUNNEL_TOKEN` setup. This optional procedure has not been tested here.

### From source

1. In the repository folder, run `npm ci --no-audit --no-fund`.
2. Optionally create `data/.env` (see [Configure](#configure)).
3. Run `npm start`.
4. Open `http://localhost:7432`. Check `/version` for runtime `2.1.0`.
5. Follow [Run the first meeting](#run-the-first-meeting) below.

### Run the first meeting

1. In Chrome, create an account on **Create account**, or sign in. Open **Settings**, choose **OpenAI** or **Anthropic (Claude)** and a model, paste the matching provider key, and select **Save**. For a local model, choose **LM Studio (local)** instead; no key is needed. Provider charges are separate. Keys are held in the server database.
2. Select **Debug log** and **Test AI**. Confirm **AI test passed**; if an error card appears, correct the key or provider access first.
3. Enter a **Session title**, optionally add **Context** or **Documents**, and select **Record**. Next to **STT**, choose **Web Speech** for Chrome or **Whisper** for server-side transcription. Whisper needs a model download on first use.
4. Select **Start listening**, complete **Consent before capture** with everyone present, and allow microphone access. Read the announcement aloud if playback is unavailable. Check that spoken words appear in **Live transcript**.
5. Speak several sentences and wait an analysis interval (20 seconds by default). Ask a question by saying the displayed wake word (default **Craig**) and the question together. Pause at least 8 seconds before the next question. Keep **Mute voice** off for playback; also check the **board member** answer card.
6. After at least 20 transcript words, select **Extract** under **To-dos**, review the results, and select **Export action items** to download the text list. Extract before End, while consent remains active.
7. Select **Stop**, wait for the last words, then **End**. Open **History** and the meeting; review **Transcript**, **Cards** and **To-dos**. **Export to-dos** exports the saved list; toolbar **Export CSV** exports saved card rows, excluding deleted cards.
8. Delete the sample using the trash button in History and confirm it disappears. Uploaded context documents are account-wide, so remove unwanted files separately under **Documents**. Exports and backups are separate copies. Sign out with the toolbar lock icon.

The [user manual](user-manual/README.md) describes the controls, the trial limits, and each data flow.

### Desktop app

- `npm run desktop` starts the Electron app from source. An unpackaged build skips the license check and opens developer tools; use it only for testing.
- `npm run dist` builds the Windows installer into `dist/`. Packaging does not test the build. Installer packaging was not exercised while writing this guide.
- A packaged app shows the activation screen until a valid license key is saved.
- The local server uses port 7433 unless `PORT` is set. If another program already uses `127.0.0.1` on that port, the app shows an error and quits; it does not close that program. Opening the app a second time focuses the running window.
- Data is in a `data` folder under Electron's `userData` directory for the app. The `Database ready:` line in `meetintel.log` shows the path.

## Configure

### Where settings are read from

| Setting | Read from | Purpose |
| --- | --- | --- |
| `PORT` | Process environment | Server port. Default 7432. |
| `LM_STUDIO_URL`, `LM_STUDIO_MODEL` | Process environment, then `DATA_DIR/.env` | Local AI server address and model. Read at startup. |
| `PUBLIC_URL`, else `APP_URL` | Process environment, then `DATA_DIR/.env` | Base address for password-reset and checkout links. Default `http://localhost:<PORT>`. |
| `DATA_DIR` | Process environment | Data directory. Default `data` in the application folder. |
| `MEETEOR_LICENSE_SIGNING_PEM` | Process environment | License signing key. Needed only on the server that issues keys. |
| `MEETEOR_ADMIN_EMAIL` | Process environment or `DATA_DIR/.env` | The one account allowed to use `/admin`. |
| `LOCAL_CONTROL_TOKEN`, `LOCAL_CONTROL_ALLOW_TOKENLESS` | Process environment or `DATA_DIR/.env` | Remote start and stop. Read at startup. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | `DATA_DIR/.env` | Password-reset email. |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | `DATA_DIR/.env` | Checkout and webhook. Can also be saved from the admin console. |
| `EIA_API_KEY` | `DATA_DIR/.env` | Server-wide market data key. A user's own key in Settings takes precedence for manual refresh. |

For settings that support both sources in the table, process environment settings take precedence over `DATA_DIR/.env`. Set `PUBLIC_URL` to the address that users can actually open so reset links point to the right installation.

Use `.env.example` as a list of optional settings. Commented lines are ignored; uncomment and fill only the settings you intend to use. There is no `LICENSE_SECRET` shared-secret license system in this build.

Handle every secret through your approved vault process. Never put a secret value in help material, tickets or chat.

AI provider, cloud model and API keys are per account and are entered by each user in **Settings**. They are stored in the database in the data directory, so protect that directory.

### Set up the administrator

1. Register the administrator's account in the web app **first**.
2. Set `MEETEOR_ADMIN_EMAIL` to that account's email address.
3. Restart the server if you set it in the process environment. For Compose, run `docker compose up -d --force-recreate`.
4. Sign in with that account and open `/admin`.

While the setting is empty, nobody has access. Other accounts receive **Administrator access required**. Register before you set the name, so that nobody else can register that address first; the app does not verify email ownership.

### Password-reset email

1. Add the SMTP settings to `DATA_DIR/.env`. The port defaults to 587; port 465 uses a secure connection. Set `SMTP_FROM`, otherwise a default sender address that is not yours is used.
2. Request a reset for a test account and confirm the email arrives with a link that opens your server.

**Without `SMTP_HOST`, the reset link is written to the server log** and appears in the admin console. Anyone who can read the log can use a live link, so protect logs.

### Remote start and stop (Stream Deck, MCP)

The server exposes `POST /api/local/start-recording`, `POST /api/local/stop-recording` and the event stream `GET /api/local/events`. They start and stop **listening** in open app windows. A start never gives consent: without it, a window only opens the consent dialog. All three accept only direct loopback requests; requests with proxy headers or a non-local `Host` or `Origin` are refused. The desktop app is stricter: an `Origin`, when sent, must be the address the request was sent to.

| Server | `LOCAL_CONTROL_TOKEN` | Public address (`PUBLIC_URL`/`APP_URL`) | Start and stop |
| --- | --- | --- | --- |
| Any | Set | Any | Allowed with `Authorization: Bearer <token>` |
| Desktop app | Not set | Not set or loopback | Allowed without a token |
| Source or Docker with `LOCAL_CONTROL_ALLOW_TOKENLESS=1` | Not set | Not set or loopback | Allowed without a token |
| Source or Docker without that opt-in | Not set | Not set or loopback | Refused (`local_control_token_required`) |
| Any | Not set | Not loopback | Refused |

1. Set a long random `LOCAL_CONTROL_TOKEN` and restart.
2. For MCP, set the same token in the MCP server's own environment (it does not read `DATA_DIR/.env`).
3. Set `MEETO_BASE_URL` for the MCP server. The default is `http://127.0.0.1:7432`; use port 7433 for the desktop app.
4. Configure the MCP client to run `node <application folder>/mcp-server.js`, or run `npm run mcp`.
5. With an app window open and signed in, test a start and a stop, and watch the screen. A successful response does not prove that a window received it; the response's `listeners` value shows how many were connected.

**Any deployment behind a proxy or tunnel must use a token and must not set the tokenless opt-in**, because some proxies make outside requests look local. The event stream takes no token. The command is sent to every connected window, not to one user.

**Docker:** a request from the host through a published container port normally reaches the app from a container-network address, not loopback, so expect these routes to be refused under the supplied Compose file. This was not tested here. Use a source or desktop installation for remote start and stop.

### Licensing and checkout

- License keys are signed with an Ed25519 private key, delivered through SecretsBoss as `MEETEOR_LICENSE_SIGNING_PEM`. It must pair with the public key built into the app. Without a matching key, no keys are issued and checkout does not open. Deliver it only to the server that issues keys.
- `tools/sign-license.js` is an offline signing utility that reads a private key file. Use it only under your approved secret-handling procedure.
- Checkout needs `STRIPE_SECRET_KEY` and a ready signing key. The success page issues the key for a paid checkout created by this application, and shows the same key if reloaded. Treat that page's address as sensitive.
- **The app does not email license keys.** The webhook route verifies the signature when both Stripe settings are present and logs the event type; it does not issue or deliver a key. A buyer who loses the success page needs your support process.
- Users activate from the trial dialog or the desktop activation screen. The checkout confirmation page explains those paths.
- Prices are written in the application code and shown on the landing and admin pages. AI-provider usage is separate. No automatic app-update service, refund processing, or renewal-key delivery is built in.
- Replacing the signing key requires a new app release with the matching public key. Keys signed with the old key stop working in that release.

### Trial limits and automatic deletion

Web accounts get 20 minutes of Whisper-transcribed audio and 2 document uploads. **The server automatically deletes the meetings, cards, cached research, recordings and documents of trial accounts about 7 days after the trial time is used up.** It checks hourly while running. If a recording file cannot be deleted, that meeting is kept, the failure is written to `meetintel.log`, and the account is tried again on the next hourly run until every meeting is gone. The account itself remains and is marked **deleted** in the admin user list. Tell trial users, and back up if your policy requires recovery.

### Logs and meeting data

The server writes `DATA_DIR/meetintel.log` and standard output. It does not write transcript text there. Earlier builds did, so at each start the server replaces transcript text in that file with `[redacted]`. If it cannot, it logs a warning and starts anyway; fix the file's permissions and restart, or delete the file. This does not reach copies elsewhere, such as container logs, captured console output or backups. Delete any that cover builds that logged transcripts; recreating the Compose container discards its container log. The log can still contain account email addresses and, without SMTP, password-reset links.

**Interrupted meetings.** A meeting that is never ended (the app or browser closed or crashed) keeps the text from its last autosave, made every 15 seconds. History shows it as **Interrupted** once it has gone 180 seconds without a save, and the customer ends it with **Finish this meeting**. `MEETEOR_LIVE_WINDOW_SECONDS` in the process environment changes those 180 seconds; it is meant for testing.

**Deleting a meeting** removes its record, its saved recap, cards, cached research, consent records and recording files. If the recording file cannot be deleted, the app reports an error and keeps the meeting. Backups, logs and downloaded exports are not changed.

## Use the admin console

1. Sign in with the administrator account and open `/admin`.
2. **Overview:** check **Server running**, the counts for meetings and cards and documents, database size, uptime, and whether **Stripe** and **License signing** are ready.
3. **License Keys:** under **Generate Key**, choose the **Lifetime** or **Annual** plan, select **Generate**, then **Copy key** and deliver it through your approved process. To check a key, paste it under **Verify Key** and select **Verify**.
4. **Users:** review email, tier, trial time used and join date.
   - **Grant lifetime** (shown for accounts that are not paid) issues a lifetime license to that account. It needs a ready signing key.
   - **Reset pwd** asks you to type a new password of at least 6 characters and **sets it immediately**. It does not send an email. Give the password to the user privately and ask them to change it with **Forgot password?**
   - **Pending Password Resets** appears when users have unexpired reset links. Use **Copy** to deliver a link through an approved private channel, only after confirming who is asking.
5. **Stripe:** view masked status. To change it, enter the secret key and webhook secret through your approved process and select **Save Stripe config**. The page shows a webhook address on `meetintel.io`; use your own server's `/stripe/webhook` address, with the `checkout.session.completed` event.
6. **Settings:** **Sign out of Meetintel** ends your session after confirmation. **Back to App** returns to the main screen.

## Upgrade

No migration command or automatic rollback exists in this repository. The server adds missing database columns when it starts (the recurring-meeting feature adds a project note, a project-memory setting and its confirmation, and a card's source meetings; old meetings open and export unchanged, and project memory stays off until a customer turns it on). Test an upgrade on a copy of the data first.

1. Record the `version` and `build` from `/version`, and keep a restorable copy of the current source or image.
2. Tell users, end active meetings, and stop capture. A restart signs everyone out.
3. Stop the application. For Compose, run `docker compose down`; the `data` directory stays on disk.
4. Back up the data directory as described below.
5. Install the new version:
   - **Compose:** update the source, check your `PUBLIC_URL` setting, then run `docker compose up -d --build`.
   - **Source:** update the source, run `npm ci --no-audit --no-fund`, then `npm start`.
   - **Desktop:** close the app and run the new installer.
6. Check `/version`, `/auth/status`, sign-in, a saved meeting, a document, and (desktop) a recording and the license.
7. If a check fails, stop the app and restore the previous application build **and** the backed-up data together.

When upgrading an older Docker installation, set `PUBLIC_URL` yourself: the Compose file no longer defaults to `https://meetintel.io`, so without it reset and checkout links point to `http://localhost:7432`. The tunnel profile reads `data/cloudflared/config.yml`; it does not use `TUNNEL_TOKEN`.

After an upgrade that changes a screen, command or limitation, update the help files and reload them into the support tool ([help index](kb/README.md)).

### Load the help files into the live Sulenna server

This step is for the publisher of the help files. Set `AGENTA_URL` to `https://app.sulenna.com` first.

1. With `AGENTA_SERVICE_KEY` set in the environment, run `node scripts/kb-sync.js --stage`.
2. A Sulenna operator approves the articles in the Sulenna console. Answers do not use them until then. This also applies each time you stage again.
3. Run `node scripts/kb-sync.js --verify`. It needs no key and fails if an answer cites the wrong article.

Details and limits are in [Load into Sulenna](kb/README.md#load-into-sulenna).

## Backup and restore

The data directory (`DATA_DIR`) contains:

| Item | Contents |
| --- | --- |
| `meetintel.sqlite` | Accounts, settings including saved API keys and Microsoft sign-in tokens, meetings, transcripts, saved recaps, cards, to-dos, document text |
| `documents/` | Folder the app creates; uploaded document text is held in the database |
| `recordings/` | Desktop A/V recordings |
| `models/` | Downloaded transcription and indexing models; can be downloaded again |
| `.env` | Server configuration, which can contain secrets |
| `license.key` | Desktop license, when activated |
| `meetintel.log` | Server log |
| `cloudflared/` | Tunnel configuration, if you use that profile |

Browser-held items (wake word, injection mode, Context text) are not in this directory.

At startup and every hour, the server removes cached research and recording files whose meeting no longer exists. It only removes files named like its own recordings (`meeting-<number>.webm` or `meeting-<number>-<id>.webm`) whose meeting number the current database has already used, so recordings newer than a restored or replaced database are left in place. A file that cannot be deleted is named in `meetintel.log` and tried again on the next run.

### Back up

1. End meetings and stop the application (`docker compose down`, stop the `npm start` process, or close the desktop app).
2. Copy the **whole** data directory to a protected location. For Compose, this is the host's `./data`.
3. Protect the copy like the original: it holds user content and credentials. Apply your retention policy, since deleting a meeting does not change old backups.
4. Start the application.

### Restore

1. Stop the application.
2. Move the current data directory aside; do not delete it until the restore is verified.
3. Copy the backup into place as the whole data directory, keeping its access restrictions.
4. Start an application version compatible with the backup.
5. Check sign-in, a saved meeting, a document and any recording.

A restore can bring back meetings that were deleted after the backup. Never put backup contents into help files. These backup and restore steps follow from where the code stores data; a full restore was not rehearsed while writing this guide.
