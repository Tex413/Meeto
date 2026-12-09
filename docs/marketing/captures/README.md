# Product captures for campaign set cs-616bd6c8d3f5c0ea

Captured on 2026-12-08 from the running app (v2.1.0) in headless Edge. The company (Harborline Bikes), the people
and the figures are invented. To capture again: `node scripts/marketing-capture.js` (needs Edge and the local model
configured by `SOFTBOSS_LOCAL_LLM_URL` and `SOFTBOSS_LOCAL_LLM_MODEL`; the first run downloads the speech and search
models).

| File | What it shows |
|---|---|
| `wake-word-answer.mp4` | 20.5 s, 1920x1080, with sound: "Hey Craig, what is our launch budget for the cargo bike?", then the spoken answer ($42,000) from the uploaded document |
| `live-screen-todos.png` | Live screen with four To-dos, the transcript, the answer card and the uploaded document |
| `consent-dialog.png` | The consent step before capture |
| `capture-bar.png` | The "Capturing: microphone" bar |
| `action-items-export.png` | The exported file, opened in the browser |
| `action-items.txt` | The export itself |

## Voices and their licences

Both voices are synthetic and allow commercial use, including advertising. Read on 2026-12-08; this is an engineering
reading of the published terms, not legal advice.

| Voice | Used for | Dataset and licence | Training |
|---|---|---|---|
| `en_US-norman-medium` | The app's own voice | LibriVox recordings, public domain ([model card](https://huggingface.co/rhasspy/piper-voices/raw/main/en/en_US/norman/medium/MODEL_CARD)) | From scratch |
| `en_US-john-medium` | The person asking | LibriVox recordings, public domain ([model card](https://huggingface.co/rhasspy/piper-voices/raw/main/en/en_US/john/medium/MODEL_CARD)) | Finetuned from `kristin`, itself public domain and trained from scratch ([model card](https://huggingface.co/rhasspy/piper-voices/raw/main/en/en_US/kristin/medium/MODEL_CARD)) |

The voice author lists both as public domain on [their own page](https://brycebeattie.com/files/tts/), and LibriVox
says [anyone may use its recordings, even to sell them](https://librivox.org/pages/public-domain/). The app downloads
its voice from the `diffusionstudio/piper-voices` mirror; its `norman` card and model file hash matched the original.

`norman` replaces `en_US-ryan-high`, whose dataset is CC BY-NC-SA 4.0 (non-commercial). Do not go back to it. The
owner has not yet confirmed the new voice, and publishing the recording is the owner's decision.

## What marketing can and cannot claim from these

- **Not "local" or "offline" answers.** This version answers through OpenAI or Anthropic only. For the capture, a
  model on this machine stood in for OpenAI. The consent dialog correctly says meeting text
  goes to OpenAI.
- **Not "names its source" in the current recording.** The spoken answer does not name the document. The app and
  capture check now require the source name; recapture the video before using it as evidence of a sourced answer.
- **Not "instant".** About 6 seconds pass between the question and the answer. The clip is real time with no cuts;
  only silence before the question was left out. Cloud timing may differ.
- **To-dos were typed**, not extracted by the AI.
- **The consent wording is a draft** and says so on screen ("not approved by counsel").
- **The screen says Meetintel.** The rename to Verbatimely is task #22547; capture again after it.

## How the recording was made

- The person asking is a synthetic voice, fed to the browser as its microphone. Its pause after "Hey Craig" was
  shortened so the app hears one sentence.
- Speech recognition varies from run to run. The script rejects a take that mishears the question; run it again.
- The model standing in for the cloud provider on 2026-12-08 was `openai/gpt-oss-20b`, running on this machine.
- The Context box holds a short invented meeting description naming Craig, which helps the app hear the wake word.
- Screen frames, the microphone audio and the app's spoken answer were recorded during one run and then assembled
  into the video by the browser.
- The market strip reads "unavailable" because the capture blocks other outside requests from the server.
