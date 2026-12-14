# Meeteor

Meeteor captures a live meeting transcript, produces AI insight cards and spoken-question answers, and keeps action items for review and export. **This build uses cloud AI:** cards, answers, extraction and transcript cleanup send meeting text to OpenAI or Anthropic with your own API key. Whisper runs on the app server; Chrome Web Speech uses the browser vendor's speech service.

The product is **Meeteor**. `Meeto` is an earlier name retained in `MEETO_BASE_URL` and `Meeto.vbs`. `Meetintel` is the legacy package, installer and some screen labels; `meetintel.sqlite`, `meetintel.log`, Docker service `meetintel` and `MEETINTEL2-` license keys retain that name for compatibility. They refer to this same product, not other installations.

## Install and run from source on Windows

Use Node.js 24 with npm, Chrome for Web Speech, and a working microphone. Run these commands in PowerShell in this checkout:

```powershell
npm ci --no-audit --no-fund
npm start
```

`npm ci` installs exactly `package-lock.json`; do not substitute `npm install` for a reproducible install. Keep the terminal open. Open **http://localhost:7432**. Check **http://localhost:7432/version** for runtime version `2.1.0`. Stop with Ctrl+C when no meeting is active.

No configuration file is required for localhost. Data is stored in this folder's `data` directory. Optional server settings go in `data/.env`; see [configuration, backups and upgrades](docs/admin-guide.md). To use a different web port, set `$env:PORT = '7440'` before `npm start` and open that port. The web server listens on all interfaces, so use your firewall to limit access. Other-computer browser microphone access requires HTTPS.

### First meeting, from account to deletion

1. On the web sign-in page select **Create account**, enter your email and a password of at least 6 characters twice, then select **Create account & start trial**. Desktop uses a single local user instead of accounts.
2. Open **Settings** (gear), select **OpenAI** or **Anthropic (Claude)** and a matching model, paste your provider's API key in its field, then **Save**. Keys are saved on this server; protect the data directory. AI usage is billed by your provider, separately from the app license.
3. Until you finish them, the main screen shows a **Get ready for your first meeting** checklist (**Save your AI key**, **Test the AI connection**, **Allow the microphone**), each with a button that opens the right place; it hides when all three are done. Test AI sends one short message to your AI provider. You can also select **Debug log**, then **Test AI**. Look for **AI test passed**. An invalid key produces an error card; fix it in Settings before continuing. The web trial includes 20 minutes of Whisper audio and 2 document uploads. About 7 days after its Whisper time is exhausted, trial meeting data is automatically deleted.
4. Enter a **Session title**, optionally add **Context** or documents, and select **Record**. Select **Whisper** next to **STT**, or **Web Speech** in Chrome. Whisper's first use downloads a model and may take time.
5. Select **Start listening**. Complete **Consent before capture** with everyone present, read the announcement aloud if it cannot play, and allow microphone access. The wording is a draft; the saved host statement is not proof of consent. Confirm that words appear in **Live transcript**.
6. Speak at least a few sentences and allow an analysis interval (20 seconds by default). AI may produce cards when it finds useful material. To ask a question, say the wake word shown beside the orb (default **Craig**) and your question together. Pause at least 8 seconds before another question. Answers appear as **board member** cards. Keep **Mute voice** off for spoken playback.
7. Before ending, select **Extract** in **To-dos** after at least 20 transcript words. Review the results; add or correct tasks manually as needed. Each to-do can also have an optional **Owner** and **Due** date (type the owner, pick the date); Extract fills them in only when the transcript clearly said who and by when, and leaves them blank otherwise. **Export action items** downloads `action-items.txt` with owner and due date. Pin or delete insight cards with their card buttons.
8. Select **Stop**, wait for the final words, then **End**. Open **History**, where the search box at the top finds a word across all saved meetings, and select the saved meeting. Review **Cards**, **Transcript** and **To-dos**, select **Summarize** for a recap with decisions and open questions (it uses your own AI key), **Download transcript** for a text file and **Download recap (.md)** for a Markdown file with the summary, cards and action items. Tick action items done in the **To-dos** tab. On the list, **Open to-dos** shows every unfinished action item from all saved meetings so you can tick them off, and **Ask your past meetings** answers a plain question from your saved meetings and links the meetings it used (your question and short excerpts of matching meetings go to your AI provider). Use **Rename** to give a meeting a clear title, and the **Project** box (with **New project**) to group meetings; choosing a project in the **Project** box at the top of History limits the list, search, **Open to-dos** and **Ask** to that project. A meeting cut short by a crash or closed window is marked **Interrupted**; open it and select **Finish this meeting**. Use **Export to-dos** there to download saved tasks. If you cannot speak during a live meeting, type a question in the box under the cards and press Enter. **Export CSV** on the toolbar downloads saved card rows, excluding deleted cards; it does not export transcripts or to-dos.
   For a recurring meeting, choose a project in the **Project** box before **Record**: a **Last time** panel shows the previous meeting, its recap and the to-dos still open, you can carry chosen to-dos forward, and you can turn on **Use earlier meetings in this project** (off by default; after a one-time confirmation, recaps and to-dos of earlier meetings in that project are sent to your AI provider with live cards and answers, and an answer says which meeting it used).
9. In that History detail, select the trash button and confirm deletion. The meeting disappears. Deleting it does not erase separate exports or backups. Uploaded context documents are account-wide; remove them separately under **Documents** when no longer wanted.
10. Use **Sign out** on the toolbar. To reset a forgotten web password, select **Forgot password?**. Without configured SMTP, no email is sent: the server operator retrieves the one-hour reset link from `data/meetintel.log` or the admin console. Never share that log publicly.

New controls and the data they touch:

- **Setup checklist** (main screen): asks the server only whether a key is saved and whether Test AI passed; it never reads the key back. **Test AI** sends one short message to OpenAI or Anthropic. The microphone step's **Start listening** goes through the normal consent step before the browser asks for the microphone.
- **From document:** line on cards and answers: shows the file name of an uploaded document when the AI says it used a passage. Passages go to your AI provider as before, with the file name and now also a tag such as D1 that the AI uses to say which passage it used; the label is added on the server from your own documents list. The name is saved with the card and appears in History, **Export CSV** (`document_source` column), the recap file and the transcript download.
- **Draft follow-up email** (History, finished meeting, beside Copy recap; also **Draft project follow-up email** for a project's open to-dos grouped by owner): your own AI key writes a subject and short opening from that meeting's saved recap, decisions and open to-dos (the transcript is not sent); Meeteor adds the decisions and each open to-do with owner and due date. Edit it, then **Copy** or **Open in mail program**. Without a key, or if the AI fails, a draft built locally without AI is still shown. Meeteor never sends the email itself.
- **Copy recap** (History, finished meeting): copies the title, date, summary, decisions and to-dos (with owner and due date) to your clipboard as plain text. Sends nothing to an AI provider.
- **Live-screen restore**: reloading the page or reopening Meeteor during a meeting you have not ended brings back its cards (pins and deletions kept) and transcript so far. Sends nothing.
- **Speaker names** (History, Transcript tab): you type names for **Me**, **Others** or a single line; no voice recognition. Used in the transcript download, in recaps and in the follow-up email draft. Names go to the AI provider only inside a transcript **Summarize** already sends.
- **Decisions** (History, project): every decision from the project's recaps, newest first, with meeting and date; missing recaps can be written there (sends those transcripts to your AI provider). Download as text; included in **All my data**.
- **All my data** (History): downloads one JSON file with all your own meetings, with transcript, cards, to-dos, recap, project and project note. Deleted meetings and cards, API keys, password hashes and license data are never in it. The file is not encrypted. Sends nothing to an AI provider.
- **Restore from backup** (History, beside All my data): loads a meeteor-all-my-data file back into the signed-in account, for a new PC, a reinstall or a fresh account, with meetings, recaps, to-dos, cards, speaker names, projects and notes. Meetings already there are not added twice, and the result line gives the counts. Wrong, newer, cut-off or oversize files are refused and change nothing. The file is uploaded from your browser to the Meeteor server you are signed in to (your own computer for the desktop app or a local install, the administrator's server for a hosted one) and saved in your account there; it is never sent to an AI provider or any other address, and no AI key is needed. Document names on restored cards are only labels: they go to an AI provider only as already described for cards, and only when you later use an AI feature on that meeting. Recordings, uploaded documents, consent records, keys and license data are not in the file and not restored.

Detailed controls and limitations: [user manual](docs/user-manual/README.md), [privacy](docs/kb/data-privacy.md), [known limitations](docs/kb/known-limitations.md), and [all help articles](docs/kb/README.md).

## Windows desktop build

After `npm ci`, `npm run desktop` runs the Electron development app. It skips licensing and opens developer tools. `npm run dist` creates the Windows installer under `dist/`; packaging is not a usability test. A packaged installation requires a signed license from the operator, entered on its activation screen. No public download service is included in this repository.

The desktop server uses **7433**, binds only to `127.0.0.1`, and has no account sign-in. Source web (`npm start`) uses **7432** and accounts. Desktop stores its data under Electron's user-data directory, not this checkout's `data`. Never proxy or tunnel the desktop server: any local program can act as its user. Cloud AI still applies to the desktop app.

## Verify the checkout

```powershell
npm run verify
node docs/validate-help.js
```

Tests use isolated fixture data and fake providers; they do not prove microphone quality, real-provider access, or daily usability. Real speech and provider checks remain part of the owner's acceptance run.

## Local recording control (Stream Deck, MCP, other automation)

`server.js` exposes three endpoints, with no login, for triggering the recording
already-open in a logged-in browser tab on the *same machine*:

- `GET /api/local/events` — Server-Sent Events stream a browser tab subscribes to.
- `POST /api/local/start-recording`
- `POST /api/local/stop-recording`

All three accept only a loopback connection with a loopback `Host` (`localhost`, `127.0.0.1` or `[::1]`), no
proxy headers (`X-Forwarded-For`, `-Host`, `-Proto`, `X-Real-IP`, `Forwarded`, `Via`, `CF-Connecting-IP`), no
non-loopback `Origin` and no cross-site `Sec-Fetch-Site`.

Those checks cannot detect a same-host proxy that rewrites `Host` and adds no forwarding headers (nginx's default
`proxy_pass http://127.0.0.1:7432` does this), so the two POST endpoints are **refused unless configured**:

| Server | `LOCAL_CONTROL_TOKEN` | `PUBLIC_URL` (or `APP_URL`) | Start/stop |
| --- | --- | --- | --- |
| any | set | any | needs `Authorization: Bearer <LOCAL_CONTROL_TOKEN value>` |
| desktop app | unset | unset or loopback | allowed without a token |
| `npm start` or Docker with `LOCAL_CONTROL_ALLOW_TOKENLESS=1` | unset | unset or loopback | allowed without a token |
| `npm start` or Docker without it | unset | unset or loopback | refused |
| any | unset | not loopback | refused |

Set `LOCAL_CONTROL_TOKEN` to a long random value, and give the same value to each controller. For a server on your
own machine whose controller cannot send a token, set `LOCAL_CONTROL_ALLOW_TOKENLESS=1` instead. **That opt-in is
unsafe behind any proxy or tunnel**, and so is putting a proxy in front of the desktop app, which has no login.

The server reads these settings (and `PUBLIC_URL`/`APP_URL` for this check) at startup from its environment, then
from `DATA_DIR/.env`. The server logs which mode applies when start/stop is disabled or tokenless.

The event stream takes no token, because the browser tab cannot send one. It carries only start/stop signals and
cannot start capture, but through a header-less proxy an outsider could see when they happen and be counted in
`listeners`.

### MCP server

`mcp-server.js` wraps those two POST endpoints as MCP tools (`start_meeting_recording`,
`stop_meeting_recording`) over stdio, so any MCP client (Claude Desktop, Claude Code, etc.) can
trigger a recording directly.

```
npm run mcp
```

To point Claude Desktop at it, add to its MCP config (`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "meeteor": {
      "command": "node",
      "args": ["C:\\path\\to\\Meeteor\\mcp-server.js"]
    }
  }
}
```

For Claude Code, add the same server via `claude mcp add meeteor -- node C:\path\to\Meeteor\mcp-server.js`
(adjust the path to wherever this repo lives).

Meeteor must already be running (`npm start`) and logged in in a browser tab for either tool to have
any effect — the MCP server and the Stream Deck tile are just remote triggers for that existing
session, not a way to run Meeteor headless.

Set `MEETO_BASE_URL` if Meeteor isn't running on the default `http://127.0.0.1:7432`. If the server has
`LOCAL_CONTROL_TOKEN`, set it in the MCP server's environment too (it does not read `DATA_DIR/.env`). A controller
that cannot send the bearer header (check your Stream Deck tile) only works with a tokenless setup in the table above.
