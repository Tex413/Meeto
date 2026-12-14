# Meeteor user manual

Product: **Meeteor**. Supported runtime: **2.1.0**. Meeteor's screens, installer, license keys and some messages show the label `Meetintel`; this manual quotes on-screen text exactly. It describes the application as built. Features that are planned but not built are listed under [Known limitations](#known-limitations).

Contents:

- [Before you start](#before-you-start)
- [Create an account, sign in, and sign out](#create-an-account-sign-in-and-sign-out)
- [Trial and license](#trial-and-license)
- [Set up the AI provider](#set-up-the-ai-provider)
- [Find your way around the main screen](#find-your-way-around-the-main-screen)
- [Set up transcription and audio](#set-up-transcription-and-audio)
- [Run a meeting](#run-a-meeting)
- [Use insight cards](#use-insight-cards)
- [Ask a spoken question](#ask-a-spoken-question)
- [Company research and suggestions](#company-research-and-suggestions)
- [Show the presence orb to the room](#show-the-presence-orb-to-the-room)
- [Use the room camera](#use-the-room-camera)
- [Follow the market strip](#follow-the-market-strip)
- [Add documents for context](#add-documents-for-context)
- [Manage action items](#manage-action-items)
- [Send action items to Microsoft To Do](#send-action-items-to-microsoft-to-do)
- [Record screen and audio (desktop app)](#record-screen-and-audio-desktop-app)
- [Review past meetings](#review-past-meetings)
- [Rename a meeting](#rename-a-meeting)
- [Group meetings into projects](#group-meetings-into-projects)
- [Interrupted meetings](#interrupted-meetings)
- [Delete a meeting](#delete-a-meeting)
- [Export cards to CSV](#export-cards-to-csv)
- [Clear the live screen](#clear-the-live-screen)
- [Start and stop listening from another program](#start-and-stop-listening-from-another-program)
- [Troubleshooting](#troubleshooting)
- [What leaves your computer](#what-leaves-your-computer)
- [Known limitations](#known-limitations)

## Before you start

- **Consent comes first.** Meeting capture waits until you complete [the consent step](../kb/meeting-consent.md) with everyone present. The optional A/V announcement clip records the notice and answers before confirmation and is discarded on decline. Its wording is a draft that no lawyer has approved, and what it saves is your statement, not proof of consent.
- **This build uses cloud AI.** Cards, spoken answers, action-item extraction and transcript cleanup use OpenAI or Anthropic. **AI transcript cleanup** is on by default. Read [What leaves your computer](#what-leaves-your-computer) before a confidential meeting.
- **Check what the app tells you.** Cards and answers do not reliably name their sources. Verify important facts yourself.

There are two ways to run the app. The **web app** runs in a browser against a server and uses accounts and a free trial. The **desktop app** runs on your own computer as a single local user.

## Create an account, sign in, and sign out

These steps apply to the web app. The desktop app has no sign-in screen.

### Create an account

1. Open the address your administrator gave you. A local server on the default port is at `http://localhost:7432`.
2. Select the **Create account** tab.
3. Enter your email, a password of at least 6 characters, and the password again.
4. Select **Create account & start trial**. You are signed in.

### Sign in

1. On the **Sign in** tab, enter your email and password.
2. Select **Sign in**.

A sign-in lasts no more than 8 hours in the browser, and a server restart signs everyone out. If the app stops saving or loading, reload the page and sign in again.

### Reset a forgotten password

1. On the sign-in screen, select **Forgot password?**
2. Enter your email and select **Request reset link**. The same confirmation appears whether or not the email is registered.
3. Open the link in the email within 1 hour.
4. Under **Set a new password**, enter at least 6 characters twice and select **Set new password**.

If no email arrives, ask your administrator. A server without mail settings does not send email; the administrator can give you the link another way.

### Sign out

1. Select **Sign out** (the lock icon) on the toolbar.

## Trial and license

### Free trial (web app)

- The trial allows **20 minutes of audio sent for Whisper transcription**, including **Generate transcript**, and **2 document uploads**. Removing a document does not give an upload back.
- The toolbar badge shows the time left, for example **12 min trial left**, or **Trial expired**.
- When the trial time is used up, you cannot start a new meeting record, transcribe with Whisper, or upload documents.
- **Warning: trial data is deleted.** About 7 days after your trial time runs out, if the account is still on the trial, the server deletes its meetings, cards, cached research, recordings and documents. This cannot be undone from the app. Copy anything you need, or activate a license, before then.

### Activate a license in the web app

1. Select the trial badge on the toolbar. A dialog headed **Your free trial has ended** opens. It has that heading even if you still have time left.
2. Under **Already have a license key?**, paste your key.
3. Select **Activate**. The trial badge disappears.

### Activate the desktop app

1. Start the desktop app. A packaged build without a valid license shows **Activate Meeteor**.
2. Paste your key into **License key**.
3. Select **Activate**, or press Ctrl+Enter. The key is checked on your computer, and the main screen loads.

### Buy a license

1. In the trial dialog, select **See pricing**. You can also open `/landing` on your server and go to **Pricing**.
2. Select **Get annual plan** or **Get lifetime license** and complete checkout. If checkout is not set up on that server, a message says so and nothing is charged.
3. On the **Payment confirmed!** page, select **Copy key** and store the key somewhere safe. The app does not email the key.
4. Activate it as described above.

Use the trial dialog or the desktop activation screen; there is no License section in Settings. Reloading the same valid checkout confirmation can show the same key, but keep your own safe copy. If the page shows **Key unavailable**, contact your administrator or support with your payment receipt.

Do not include a license key in a support message.

## Set up the AI provider

You need an OpenAI or Anthropic API key for the AI features. Whisper transcription does not need one.

1. Select **Settings** (gear). On first use, when no key is saved, the checklist **Get ready for your first meeting** and a card saying **Add an API key to get started** each have a button that opens Settings.
2. Choose **AI Provider**: **OpenAI** or **Anthropic (Claude)**.
3. Choose a **Model**. OpenAI offers **GPT-4o (recommended)**, **GPT-4o mini (fast & cheap)**, **GPT-4 Turbo** and **o1-mini (reasoning)**. Anthropic offers **Claude Opus 4.7 (most powerful)**, **Claude Sonnet 4.6 (balanced)** and **Claude Haiku 4.5 (fast)**.
4. Paste the key into **OpenAI API Key** or **Anthropic API Key**, matching the provider.
5. Optionally set **Wake word**, **Injection mode** and **EIA.gov API Key** (see the later sections).
6. Select **Save**.
7. Open Settings again and look for **✓ Key saved** under the key field. The field itself is always blank.

Provider, model, keys and the optional stock symbol are saved on the server for your account. Wake word and injection mode are saved in the browser you are using. Transcript cleanup uses a smaller model chosen by the app (Claude Haiku 4.5 or GPT-4o mini), not your selection.

### Follow the setup checklist

On the main screen, **Get ready for your first meeting** lists three steps: **Save your AI key** (button **Open Settings**), **Test the AI connection** (button **Test AI**) and **Allow the microphone** (button **Start listening**, which opens the consent step before your browser asks). Each shows **Done** or its button, and the checklist hides when all three are done. Test AI sends one short message to your AI provider and counts only if the provider answers; saving a new key or provider means testing again. If the browser blocked the microphone, click the padlock beside the address, allow it, then select **Try again**.

### Test the connection

1. Select **Debug log** (bug icon) to open the log.
2. Select **Test AI**.
3. Look for **AI test passed** in the log. Success is reported only there. On failure the log says **AI test FAILED**, and an error card normally appears in **Insight cards**.

## Find your way around the main screen

The toolbar has, from left to right: **Session title**, **Record** (or **End**), the build number, status, microphone level, microphone menu, **Start listening**, **Record A/V** (desktop only), the trial badge, **Export action items**, **History**, **Export CSV**, **Clear all**, **Test AI**, **Debug log**, **Settings**, **Sign out**, the presence orb with the wake-word badge, and a stock badge if you have saved a stock symbol. Icon buttons show their names when you point at them.

**Mute voice** stays in the bottom-right corner of the screen (see [Mute the spoken voice](#mute-the-spoken-voice)).

Below are the market strip and the transcription controls. The left side holds **Live transcript**, **To-dos**, **Context** and **Documents**; the right side holds **Insight cards**. Drag the divider between them to resize the left side. Select the **To-dos** or **Documents** heading to collapse or expand it.

**Debug log** has **copy**, **clear** and **hide** buttons and keeps the latest 50 lines. It can include transcript text and answers, so review it before you share it.

## Set up transcription and audio

1. Next to **STT**, choose **Whisper** or **Web Speech**.
   - **Whisper** is selected each time the page loads. Audio goes to the app's own server for transcription: your computer in the desktop app, or the hosting server in the web app. No API key is needed. The first use can be slow while the model downloads.
   - **Web Speech** is marked **Chrome only** and does not work in the desktop app. It uses the browser vendor's cloud speech service.
2. Choose your microphone from the microphone menu. Device names may appear only after you allow microphone access.
3. Set **Echo**, **Denoise** and **AGC**. All are on by default. If you change one while listening, the status shows **Restart to apply**: select **Stop**, then **Start listening**.
4. Set **Boost** (1 to 30, default 10) if speech is missed. It applies immediately. The tooltip suggests turning off **AGC** if you use manual Boost.
5. Set **Chunk** (3, 4, 6 or 8 seconds, default 4), the longest piece of audio Whisper receives at once. It usually sends sooner, at a pause.

Names and terms in **Context** also help: Whisper output is corrected toward words found there. The correction can change an ordinary word into a similar one from Context, so check the transcript.

### Who the cards are for

Next to **Mode**:

- **Everyone** (default): cards are based on the whole transcript.
- **Others only**: shows the hint **Hold Space = your voice (ignored for cards)**. In this build, holding Space only marks your lines differently in the transcript. **Your words are still used for cards.**
- **Fact-check me**: asks the AI to flag inaccurate or incomplete statements with **fact check** cards. It receives the recent transcript from all speakers, not only the parts spoken while you held Space.

Holding Space has no effect while the cursor is in a text box. The app does not identify speakers.

## Run a meeting

**Record** creates the saved meeting. **Start listening** asks for consent and then opens the microphone; if no meeting is active, it creates one.

1. Have everyone who will be heard present for the consent step.
2. Starting the next meeting clears the live screen. You can review and export saved to-dos later from History.
3. Enter a **Session title**. If you leave it blank, the app uses the date and time.
4. Optionally type or paste notes into **Context**. The app keeps this text in your browser for later visits, so remove anything you do not want kept or sent to the AI.
5. Select **Record**. The badge shows the title.
6. Select **Start listening**, complete **Consent before capture** and allow microphone access. While consent is recorded, a bottom bar has **Someone joined** and **Withdraw consent · stop all capture**; after **End** or a withdrawal, the app sends no more meeting text to AI. Text appears in **Live transcript**, with a word count.
7. To pause or silence the microphone, select **Stop**. Select **Start listening** to resume.
8. To finish, select **Stop** first and wait a few seconds for the last words to appear. Then select **End**. The badge shows **Saved**. **End** also stops listening and any A/V recording.

While a meeting is active, the transcript is saved about every 15 seconds. **Do not select Clear all during an active meeting:** the next automatic save replaces the saved transcript with the cleared one.

### AI transcript cleanup

The **AI transcript cleanup** box under **Context** is on by default. It sends transcript text, and the start of Context, to your AI provider to fix misheard words. The cleaned text appears **on screen only**. The saved transcript, and the text used for cards, are not replaced. Clear the box to stop these requests.

## Use insight cards

1. Start listening. The countdown shows **Analysis in … s**.
2. At each interval, the app sends the recent transcript to your AI provider if there are at least 12 new words. Cards appear in **Insight cards**. No card is created when the AI finds nothing worth showing.
3. Set **Interval** (10 to 120 seconds, default 20) to change how often this happens.
4. Set **Terseness**: **terse**, **balanced** (default) or **detailed**.
5. A new insight on an existing topic may be added to the existing card instead of making another.
6. To keep a card at the top, select its **Pin** button. Select it again to unpin.
7. To remove a card, select its **Delete** button. It disappears from the live list, History and subsequent CSV exports.
8. To search the live list, type in **Filter cards…**. Select the clear button to show all cards again.
9. To tidy the live list, choose **Auto-clear**: **Off**, **5m**, **10m**, **15m**, **30m** or **60m**. Unpinned cards older than that fade from the live list. They stay in History.

A card tagged as an action item also adds its title to **To-dos**.

The amount shown as **$… est.** in the controls bar is a rough figure from card analysis only, calculated at one fixed rate whatever model you use. It is not your bill. Check your provider's account for actual charges.

## Ask a spoken question

Answers appear as **board member** cards and are spoken through Piper in your browser. The first voice-model download can take several minutes. If it cannot finish, read the answer card and check **Debug log**; read the consent announcement aloud when prompted.

You can also type a question when speaking is not possible: see **Type a question** below.

1. In **Settings**, set the **Wake word** (default **Craig**) and select **Save**. The badge beside the orb shows **Say "…"** and the injection mode. Select the badge to open Settings. An ordinary first name tends to be recognised better than a made-up word.
2. Select **Start listening** and complete the consent step.
3. In one sentence, without a long pause, say the wake word followed by your question.
4. Wait. The app sends the question, with Context, matching document excerpts and market figures, to your AI provider. It speaks a short answer and adds a **board member** card with it.
5. Before asking another question, pause for at least 8 seconds. A second question run into the same stretch of speech can be ignored.

Speaking runs in your browser after voice-model and phonemization files download from the internet. The first download can take several minutes. The ONNX runtime is served by the app. With **Whisper**, the app ignores audio captured while it is speaking. If no answer comes, open **Debug log**.

### Mute the spoken voice

1. Select **Mute voice**, the button in the bottom-right corner of the screen. Speech that is playing stops at once. The button stays on top of panels, dialogs and presenter view.
2. While the button shows **Voice muted · Unmute**, nothing is spoken. An answer that was still being prepared when you muted is not played, even if you unmute before it is ready.
3. To allow speech again, select **Voice muted · Unmute**. Speech that you stopped does not resume. If the app is still waiting for the AI's reply when you unmute, that reply is spoken.

Muting affects only the app's spoken voice. It does not stop the microphone, transcription, cards or AI requests: answers still appear as **board member** cards. **Stop** stops the microphone, not the spoken voice. Your browser remembers the mute setting after you reload the page.

The wake word is matched as text anywhere in the speech, so saying it in ordinary conversation can trigger an answer to the words that follow.

## Type a question

If you cannot speak, type the question in the box under the insight cards and press **Enter** (or select **Ask**).

1. Select **Start listening** and complete the consent step. Until consent is recorded, a typed question is refused: nothing is sent, your text stays in the box, and a line above it says why.
2. Type the question and press **Enter**.
3. The answer appears as a **board member** card, using the live transcript, your Context and matching document excerpts, exactly like a spoken question. It is spoken unless **Mute voice** is on.
4. If the AI cannot answer, the line above the box says what to fix, such as saving your key in **Settings**.

## Company research and suggestions

With **Anthropic (Claude)** as provider, during a meeting you are listening to, the app picks out company names from the recent transcript and runs web searches about them. It does this in both injection modes. It does not happen with OpenAI.

1. In **Settings**, choose **Injection mode** and select **Save**:
   - **Ask-only** (default): research is kept quietly and can be used when you ask a question.
   - **Suggest & approve**: when research is ready, a banner says that your wake-word name "wants to mention" it.
2. Select **Speak** to hear the summary and add it as a card. While the voice is muted, **Speak** only adds the card.
3. Select **Dismiss** to keep it silent. **Dismiss still adds the summary as a card.**

These summaries do not reliably show the web pages they came from.

## Show the presence orb to the room

The orb shows whether the app is idle, listening, thinking or speaking. It is a status light, not an avatar.

1. Select the orb on the toolbar to open presenter view. It shows a large orb and one of **Idle**, **Listening…**, **Thinking…** or **Speaking…**.
2. To leave, select **Exit presenter view**, click anywhere else, or press Esc. **Mute voice** stays available and does not close the view.

Presenter view does not tell participants what is being captured. Tell them yourself.

## Use the room camera

The room camera is turned off in this version while a legal review is pending, and its button is hidden. See [the room camera article](../kb/room-camera.md).

## Follow the market strip

The strip shows **WTI Crude**, **Brent Crude**, **Henry Hub** and **NGL Conway**, then energy news headlines. These markets cannot be changed on screen.

A stock badge is optional, and no stock symbol is set to begin with. To add it, open **Settings**, enter a **Stock symbol** (the ticker, up to 15 characters) and select **Save**. The toolbar then shows that quote, and the symbol and quote are included with the market data sent to your AI provider. The symbol is sent to Yahoo Finance to fetch the quote. To remove the badge, clear the box and select **Save**. While no symbol is saved, the app shows no badge and requests no stock quotes.

1. Read the prices and headlines. Treat them as indications, not live trading data. **NGL Conway is an estimate calculated from the WTI price**, although the strip does not label it. Henry Hub is the published figure adjusted by the app.
2. Point at the headlines to pause them. Select a headline with a link to open it in a new tab.
3. Select **Refresh market prices** to request current prices now. Otherwise the server updates them every few hours. This button does not refresh headlines.
4. If you have an EIA.gov key, enter it in **Settings** under **EIA.gov API Key** and select **Save**. Your key is used when you select Refresh. Without one, a rate-limited demo key is used.

**Market prices unavailable**, **No energy headlines available** or a stock badge showing your symbol followed by **--** mean that no data could be fetched. The rest of the app still works. These figures may be included in what the app sends to your AI provider.

## Add documents for context

1. Under **Documents**, select **Add**.
2. Choose a `.txt`, `.md`, `.pdf`, `.docx`, `.html` or `.htm` file of 20 MB or less.
3. Wait for indexing to finish. The first upload can take a minute or more.
4. Check that the file is listed with its size and number of chunks.
5. To remove it, point at the file, select **Remove**, and confirm.

When you ask a question or cards are analysed, the app looks for passages related to the speech and sends the best matches to your AI provider, each with its file name and a short tag such as D1. When the AI says it used a passage, the card shows **From document:** and the file name; cards that used no document show none. The name is kept with the card and appears in History, the CSV, the recap file and the transcript download. Words such as "Source: other.pdf" in speech or in a document never create a label. There is no document search box, you cannot open a document in the app, and answers do not reliably say which document they used. Documents are the only organisational data source; the app does not connect to your other systems. A scanned PDF with no text layer cannot be indexed.

## Manage action items

1. Type in **Add action item…** and press Enter or select the plus button.
2. To have the AI find items, select **Extract** after at least 20 words of transcript. It reads the most recent 400 words or so. After the first use the button is labelled **Extract from transcript**. Review every result. If the request fails, nothing may appear; run **Test AI**.
3. Select an item's checkbox to mark it done. Point at an item and select **Remove** to delete it.
4. To save the list, select **Export action items** (clipboard icon). It downloads `action-items.txt` with open and completed items, each with its owner and due date when it has one. Nothing happens if the list is empty.

### Give an action item an owner and a due date

Both are optional. A to-do typed with only its text works exactly as before, and nothing asks you for an owner or date.

1. Under each item in the live **To-dos** panel, and in **History → meeting → To-dos**, there are two small boxes: **Owner** (free text, up to 80 characters, for example a first name) and **Due** (pick a date from the calendar, or clear the box for no date).
2. In the live panel the change is saved as you leave the box. In History it is saved the same way; if it is refused (for example an owner longer than 80 characters) a red message under the item says why and the box goes back to what is saved.
3. When you select **Extract**, the AI is told the date the meeting took place and asked to fill **Owner** only when someone was clearly named ("Sam will send the quote") and **Due** only when a deadline was clearly said ("by Friday" becomes that Friday's date). Anything not said is left blank, and a reply that is not a real name or a real calendar date is dropped. Check the results: Extract can still misread. **What is sent:** the same transcript excerpt as before, plus the meeting date; nothing new leaves your computer.
4. An item whose due date has passed shows the word **Overdue** with a warning icon; one due within three days shows **Due soon** (or **Due today**).
5. **Export to-dos**, **Export action items**, **Export .ics** (the due date and owner go into the task) and **Download recap (.md)** all include each item's owner and due date.

For a recorded meeting, saved to-dos are available under **History → meeting → To-dos** after a reload. Select **Export to-dos** there to download them. The live panel starts fresh for another meeting. To-dos are not in the card CSV export. Items entered before a meeting starts have no saved meeting to belong to; export those while they are on screen.

### Export to a calendar file (.ics)

1. Select **To Do** in the To-dos heading.
2. Select **Export .ics for Outlook**. The file contains the open items as tasks.

This button appears only while **no Microsoft client ID is saved** for your account. After you save one, use **Export action items** or send to Microsoft To Do. **Disconnect** does not remove the saved ID. Whether another program imports the file's tasks depends on that program.

## Send action items to Microsoft To Do

You need a Microsoft app registration and its **Application (client) ID**.

1. Select **To Do** in the To-dos heading.
2. Follow the five on-screen registration steps: open **portal.azure.com → App registrations → New**, allow **Personal Microsoft accounts only**, add the **Mobile and desktop** platform with the redirect address shown, add the delegated **Tasks.ReadWrite** permission, and copy the client ID. In the web app the on-screen portal link may not open; go to `portal.azure.com` yourself.
3. Paste the ID and select **Save & sign in**.
4. Go to `microsoft.com/devicelogin` (in the desktop app, **Open browser** opens it), enter the code shown, and sign in.
5. When the panel changes, choose a list and select **Send tasks**. Only open items are sent. With no open items it says **No open to-do items to send.**
6. **Check the list in Microsoft To Do.** The app's "Sent" count does not confirm that Microsoft accepted each task. Sending again creates duplicates.
7. To sign the account out of the app, open the panel and select **Disconnect**. **Disconnect** is available when the list view is showing, which needs at least one open item.

If the list menu is empty, disconnect and sign in again, or ask your administrator.

## Record screen and audio (desktop app)

**Record A/V** is separate from transcription. It records the primary screen, system audio where available (it is requested from Windows), and your default microphone.

1. Gather everyone who will be heard or seen, including remote participants. Close anything on your primary screen that should not be recorded.
2. Select **Record A/V** and complete the consent step; the announcement and answers become part of the recording. If no meeting is active, one is created. The button changes to **Stop recording**.
3. To also get a live transcript, select **Start listening**.
4. Select **Stop recording**. The button shows **Saving…** while the file is saved. **End** also stops and saves the recording.
5. Open it from **History**, in the **Recording** tab.

Recording again in the same meeting adds a new part; earlier parts are kept, and you choose one in the **Recording** tab. **Generate transcript** reads only the part in the player. The recording is saved only when you stop, so do not close the app while recording or saving. The microphone menu does not choose the recording's microphone. If your microphone cannot be opened, recording does not start. If the app says **The recording was not saved**, that recording is not in History and the app keeps no copy to retry.

## Review past meetings

1. Select **History** (the button with the clock icon and the word History). To find something said in any meeting, type in the search box at the top: the list shows only meetings whose title, transcript, cards or to-dos contain your words, with a snippet of the match. A search with no match says **No meetings match**. Clear the box (the **x** or **Esc**) to see every meeting again. Each meeting shows its title, its project if it has one, start time, duration (**not ended** with an **Interrupted** mark if it was cut short, see [Interrupted meetings](#interrupted-meetings)), word count and card count. The card count can include deleted cards.
2. Select a meeting. Use **Rename** to change its title (see [Rename a meeting](#rename-a-meeting)) and the **Project** box to put it in a project (see [Group meetings into projects](#group-meetings-into-projects)).
3. Select **Cards** to see its saved cards, pinned ones first, **Transcript** to read the saved transcript, or **To-dos** to review saved tasks. Select **Export to-dos** there to download the list.
   - Select **Summarize** for a recap with **Summary**, **Decisions** and **Open questions**, written from the transcript by your AI provider with your own key. It is saved with the meeting and shown again when you reopen it. It needs a transcript of at least 20 words and a saved key; if it fails, the message says what to fix and nothing is saved. AI can get things wrong, so check the recap against the transcript. Select **Summarize again** to replace it.
   - Select **Download transcript** to save a text file named after the meeting, with its title, date, the recap if there is one, and the full transcript.
   - Select **Download recap (.md)** to save a Markdown file named like `Release review - recap.md` with the title, date, summary, decisions, open questions, key cards and action items (`- [x]` done, `- [ ]` open). If you have not used **Summarize**, the summary section says so. This button sends nothing to an AI provider.
   - In the **To-dos** tab, tick a box to mark an item done, or untick it to reopen it; it is saved at once. **Export to-dos** (text) and **Export .ics** (Outlook) both show done items as done.
4. If the meeting has a desktop recording, select **Recording** to play it.
5. Use the back arrow to return to the list, or the close button to return to the live screen.

### See all your open to-dos

1. Select **History**, then **Open to-dos**, the button with the checklist icon under the search box. To see one project only, choose it in the **Project** box first (see [Group meetings into projects](#group-meetings-into-projects)).
2. The list shows every unfinished action item from all your saved meetings, newest meeting first. Under each item, **From** names the meeting and its date; select the name to open that meeting, then the back arrow to return.
3. Tick the box to mark an item done. It disappears from the list and shows as done in its meeting's **To-dos** tab and in the exports.
   Each line shows its **Owner** and **Due** boxes (edit them here too). The list puts **Overdue** items first (marked with the word Overdue and a warning icon), then the soonest due date, then items with no date. Use **Owner** at the top to see one person's items (or **No owner yet**), and tick **Overdue only** to see just what is late.
   **Download spreadsheet (.csv)** saves the list as you see it (owner, due, status, meeting, project, to-do). It opens in Excel, Numbers or Google Sheets with accents and non-English text intact; a cell that starts with = + - or @ is saved as plain text so a spreadsheet cannot run it. Nothing is sent to an AI provider.
4. Tick **Show completed** to list finished items too, and untick one to reopen it.
5. If the list is empty it says **Nothing left to do** and explains how items get saved. Only your own meetings are shown. Nothing here is sent to an AI provider.

### Copy a recap for an email

1. Open a finished meeting in **History**.
2. If it has no recap, select **Summarize** first.
3. Select **Copy recap**. The message **Recap copied. Paste it into your email.** appears under the buttons.
4. Paste into your email. The text holds the title, date, summary, decisions and the to-dos with owner and due date. Nothing is sent to an AI provider. With no recap the button says **There is no recap to copy yet. Press Summarize first.**

### Draft a follow-up email

1. Open a finished meeting in **History**. The **Draft follow-up email** button sits next to **Copy recap**; it shows when the meeting has a recap or an open to-do. Hover over it to read what is sent.
2. Select **Draft follow-up email**. A box opens with a **Subject** and a **Message** you can edit. The message greets the readers, lists the decisions, then each open to-do with its owner and due date when you set them. To-dos already ticked done are left out.
3. Change anything, then select **Copy** (subject and message go to your clipboard) or **Open in mail program** (your mail program opens with them filled in; add the recipients there). Meeteor never sends the email. If the message is too long for a mail link, the link carries the first part and the full text is copied; the message under the box says so.
4. For a project, choose it in the **Project** box, then select **Draft project follow-up email**: one email with the project's open to-dos grouped by owner.
5. Data: the meeting title, date, saved recap, decisions and open to-dos (not the transcript) go to your AI provider (OpenAI or Anthropic) with your own key. With no key, or if the AI fails, the message says what to fix and a draft built on your computer without AI is shown instead. **Copy** and **Open in mail program** send nothing to the AI provider.

### Bring back a meeting after a reload

1. If the page is reloaded, or Meeteor closes, during a meeting you have not ended, open Meeteor again.
2. The live screen shows the meeting title, **End** instead of **Record**, and a note above the cards: **is still open, so Meeteor brought it back**. Its cards come back with their pins; cards you deleted stay deleted, and the transcript so far is shown.
3. Press **Start listening** to carry on (you are asked for consent again), or **End** to save it.
4. Only the most recent unended meeting of your account from the last 24 hours is restored; a finished or another meeting's cards never appear. Nothing is sent to an AI provider.

### Name the speakers

1. Open a saved meeting in **History** and select **Transcript**.
2. Type the names in **“Me” is** and **“Others” is**, then select **Save names**. Meeteor cannot recognise voices: **Me** is what your microphone heard and **Others** is everyone else.
3. To name one line, select the pencil beside it, type the name and press Enter.
4. The names appear in **Download transcript**, in recaps written afterwards (select **Summarize again** for an existing one) and in the **Draft follow-up email**. Meetings saved before this feature show **saved without separate speaker lines** and cannot be named.
5. Data: saving names sends nothing. Names reach your AI provider only inside a transcript that **Summarize** sends anyway, and as a list of people in a follow-up draft.

### See a project's decisions

1. In **History**, choose the project in the **Project** box and select **Decisions**.
2. Every decision from the recaps of its meetings is listed, newest meeting first, each **From** its meeting with the date. Select a meeting title to open it.
3. Meetings without a recap are listed under **No recap yet**. Select **Write the missing recap** to create them; each meeting's transcript goes to your AI provider, one at a time.
4. **Download decisions (.txt)** saves the list. **All my data** also holds it. Deleting a meeting removes its decisions.

### Download all your meetings

1. Select **History**, then **All my data** (beside **Open to-dos**).
2. Your browser saves `meeteor-all-my-data-<date>.json`: every saved meeting with transcript, cards, to-dos, recap, project and project note, plus your project notes. Deleted meetings and cards are left out, and it never holds API keys, your password or license details.
3. The file is not encrypted. Nothing is sent to an AI provider.

### Restore your meetings from a backup

Use this on a new PC, after a reinstall, or in a fresh account. You need the `meeteor-all-my-data-<date>.json` file you saved earlier with **All my data**.

1. Install and start Meeteor on the new PC. Web app: create an account and sign in. Desktop app: activate your license if asked. Copy the backup file onto this computer. You do not need an AI key or the consent step to restore.
2. Select **History**. Beside **All my data** select **Restore from backup** and choose the file.
3. Beside the button you see progress, then a result line such as **Added 3 meetings. 1 project added.** The meetings appear in the list with their dates, recaps, to-dos (owner and due date), cards (pinned state and document names), speaker names and projects.
4. Restoring the same file again adds nothing: the line says **Nothing new to add: all 3 meetings in this file are already in History.** A meeting counts as already there when its start time and transcript match.
5. A file that is not JSON, is another product's, is from a newer Meeteor, is cut off, or is over 50 MB is refused with a red message that says what to do, and nothing changes.
6. Not restored: recordings, the uploaded documents themselves (cards keep the file name only), consent records, AI keys, your password, license details and the project memory switch (it comes back off).
7. Your browser uploads the file to the Meeteor server you are signed in to (your own computer for the desktop app or a local install, your administrator's server for a hosted one). Nothing is sent to an AI provider or any other address, and no meeting text is logged. Restored meetings go to a provider only when you later use an AI feature on them.

### Ask your past meetings

1. Select **History**. Under the search box, type a plain question in **Ask your past meetings**, for example `what did we decide about pricing?`.
2. Select **Ask** (or press Enter) and wait; it can take up to a minute. You need an AI key saved in **Settings**.
3. The **Answer** appears with **From these meetings**: the titles and dates of the meetings it used. Select a title to open that meeting and check the answer against its transcript; the back arrow returns to the list.
4. If no saved meeting contains your words, you see **None of your saved meetings mention that** and nothing is sent. With no key, or a rejected one, the message tells you to fix it in **Settings**. The app never makes up an answer.
5. To ask about one project only, choose it in the **Project** box above before you select **Ask**; only that project's meetings are searched and sent.
6. **What is sent:** your question and, for up to five matching meetings, the title, date and short excerpts of transcript, cards, action items and recap go to OpenAI or Anthropic, with your own key. While a live meeting is running, this works only after its consent announcement is recorded, as for typed questions; otherwise nothing is sent and the box says why. Other accounts' meetings are never used. The answer is AI-written: check it.

### Generate a transcript from a recording (desktop app)

1. In the meeting's **Recording** tab, select **Generate transcript** and keep the meeting open until the progress bar shows **Done**.
2. Review the **Transcript** tab.

**This replaces the meeting's saved transcript.** If parts fail to transcribe, the result can be incomplete or empty, so copy any transcript you want to keep first. It uses the text currently in **Context** to correct names. Opening a different meeting stops it.

### Rename a meeting

A meeting called *Meeting Dec 3, 9:30 AM* is hard to find later. To give it a clear name:

1. Select **History** and open the meeting.
2. Select **Rename** (pencil icon) at the top, next to the delete button. A box with the current title appears.
3. Type the new title and select **Save title** (or press Enter). **Cancel** or Esc keeps the old one.
4. A title cannot be empty and can have at most 120 characters; a red message under the box says what to change. On success the box closes and the title changes in the list at once.

The new title is what you see in the list and in search results, in the file names of **Download transcript** and **Download recap (.md)**, and as the source name under an answer to **Ask your past meetings**. It is kept when you restart. Only you can rename your meetings. Nothing is sent to an AI provider.

### Group meetings into projects

A project is a named group of your saved meetings, for example *Pricing review*. It lets you search, ask questions and list open to-dos for that group alone.

1. Select **History**. Under the search box, find the **Project** line: a box that says **All meetings**, and a **New project** button. If you have no project yet, a blue hint explains these steps.
2. Select **New project**, type a name (up to 60 characters, different from your other projects, capitals ignored) and select **Create project**. The new project is chosen in the **Project** box straight away and shows **No meetings in this project yet**.
3. Set **Project** back to **All meetings**, select a meeting, and in its **Project** box choose the project. The meeting now shows the project's name in the list. To move it, choose another project; to take it out, choose **No project**. **New project** next to that box makes a project and files this meeting in it.
4. To work on one project, choose it in the **Project** box at the top of History. The line under it says what is limited. The list, the search box, **Open to-dos** and **Ask** then use only that project's meetings. **No project** shows the meetings that are in none. **All meetings** goes back to everything.
5. With a project chosen, **Download project to-dos** saves one text file named after the project with every open to-do, grouped by meeting. **Rename project** changes its name. **Delete project** asks you to confirm; the project goes away, its meetings are kept and show **No project**.
6. **What is sent:** creating, filing, filtering and downloading send nothing to an AI provider. When you select **Ask** with a project chosen, only that project's meetings can be searched, so only their excerpts (and your question) go to OpenAI or Anthropic. Other accounts' projects and meetings are never used.

The recap file from **Download recap (.md)** shows the project name under the title.

To record a new meeting in a project, see [Record a recurring meeting](#record-a-recurring-meeting).

### Record a recurring meeting

Use this when you hold the same meeting again and again (a weekly sync, a client review).

1. On the main screen, find the **Project** box between the session title and **Record**. Choose a project, or select the folder button beside it, type a name and confirm to make one. **No project** records without one. The meeting is filed in the project from its first autosave.
2. A **Last time** strip appears under the toolbar with four panels. **Last time** shows the previous meeting's title, date and recap (a recap exists only if you selected **Summarize** on it in History; otherwise it says so). A project with no earlier meetings says so. **Still open** lists to-dos not yet ticked. **Project note** holds a standing note. **Project memory** has the switch.
3. In **Still open**, leave the to-dos you want ticked and untick the rest, then select **Carry chosen into this meeting**. They appear in the **To-dos** list with *carried from* and the earlier meeting's name. Ticking one off in the new meeting closes it in the old one too, so a to-do is never listed open twice. Removing it from the new meeting makes it open in the old one again.
4. Optional: type a short note (purpose, people, jargon, up to 1,000 characters) in **Project note** and select **Save note**. It is used like the **Context** box in every meeting in that project.
5. Optional: tick **Use earlier meetings in this project**. The first time for each project, a box says that recaps and to-dos from this project's earlier meetings will be sent to your AI provider (OpenAI or Anthropic, named in the box) with each live card and spoken answer. Select **Yes, use earlier meetings** to confirm, or **Keep it off**. It is off by default and asks again if you change AI provider.
6. Select **Record**. The strip folds to one line (for example *1 earlier meeting · nothing open · memory on*); select **Show Last time and memory** to reopen it. Ask your question by voice or in the question box, for example *what did we decide last time?*
7. With memory on, the line under the switch lists the earlier meetings sent with the last card or answer. A card or answer that used an earlier meeting shows **From** with that meeting's title and date; select it to open that meeting in History. Answers that used none show no label. Untick the box at any time to stop sending earlier meetings.

**What is sent:** the **Project** box, **Last time** and carrying to-dos send nothing to an AI provider. The project note goes to your provider with live cards and answers. With memory on, each live card and answer also sends the recaps and to-dos (not transcripts) of up to five earlier meetings in that project, newest first, about 6,000 characters at most. Meetings of other projects, meetings in no project and deleted meetings are never sent.

**Deleting a meeting** removes its text from **Last time** and project memory straight away. To-dos carried from it stay in the new meeting and say they were carried from a deleted meeting.

### Interrupted meetings

If Meeteor or the browser closes or crashes while a meeting is running, the meeting never gets an end time. Meeteor saves the live text about every 15 seconds, so most of it survives.

1. The next time you open Meeteor, a notice at the top says that a meeting was cut short and names it. It appears once. Select **Open in History** to go to the meeting, or **Dismiss**.
2. In **History** the meeting has an orange **Interrupted** mark and its duration says **not ended**. Open it: a message explains that the text is what was saved at the last autosave and the end may be missing.
3. Select **Finish this meeting**. The meeting gets an end time (the last autosave) and the message disappears. From then on it is like any ended meeting: **Summarize**, **Download transcript**, **Download recap (.md)** and **Ask** all work.
4. A meeting that is still running in another open window of Meeteor is not shown as interrupted, and **Finish this meeting** refuses it until it has stopped saving for a few minutes.
5. Nothing is sent to an AI provider by this feature.

## Delete a meeting

1. Select **History** and open the meeting.
2. Select the trash button at the top.
3. Confirm **Delete this meeting and all its cards? This cannot be undone.**

This removes the meeting, its transcript, cards, cached research and recording. If the recording file cannot be deleted, an error appears and the meeting is kept. Close anything using the file and try again. Copies in backups or in files you downloaded are not changed.

## Export cards to CSV

1. Select **Export CSV** (download icon). Your browser downloads `meetings.csv`.
2. Open it. There is **one row for each saved card**, with the meeting ID, title, start and end times, word count, and the card's tag, title and text.

A `document_source` column names the uploaded document a card used, or is empty. The file does **not** contain transcripts, to-dos or recordings; for those use **All my data** in History. Meetings with no cards are left out. Deleted cards are excluded. Review remaining content before sharing the file.

## Clear the live screen

1. Make sure no meeting is active (select **End** if needed).
2. Select **Clear all** (trash icon on the toolbar). There is no confirmation.

This empties the live transcript, cards and to-do list. It does not delete saved meetings or documents. During an active meeting, see the warning under [Run a meeting](#run-a-meeting).

## Start and stop listening from another program

A Stream Deck or other tool on the same computer can start and stop **listening** in an open, signed-in app. Your administrator must set this up; see the administrator guide.

An MCP client can run `npm run mcp` from the application folder. Its tools are `start_meeting_recording` and `stop_meeting_recording`. Despite their names, they start and stop **listening**, and they do not start **Record A/V**. A remote start never gives consent: without it, the app only opens **Consent before capture**, creating a meeting if none is active.

1. Have someone at the screen to complete the consent step.
2. Open the app and sign in.
3. Run the tool.
4. **Look at the app to confirm.** The consent dialog must open, or the start or stop button must change. The tool can report success even when no app window received the command.

## Troubleshooting

Open **Debug log** for more detail.

| What you see | What to do |
| --- | --- |
| **Incorrect email or password** | Check both, or use **Forgot password?** |
| **Email already registered** | Sign in instead, or reset the password. |
| **Reset link is invalid or has expired** | Request a new link. Links last 1 hour. |
| **Add an API key to get started** or **API key not configured** | Save a key for the selected provider in **Settings**. |
| **API key rejected** | Re-enter the key and check that it matches the provider. |
| **API account out of credits** | Check billing in your provider's account. |
| **Rate limited** | Wait; analysis tries again with new speech. |
| **Model not available** | Choose another model in **Settings**. |
| **Connection error** or **AI error** | Check the internet connection and Settings, then **Test AI**. If it followed transcription, select **Start listening** again. |
| **Microphone access denied** | Allow the microphone in the browser or operating system, then select **Start listening**. |
| **Web Speech API not available in this browser. Switch to Whisper.** | Select **Whisper**. |
| Listening, but no transcript | Check the microphone menu and level line, raise **Boost**, speak closer. Quiet or noisy audio is skipped. |
| **Not enough transcript yet** | Speak at least 20 words, then select **Extract**. |
| **Camera access denied** | Allow camera access, then try again. |
| **A/V recording is available in the desktop app.** | Use the desktop app. |
| **File too large (max 20 MB).** | Use a smaller file. |
| **Upload failed: trial_doc_limit** | The trial's 2 uploads are used. Activate a license. |
| **Upload failed: trial_expired** | The trial has ended. Activate a license. |
| **Upload failed: Unsupported file type** | Convert to a supported type. |
| **Upload failed: No text content found** | The file has little or no readable text. Use a text version. |
| **Upload failed: Extraction failed** | The file could not be read. Re-save it and try again. |
| **Invalid license key** or **Invalid or unrecognized license key.** | Copy the whole key, with no extra text. |
| **The meeting could not be deleted** | Check that the server is running. If the message mentions the recording file, close anything using it. |

## What leaves your computer

This build is **not** fully local. Choosing **Whisper** keeps speech-to-text on the app's server, but the text it produces can then be sent to your AI provider. In the web app, audio and saved data go to the hosting server.

| When | What is sent | To |
| --- | --- | --- |
| Card analysis while listening | Recent transcript (about 200 words), Context, matching document excerpts, titles of cards on screen, market figures | OpenAI or Anthropic |
| A spoken or typed question | The question, Context, matching document excerpts, market figures, company research gathered in the meeting | OpenAI or Anthropic |
| **AI transcript cleanup** (on by default) | Transcript text and up to the first 4,000 characters of Context | OpenAI or Anthropic |
| **Extract** | Recent transcript (about 400 words) | OpenAI or Anthropic |
| **Summarize** (History) | The meeting's saved transcript and title | OpenAI or Anthropic |
| **Ask** next to Ask your past meetings (History), whole history or one project | Your question and short excerpts, title and date of up to five matching saved meetings (only those in the chosen project, if one is chosen) | OpenAI or Anthropic |
| Live cards and answers in a project with **Use earlier meetings in this project** on (off by default, confirmed once per project) | Also the recaps and to-dos of up to five earlier meetings in that project, about 6,000 characters, and the project note (the note is sent whenever a project is chosen) | OpenAI or Anthropic |
| Company research (Anthropic only, during a meeting) | Recent transcript to find names, then web searches about them | Anthropic |
| **Test AI** | A short test message | OpenAI or Anthropic |
| **Draft follow-up email** (meeting or project) | Meeting title and date, saved recap, decisions and open to-dos with owner and due date (project: name and open to-dos with owners). Never the transcript | OpenAI or Anthropic |
| **Write the missing recap** (project **Decisions**), and **Summarize** after naming speakers | Each meeting's saved transcript and title, with speaker names if you saved any | OpenAI or Anthropic |
| **Restore from backup** | The backup file goes from your browser to the Meeteor server you are signed in to (your computer for desktop or local installs, your administrator's server if hosted), not to an AI provider | Only that Meeteor server |
| **Copy recap**, **All my data**, and **Copy** / **Open in mail program** in the email draft | Nothing: text is copied to your clipboard, or a file is saved to your computer | Nobody |
| **Web Speech** mode | Microphone audio | The browser vendor's speech service |
| **Send tasks** | Open action-item text | Microsoft |

Each consent record also stores the typed name of the person who confirmed, with the time and what was announced, alongside the meeting data on the app's server.

With no AI key saved, the AI requests above are not made, and cards, answers, extraction and cleanup do not work. Whisper transcription still works.

The app also contacts outside services without meeting content: market data (EIA, Yahoo Finance) and energy news feeds; downloads of the transcription, document-indexing and voice models (Hugging Face), voice phonemization files (jsDelivr) and camera models (Google); and the screen icons (jsDelivr). Without access to the icon host, some buttons can appear blank. There is no selectable local AI backend in this build. The saved database and API keys are not encrypted by the app, so protect the data directory and backups.

## Known limitations

- **Consent:** the announcement wording is not approved by counsel, and the record is the host's statement, not proof. The room camera is turned off.
- **AI backends:** only OpenAI and Anthropic. LM Studio, Claude Code and Codex cannot be selected.
- **Local use:** meeting text can leave your network, as listed above.
- **Sources:** a card shows an uploaded document's name only when the AI reports using a passage from it; it can be wrong, and it cannot name where other facts came from.
- **Spoken voice:** the first model download can take several minutes and needs access to the model and phonemization hosts. If playback fails, answers remain on cards and the host reads the consent announcement aloud.
- **Asking:** by voice with the wake word, or typed in the question box once consent is recorded. Typed questions are refused before consent.
- **Speakers:** no speaker identification. **Others only** does not keep your words out of cards.
- **Materials:** the app makes cards and an action-item list. It does not create plans, documents, slides or code changes.
- **Memory:** nothing carries over unless you choose a project and turn on **Use earlier meetings in this project**, which sends recaps and to-dos of earlier meetings in that project to your provider. Starting the next meeting after **End** clears the live transcript, cards and to-dos; use **Carry chosen into this meeting** to keep open to-dos.
- **To-dos:** saved tasks are reviewed and exported in History; the live panel does not resume a past meeting after a refresh.
- **Transcript cleanup:** changes the screen only, not the saved transcript.
- **Exports:** CSV has saved card rows only, excluding deleted cards. Tasks use a separate text export.
- **Data sources:** uploaded documents only.
- **Meeting platforms:** no bot joins Zoom, Teams or Meet.
- **Avatar:** only the presence orb. The spoken voice cannot be changed on screen.
- **Desktop only:** **Record A/V**, recording playback and **Generate transcript**.
- **Chrome only:** **Web Speech**.
