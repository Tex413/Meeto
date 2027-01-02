# Data handling and privacy: MinutesBoss

> **DRAFT for attorney review. Not a final privacy policy.** Data retention, legal basis, user rights,
> contact details and any other legal commitments are **not decided yet**.

MinutesBoss can run on a customer's machine or on an app server. The web app sends meeting audio to
that server for Whisper transcription. Choosing Web Speech sends audio to the browser vendor's speech
service. Saved meetings and provider keys are stored in the app server's data directory; the app does
not encrypt its database. The operator must protect that directory and its backups.

When a user saves an OpenAI or Anthropic key, insight cards, answers, task extraction, recaps and
transcript cleanup can send meeting text, context and relevant document excerpts to that provider.
Cleanup is on by default. Project memory is off by default; if enabled, earlier meeting recaps and
to-dos from that project can also be sent with live cards and answers. The provider's terms apply.

Model and voice downloads, icons, market data and news may use outside services. Sending tasks to
Microsoft is optional. The host's consent record is a statement, not independent proof that every
participant consented. See the in-app consent step before capture.

This describes the current build's data flow. The privacy policy and legal choices require owner and
attorney decisions before publication.
