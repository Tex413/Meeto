# Build hardening

How MinutesBoss reaches a customer: a Windows installer (Electron) and a self-hosted or hosted web app
(Docker). Rules: the portfolio legal kit, `tools/legal-kit/HARDENING.md`.

Hardening raises the effort needed to copy the product. It does not stop a determined person: anything that
runs on a customer's machine can be studied.

## Status

Checked on 2027-01-01 against `npm run dist:dir` output: the server run from the packed `app.asar`, its pages
driven in headless Edge. The Docker checks were retried on 2027-01-02.

| Item | State | Evidence and limits |
|---|---|---|
| First-party JavaScript, inline scripts and styles minified | On | `scripts/minify-release.js`, run by electron-builder's `beforePack`. Packed `server.js` is 82450 bytes against 132172 in source, `index.html` 219307 against 292374. The sign-in, landing, activation and Settings screens load with no page errors. HTML markup is not minified. |
| Same, in the Docker image | Tried and failed | The `Dockerfile` copies minified output and fails the build if the entry point, legal files or image-specific Debian package inventory are absent. An earlier `npm run docker:build` stopped in `npm ci` with `EIO: i/o error, write`, and the daemon dropped the connection. On 2027-01-01 and again on 2027-01-02, `quiet npm run docker:build` stopped at the buildx lock (`Access is denied`). An isolated writable `DOCKER_CONFIG` got past that lock, then failed to connect to the configured daemon at `127.0.0.1:2375`. `docker-up` reported sandbox pipe denial. With the existing softBoss host configuration, `nucssh skynetwin docker version` failed DNS resolution; using its configured Tailscale IP failed at port 22 (`Permission denied`). WSL also reported access denied. The final stage's file set, laid out outside Docker, starts and serves `/`, `/landing`, `/eula` and `/terms`. The current image has not been inspected. |
| No source maps shipped or served | On | `app.asar` holds 0 `.map` files; `/vendor/onnxruntime-web/ort.min.js.map` answers 404. |
| AI prompts out of client code | On | The page sends a prompt name and data; `prompts.js` builds the instructions on the server, and an unknown name answers 400. The installer runs that server on the customer's machine, so its prompts are there, minified. |
| No keys in client code | On | Provider keys are the customer's own, held by the server; the page is told only whether one is saved. |
| Price and entitlement rules on the server | On | Trial time and licence checks are decided in `server.js` and `license.js` (`tests/license.node-test.js`). In the installer these run on the customer's machine. |
| Licence key signed and verified offline | On | Ed25519 format 1 keys (`vendor/softboss-license`). |
| Developer tools off in the installed app | On | `devTools: !app.isPackaged` in `main.js`. Not exercised in a window: that would open one on the owner's PC. |
| Copyright notice, licence and terms links | On | Seen on sign-in, landing, activation and Settings from the packed build; `/eula`, `/terms` and `/privacy` serve marked drafts. `quiet node --test tests/release-hardening.node-test.js` passed the live-server route and notice check. |
| Licence texts survive the build | Tried and failed | The installer holds the notices, the drafts, `LICENSE.electron.txt`, `LICENSES.chromium.html` and `vendor/licenses/`, but some packed npm packages have no licence file to copy. `THIRD_PARTY_NOTICES.md` names them; their copyright lines still need review. |
| Obfuscation | Not applicable | The kit applies it to one or two client modules worth protecting. The valuable text (prompts) is on the server, and the licence check rests on the key signature. |
| Code signing of the installer | Tried and failed | The build reports `no code signing certificate configured, signing is skipped`. A certificate is an owner purchase, not decided. |
| Encrypted `app.asar` | Not applicable | asar is an archive, not protection. |
| Privacy page | On | Footer links open `/privacy`, a clearly marked data-handling draft. Legal commitments remain not decided yet. The landing page also has a data-handling section. |

## Open checks before a release

1. `npm run docker:build` on a working Docker host, then start the container and open `/`, `/eula`, `/terms` and `/privacy`.
2. `npm run installer` (fetches the speech models), install, and capture a meeting in the installed app.
