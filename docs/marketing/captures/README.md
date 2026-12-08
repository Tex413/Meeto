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

## Do not publish the recording yet

The app's voice, `en_US-ryan-high`, was trained on the RyanSpeech dataset, licensed
[CC BY-NC-SA 4.0](https://huggingface.co/rhasspy/piper-voices/raw/main/en/en_US/ryan/high/MODEL_CARD)
(non-commercial). An advertisement is commercial use. The owner needs to decide on the voice first; after a change,
run the script again. The stills have no sound and are not affected.

## What marketing can and cannot claim from these

- **Not "local" or "offline" answers.** This version answers through OpenAI or Anthropic only. For the capture, a
  model on this machine stood in for OpenAI. The consent dialog correctly says meeting text
  goes to OpenAI.
- **Not "names its source".** The spoken answer does not name the document.
- **Not "instant".** About 6 seconds pass between the question and the answer. The clip is real time with no cuts;
  only silence before the question was left out. Cloud timing may differ.
- **To-dos were typed**, not extracted by the AI.
- **The consent wording is a draft** and says so on screen ("not approved by counsel").
- **The screen says Meetintel.** The rename to Verbatimely is task #22547; capture again after it.

## How the recording was made

- The person asking is a synthetic voice (`en_US-john-medium`, public-domain dataset), fed to the browser as its
  microphone. Its pause after "Hey Craig" was shortened so the app hears one sentence.
- The Context box holds a short invented meeting description naming Craig, which helps the app hear the wake word.
- Screen frames, the microphone audio and the app's spoken answer were recorded during one run and then assembled
  into the video by the browser.
- The market strip reads "unavailable" because the capture blocks other outside requests from the server.
