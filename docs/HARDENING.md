# Build hardening

How MinutesBoss reaches a customer: a Windows installer (Electron) and a self-hosted or hosted web app
(Docker). Rules: the portfolio legal kit, `tools/legal-kit/HARDENING.md`.

Hardening raises the effort needed to copy the product. It does not stop a determined person: anything that
runs on a customer's machine can be studied.

## Status

"On" means the code or configuration is committed. "Not verified" means the built artefact has not been
checked yet.

| Item | State | Evidence and limits |
|---|---|---|
| First-party JavaScript, inline scripts and styles minified | On, not verified | `scripts/minify-release.js`, run by the `Dockerfile` build stage and by electron-builder's `beforePack`. HTML markup is not minified. Neither the image nor the installer has been built and inspected. |
| No source maps shipped or served | On | The minifier writes none, electron-builder excludes `**/*.map`, and `server.js` answers 404 for any `.map` under `/vendor/`. |
| AI prompts out of client code | On (web), partial (installer) | The page sends a prompt name and data; `prompts.js` builds the instructions on the server. The installer runs the server on the customer's machine, so its prompts are there, minified. |
| No keys in client code | On | Provider keys are the customer's own, held by the server; the page is told only whether one is saved. |
| Price and entitlement rules on the server | On | Trial time and licence checks are decided in `server.js` and `license.js`. In the installer these run on the customer's machine. |
| Licence key signed and verified offline | On | Ed25519 format 1 keys (`vendor/softboss-license`). |
| Developer tools off in the installed app | On, not verified | `devTools: !app.isPackaged` in `main.js`. |
| Copyright notice, licence and terms links | On | About area in Settings, sign-in, activation and landing pages; `/eula` and `/terms` serve the drafts. |
| Licence texts survive the build | Not verified | `LICENSE`, `NOTICE.md`, `THIRD_PARTY_NOTICES.md`, `EULA.md`, `TERMS.md` and package licence files are included by configuration. Model licence texts are not copied into the build. |
| Obfuscation | Not on | Not tried. The kit calls for it only on one or two client modules worth it; the prompts were moved to the server instead, and the installer's licence check is protected by the key signature. |
| Code signing of the installer | Not on | Needs a certificate: owner purchase, not decided. |
| Encrypted `app.asar` | Not applicable | asar is an archive, not protection. |
| Privacy page | On, draft level | The links point to the data-handling section of the landing page. A privacy policy is not written: not decided yet. |

## Open checks

Run before a release, on a machine with free verification capacity:

1. `npm run build` and `npm test`.
2. `npm run dist:dir`, then confirm `dist/win-unpacked/resources/app.asar` holds the minified files, no
   `.map`, and that the app starts and a meeting can be captured.
3. `npm run docker:build`, then start the container and open `/login`, `/`, `/eula` and `/terms`.
