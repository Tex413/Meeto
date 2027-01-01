# MinutesBoss help index

<<<<<<< HEAD
Product: **MinutesBoss**. Supported application runtime: **2.1.0** (`GET /version`). Some of its current screens and its installer show the label `MinutesBoss`; the help files quote that label only where a reader needs to match it. These files describe the features in this repository, not planned features.
=======
Product: **Meeteor**. Supported application runtime: **2.1.0** (`GET /version`). Its installer, desktop window title, license keys and admin console show the label `Meetintel`; the help files quote that label only where a reader needs to match it. These files describe the features in this repository, not planned features.
>>>>>>> softboss/work

This file is an index. It is not a knowledge article.

## Manuals

- [User manual](../user-manual/README.md)
- [Administrator guide](../admin-guide.md)

## Sulenna knowledge articles

### Getting started, account and license

- [How do I get started with MinutesBoss?](getting-started.md)
- [How do I create an account, sign in, or sign out?](sign-in.md)
- [How do I reset a forgotten password?](reset-password.md)
- [What are the free trial limits, and is my data deleted?](free-trial.md)
- [How do I buy and activate a license?](activate-license.md)
- [How do I set up and test the AI provider?](configure-ai.md)
- [How do I switch Meeteor to a local model with LM Studio?](use-lm-studio.md)

### Main tasks

- [How do I start, save, and end a meeting?](record-meeting.md)
- [How does the consent step work before capture?](meeting-consent.md)
- [How do I choose the microphone and transcription settings?](audio-and-recording.md)
- [How do I manage insight cards?](use-cards.md)
<<<<<<< HEAD
- [How do I ask MinutesBoss a spoken question?](ask-a-question.md)
- [How do I mute MinutesBoss's spoken voice?](mute-voice.md)
=======
- [How do I ask Meeteor a spoken question?](ask-a-question.md)
- [How do I type a question to Meeteor?](type-a-question.md)
- [How do I mute Meeteor's spoken voice?](mute-voice.md)
>>>>>>> softboss/work
- [How do company research and suggestions work?](research-suggestions.md)
- [How do I show the MinutesBoss status orb to the room?](presenter-view.md)
- [How do I use the room camera, and what does it detect?](room-camera.md)
- [What do the market prices and headlines show?](market-strip.md)
- [How do I add or remove a document for context?](add-documents.md)
- [How do I create and export action items?](action-items.md)
- [How do I set an owner and due date on an action item?](action-item-owner-due.md)
- [How do I send action items to Microsoft To Do?](microsoft-to-do.md)
- [How do I record screen and audio in the desktop app?](record-av.md)
- [How do I review a past meeting?](history.md)
- [How do I search my saved meetings?](search-meetings.md)
- [How do I get a recap of a meeting?](summarize-meeting.md)
- [How do I download a meeting transcript?](download-transcript.md)
- [How do I download a meeting recap as a Markdown file?](download-recap.md)
- [How do I see and tick off all my open action items in one place?](open-todos.md)
- [How do I ask a question about my past meetings?](ask-past-meetings.md)
- [How do I group my meetings into projects?](projects.md)
- [How do I see what was left open last time and use earlier meetings in a recurring meeting?](recurring-meetings.md)
- [How do I rename a meeting?](rename-meeting.md)
- [What does Interrupted mean on a meeting, and how do I finish it?](interrupted-meeting.md)
- [How do I generate a transcript from a recording?](generate-transcript.md)
- [How do I delete a past meeting?](delete-meeting.md)
- [What does Export CSV include?](export-csv.md)
- [How do I start and stop listening from a Stream Deck or MCP client?](remote-control.md)

### Troubleshooting

- [How do I fix an AI error card?](ai-errors.md)
- [How do I fix a "Local AI (LM Studio) error"?](lm-studio-error.md)
- [Why are no insight cards appearing?](no-cards.md)
- [How do I fix "Microphone access denied"?](microphone-denied.md)
- [Why is no transcript appearing?](no-transcript.md)
- [Why did MinutesBoss not answer my spoken question?](no-spoken-answer.md)
- [Why did my document upload fail?](document-upload-fails.md)
- [Why is my license key rejected?](license-key-rejected.md)
- [Why does my new meeting contain the last meeting's text or to-dos?](old-text-in-new-meeting.md)
- [Why are my to-dos missing after reloading or in History?](todos-missing.md)
- [Why is remote start or stop refused or doing nothing?](remote-control-not-working.md)

### Privacy and limitations

- [Does my meeting data leave my computer?](data-privacy.md)
- [What are the known limitations of this version?](known-limitations.md)
- [Can I use LM Studio, Claude Code, Codex or a fully local setup?](local-ai-and-other-backends.md)
- [Can MinutesBoss write plans, documents or slides, cite sources or remember earlier meetings?](plans-documents-and-memory.md)

## Load into Sulenna

**Which files to add:** every file linked under [Sulenna knowledge articles](#sulenna-knowledge-articles), one article per file. **Do not add** the user manual, the administrator guide, this index, anything under `docs/decisions/` or `docs/market/`, or `docs/feature-inventory.md`. Both manuals are longer than Sulenna's 16,000-character article limit. The articles carry the customer help; the manuals are the full references, and the administrator guide is not for a customer-facing tenant.

1. In the repository folder, run `node docs/validate-help.js` and fix any failure. It checks front matter, article sections, this index, links, Sulenna title, size and tag-length limits, use of the product name, and obvious keys or email addresses. It does not check that the text matches the app.
2. Run the dry run, `npm run kb:sync`. It loads every article, checks the tenant settings in `config/tenant.sulenna.json`, and estimates offline which article each question in `config/sulenna-sync.json` ranks first. It contacts no server and needs no key.
3. To try the load without any credential, run `npm run kb:check -- <path to an Agenta checkout>` (needs git, tar and the .NET SDK). It builds Sulenna from that checkout's committed code and starts it on this computer only, with a random key and empty data. It then loads every article, checks the answers, syncs again, and syncs once more with one article edited. It fails if the repeat writes anything, if the article ids or count change, or if an answer cites the wrong article. Everything it created is deleted. It does not load the live tenant.
4. To load and check a running server, set `AGENTA_URL` (https, or http on the same computer) and `AGENTA_ADMIN_KEY` in the environment, then run `node scripts/kb-sync.js --apply`. The server must accept the admin key. Never put the key in a file or on the command line.

### Load the live server

The live server (`https://app.sulenna.com`) accepts the admin key only from its own computer, so `--apply` from another computer fails. Set `AGENTA_URL` to that address and use the business's service key:

<<<<<<< HEAD
1. With `AGENTA_SERVICE_KEY` set in the environment, run `node scripts/kb-sync.js --stage`. It sends every article to the tenant in `config/tenant.sulenna.json` (`minutesboss`). It does not create the tenant; if Sulenna rejects the key or cannot find the tenant, ask a Sulenna operator. Never put the key in a file or on the command line.
=======
1. With `AGENTA_SERVICE_KEY` set in the environment, run `node scripts/kb-sync.js --stage`. It sends every article to the tenant in `config/tenant.sulenna.json` (`meeteor`), in several requests when one would exceed Sulenna's 100,000-byte limit; if a run stops part way, run it again. It does not create the tenant; if Sulenna rejects the key or cannot find the tenant, ask a Sulenna operator. Never put the key in a file or on the command line.
>>>>>>> softboss/work
2. A Sulenna operator approves the articles in the Sulenna console. The service key cannot approve them, and answers do not use them until then.
3. Run `node scripts/kb-sync.js --verify`. It needs no key. It asks the answer-check questions in one shared support case, setting the case's product and version again between questions so that one does not affect the next. It fails, listing the questions, unless each reply cites the expected article.

Running `--stage` again uses the same article ids, so it updates them in place. Sulenna holds what it receives as unpublished, so answers do not use the re-staged articles until an operator approves them again. Expect to lose any SKU or source link set on them in the console. `--stage` sends only the files that exist now: it does not remove or report the tenant article of a deleted or renamed file, so ask an operator to unpublish it.

`--apply` does the following:

- It uses the tenant with id `minutesboss`, or the one named `MinutesBoss`. It creates the tenant from the settings file only when neither exists, and never changes an existing tenant. A single-business pilot server refuses to create a tenant other than its own.
- It looks up existing article ids first, by id and then by title. It updates changed articles in place, keeps their SKU and source link, writes nothing for unchanged ones, and stops before writing any article if two published articles share a title. Each file is published, including one that was unpublished by hand.
<<<<<<< HEAD
- It warns about published MinutesBoss articles that have no file. Unpublish those by hand.
- It then asks each answer-check question as a customer would and fails unless the reply cites the expected article. Each run opens one support case per question in the tenant.
- If the server reports a rate limit, wait a minute and run it again.
=======
- It warns about published Meeteor articles that have no file. Unpublish those by hand.
- It then asks each answer-check question as a customer would and fails unless the reply cites the expected article. The questions share one support case in the tenant (a new one after 20 questions, or after a reply closes the case).
- If the server reports a rate limit, wait a minute and run it again. Sulenna allows one address 5 new support cases an hour by default, so for a new-case limit (also with `--verify`) wait an hour.
>>>>>>> softboss/work

The settings use `demo` inference, which cites only the article ranked first. Ties go to the lower article id and Sulenna does not match word forms, so a short question can cite a broader article. In the offline estimate, the exact titles of `mute-voice.md`, `no-transcript.md` and `microsoft-to-do.md` rank another article first; their answer checks use more specific wording. A pass in `demo` mode says nothing about answers from a real model.

### Load by hand

Use these steps only without the admin key.

1. Run `node docs/validate-help.js` and fix any failure.
2. Sign in to the Sulenna admin workspace, select the MinutesBoss tenant, and open **Knowledge**.
3. Under **Add an article**, fill in the form from one file:

   | Form field | Value |
   | --- | --- |
   | **Title** | The front matter `title` |
   | **Product (blank = all)** | `MinutesBoss` |
   | **Version (blank = all)** | `2.1.0` |
   | **Instructions** | The whole file, including the front matter (it carries `applies_to`) |
   | **Official source URL (optional)** | Leave blank |
   | **Tags (comma-separated, up to 10)** | The front matter `tags`, without the square brackets |

4. Review the content, keep **I have reviewed this content for publication** selected, and select **Save article**.
5. Repeat steps 3 and 4 for every article. Check that **Knowledge library** shows each title once, marked **Published**.
6. In a support chat for the tenant, with product `MinutesBoss` and version `2.1.0`, ask "How do I get started with MinutesBoss?", "Does my meeting data leave my computer?" and "What are the known limitations of this version?" Confirm that the cited sources are `getting-started.md`, `data-privacy.md` and `known-limitations.md`, matched by title.

On 2026-11-29, `npm run kb:check` passed against a local build of Sulenna commit `25920a2a`: 37 articles loaded, 12 of 12 answer checks passed, and the repeat sync wrote nothing. The set has changed since. On 2026-12-26 the validator, the dry run and `npm run kb:check` passed against a local build of Sulenna commit `1b274d3e`: 53 articles loaded, 14 of 14 answer checks passed, the repeat sync wrote nothing and the edited article was updated in place. On 2026-12-28, after later article changes, `npm run kb:check` passed against the same commit with the same results: 53 articles, 14 of 14 answer checks. No successful load or answer check against the live Sulenna server is recorded here. The screen and field names in the manual steps were read from the Sulenna source code, not tried on a running installation.

## When to refresh

Refresh whenever a release changes a screen, button label, message, command, limit, data flow, limitation or the supported version.

1. Update the affected articles, the manuals and this index together. When the supported version changes, also update `version` in every article, the version in `docs/validate-help.js` and `config/sulenna-sync.json`, and the version in the loading steps above.
2. Run the validator and the dry run.
3. With the admin key, run `--apply` again; it covers new and changed files. On the live server, use `--stage`, have the articles approved, then run `--verify`. The next two steps are for loading by hand.
4. For a changed file, update the existing tenant article. The **Knowledge** page cannot edit or delete an article. A Sulenna administrator can update one in place through the admin API: find its `id` in `GET /api/admin/workspace`, then send the complete article with that same `id` to `POST /api/admin/articles` (`id`, `tenantId`, `title`, `product`, `version`, `body`, `sourceUrl`, `published`, `tags`, `sku`). Keep the existing `sku` value. An empty `id` creates a duplicate. Without API access, select **Unpublish** on the old article, then add the new text as a new article.
5. If a file no longer exists, select **Unpublish** on its tenant article. Unpublished articles are not used in answers. `license-and-errors.md` has been replaced by several single-problem articles; if an earlier copy was loaded, unpublish it.
6. Repeat the answer checks.

The help files contain no credentials or customer records. Check any deployment-specific addition before loading it.
