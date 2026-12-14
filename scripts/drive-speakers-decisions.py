"""Drives the live-screen restore, the History speaker editor and the project decisions panel in a real browser
(headless Edge) against the product run from source with the mock AI provider.
Run: python scripts/drive-speakers-decisions.py [width]   (starts and stops its own server on port 7615)
Screenshots: docs/reports/speakers-decisions-images/s-*-<width>.png (committed) ; report: docs/reports/speakers-decisions-<width>.md ; exits 1 on a failed step.
Stand-ins, stated plainly: the consent announcement and microphone are not available headless, so the page's consent test is
`mayShareMeetingText = () => true`, and spoken text is fed through the page's own pushTurn()/addCards() (what the microphone and the
AI would call). Everything else - server, database, routes, History screen, every button pressed - is the real product."""
import json, os, subprocess, sys, time, tempfile, urllib.request, datetime
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'docs', 'reports', 'speakers-decisions-images')
os.makedirs(OUT, exist_ok=True)
WIDTH = int(sys.argv[1]) if len(sys.argv) > 1 else 1400
PORT = 7615
BASE = f'http://127.0.0.1:{PORT}'
os.makedirs(os.path.join(ROOT, 'data'), exist_ok=True)
os.makedirs(os.path.join(ROOT, 'docs', 'reports'), exist_ok=True)
data_dir = tempfile.mkdtemp(prefix='meeteor-drive5-', dir=os.path.join(ROOT, 'data'))
env = dict(os.environ, PORT=str(PORT), DATA_DIR=data_dir, MEETEOR_LIVE_WINDOW_SECONDS='60')
for k in ('NODE_OPTIONS', 'PUBLIC_URL', 'APP_URL', 'DESKTOP_MODE', 'DESKTOP_DEV'):
    env.pop(k, None)
env['FLOW_PROVIDER_LOG'] = os.path.join(data_dir, 'provider-requests.log')
server = subprocess.Popen(['node', '--require', os.path.join(ROOT, 'tests', 'fixtures', 'flow-provider-preload.js'),
                           os.path.join(ROOT, 'server.js')], cwd=ROOT, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
for _ in range(100):
    try:
        urllib.request.urlopen(BASE + '/auth/status', timeout=1); break
    except Exception:
        time.sleep(0.2)
log, errors, failures, steps = [], [], [], []


def check(name, ok, detail=''):
    log.append(('PASS ' if ok else 'FAIL ') + name + (' - ' + str(detail)[:300] if detail and not ok else ''))
    steps.append((ok, name))
    if not ok:
        failures.append(name)


def shot(page, name):
    page.screenshot(path=os.path.join(OUT, 's-%s-%d.png' % (name, WIDTH)))


def inside(page, selector):
    """Visible and fully inside the window horizontally."""
    loc = page.locator(selector).first
    box = loc.bounding_box()
    return bool(box) and loc.is_visible() and box['x'] >= -1 and box['x'] + box['width'] <= WIDTH + 1


def not_clipped(page, selector):
    """The element's content does not run past its own edge."""
    return page.evaluate("s => { const e = document.querySelector(s); return !!e && e.scrollWidth <= e.clientWidth + 1; }", selector)


def sent_to_provider():
    try:
        return open(env['FLOW_PROVIDER_LOG'], encoding='utf8').read()
    except Exception:
        return ''


LONG = ('We reviewed the release plan today. Alex will send the release notes by Friday. Jamie will schedule the customer '
        'review next week and bring the updated delivery schedule. Nothing else was settled.')

try:
    with sync_playwright() as p:
        browser = p.chromium.launch(channel='msedge', headless=True)
        ctx = browser.new_context(viewport={'width': WIDTH, 'height': 820}, accept_downloads=True)
        page = ctx.new_page()
        page.on('console', lambda m: errors.append(m.text) if m.type == 'error' and 'ERR_' not in m.text and 'Failed to load resource' not in m.text else None)
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.on('dialog', lambda d: d.accept())
        page.goto(BASE + '/')
        api = lambda method, path, body=None: page.evaluate(
            """async ([m, p, b]) => { const r = await fetch(p, {method: m, headers: {'Content-Type': 'application/json'}, body: b ? JSON.stringify(b) : undefined});
            const t = await r.text(); try { return {status: r.status, body: JSON.parse(t)}; } catch (e) { return {status: r.status, body: t}; } }""",
            [method, path, body])
        api('POST', '/auth/register', {'email': 'drive5@example.invalid', 'password': 'drive-password'})
        api('POST', '/user/settings', {'provider': 'openai', 'openaiKey': 'sk-flow-valid'})
        project = api('POST', '/projects', {'name': 'Launch'})['body']
        page.goto(BASE + '/')
        page.wait_for_selector('#startMeetingBtn')
        page.evaluate("window.mayShareMeetingText = () => true; window.speakAnswer = async () => {};")

        # 1. A live meeting with spoken lines and three cards; pin one, delete one.
        page.fill('#meetingTitle', 'Launch review')
        page.click('#startMeetingBtn')
        page.wait_for_function('currentMeetingId')
        meeting_id = page.evaluate('currentMeetingId')
        page.evaluate("""() => {
            const say = (t, me) => { transcript_final += t + ' '; pushTurn(t, me); };
            say('We reviewed the release plan today.', true);
            _lastTurnTime = 0; say('Alex will send the release notes by Friday.', false);
            _lastTurnTime = 0; say('Jamie will schedule the customer review next week and bring the updated delivery schedule.', false);
            _lastTurnTime = 0; say('Nothing else was settled.', true);
            renderTranscript('');
            addCards([{tag: 'technical', title: 'Tier limits', body: 'Three tiers with different limits.'},
                      {tag: 'general', title: 'Discount rule', body: 'Ten percent for annual plans.'},
                      {tag: 'general', title: 'Wrong card', body: 'This one will be deleted.'}]);
        }""")
        page.wait_for_function("document.querySelectorAll('#cards .card[data-card-id]').length === 3")
        page.locator('#cards .card:has-text("Discount rule") .pin-btn').click(force=True)
        page.locator('#cards .card:has-text("Wrong card") .del-btn').click(force=True)
        page.evaluate('autoSave()')
        page.wait_for_timeout(800)
        check('two cards are on the live screen, one of them pinned, before the reload',
              page.locator('#cards .card').count() == 2 and page.locator('#cards .card.pinned').count() == 1)
        shot(page, '01-live-before-reload')

        # 2. Reload the page in the middle of the meeting.
        page.reload()
        page.wait_for_selector('#restoredNote:not([hidden])')
        page.wait_for_timeout(500)
        titles = page.eval_on_selector_all('#cards .card .card-title', 'els => els.map(e => e.textContent)')
        check('after the reload both kept cards are back and the deleted card is not', sorted(titles) == ['Discount rule', 'Tier limits'], titles)
        check('the pin survived the reload (the pinned card is first)', titles[0] == 'Discount rule' and page.locator('#cards .card.pinned').count() == 1, titles)
        check('the live screen shows End, the meeting title and the "brought it back" note',
              page.is_visible('#endMeetingBtn') and 'Launch review' in page.inner_text('#meetingBadge') and 'brought it back' in page.inner_text('#restoredNote'))
        check('the transcript so far is back', 'Alex will send the release notes' in page.inner_text('#transcript'))
        check('the restored note, End button and cards fit inside the window',
              inside(page, '#restoredNote') and inside(page, '#endMeetingBtn') and inside(page, '#cards .card') and not_clipped(page, '#restoredNoteText'))
        shot(page, '02-live-after-reload')

        # 3. End it, then name the speakers in History.
        page.evaluate("window.mayShareMeetingText = () => true;")
        page.click('#endMeetingBtn')
        page.wait_for_function('!currentMeetingId')
        check('End after a restore saves the meeting as finished', api('GET', f'/meeting/{meeting_id}')['body']['meeting']['ended_at'] is not None)
        check('after End nothing is restored on the next load', api('GET', '/meetings/live')['body'] == {'meeting': None})
        api('POST', f'/meeting/{meeting_id}/project', {'projectId': project['id']})
        page.click('#openHistoryBtn')
        page.wait_for_selector('.hist-item')
        page.click('.hist-item:has-text("Launch review")')
        page.click('#tabTranscript')
        page.wait_for_selector('#spkMe')
        check('the speaker editor shows Me and Others boxes, Save names and four lines',
              inside(page, '#spkMe') and inside(page, '#spkOthers') and inside(page, '#spkSaveBtn') and page.locator('.spk-line').count() == 4)
        shot(page, '03-speaker-editor-empty')
        page.fill('#spkMe', 'Dana')
        page.fill('#spkOthers', 'Client')
        page.click('#spkSaveBtn')
        page.wait_for_function("document.getElementById('spkNote').textContent.includes('Names saved')")
        page.locator('#spkLine2 .spk-edit').click()
        page.fill('#spkLine2 input', 'Jamie')
        page.press('#spkLine2 input', 'Enter')
        page.wait_for_function("document.getElementById('spkNote').textContent.includes('Names saved')")
        labels = page.eval_on_selector_all('.spk-line .spk-who', 'els => els.map(e => e.textContent)')
        check('lines now read Dana, Client, Jamie, Dana', labels == ['Dana:', 'Client:', 'Jamie:', 'Dana:'], labels)
        check('the editor fits at this width with nothing clipped',
              inside(page, '#spkMe') and inside(page, '#spkOthers') and inside(page, '#spkSaveBtn') and inside(page, '#spkLine2') and not_clipped(page, '#histTranscript'))
        shot(page, '04-speaker-editor-named')
        saved = api('GET', f'/meeting/{meeting_id}')['body']['meeting']['speakers']
        check('the names are stored with the meeting', saved == {'me': 'Dana', 'others': 'Client', 'lines': {'2': 'Jamie'}}, saved)
        page.reload()
        page.click('#openHistoryBtn')
        page.wait_for_selector('.hist-item')
        page.click('.hist-item:has-text("Launch review")')
        page.click('#tabTranscript')
        page.wait_for_selector('#spkMe')
        check('after a reload the names are still there', page.input_value('#spkMe') == 'Dana' and page.input_value('#spkOthers') == 'Client')

        # 4. Recap and follow-up email use the names.
        page.click('#histSummarizeBtn')
        page.wait_for_function("document.querySelector('#histRecap h4')")
        check('the transcript sent to the AI provider for the recap carries the names',
              'Dana: We reviewed the release plan today.' in sent_to_provider() and 'Client: Alex will send' in sent_to_provider())
        page.click('#histFollowUpBtn')
        page.wait_for_function("document.getElementById('histFuBody').value.length > 20")
        body = page.input_value('#histFuBody')
        check('the follow-up email draft lists Dana and Client', 'People in the meeting: Dana, Client' in body, body)
        shot(page, '05-recap-and-email-800' if False else '05-recap-and-email')

        # 5. The project decisions panel: a second meeting with no recap, then write it.
        second = api('POST', '/meeting/start', {'title': 'Follow-up call'})['body']['id']
        api('POST', '/meeting/end', {'id': second, 'transcript': LONG, 'wordCount': 30, 'totalCards': 0})
        api('POST', f'/meeting/{second}/project', {'projectId': project['id']})
        page.click('#historyPanel button[onclick="backToList()"]') if page.locator('#historyPanel button[onclick="backToList()"]').count() else None
        page.reload()
        page.click('#openHistoryBtn')
        page.wait_for_selector('.hist-item')
        page.select_option('#histProjectFilter', label='Launch (2)')
        page.wait_for_selector('#histProjDecisionsBtn')
        page.click('#histProjDecisionsBtn')
        page.wait_for_selector('#projDecBody .dec-list')
        check('the project lists the decision from the recap, labelled with its meeting and date',
              'Alex will send the release notes by Friday' in page.inner_text('#projDecBody') and 'From Launch review' in page.inner_text('#projDecBody'))
        check('the meeting with no recap is named plainly', 'No recap yet' in page.inner_text('#projDecBody') and 'Follow-up call' in page.inner_text('#projDecBody'))
        check('the decisions panel fits at this width with its buttons visible',
              inside(page, '#projDecBox') and inside(page, '#projDecDownload') and inside(page, '#projDecGenBtn') and not_clipped(page, '#projDecBox'))
        shot(page, '06-project-decisions-missing-recap')
        page.click('#projDecGenBtn')
        page.wait_for_function("document.querySelectorAll('#projDecBody .dec-list li').length === 2")
        check('writing the missing recap adds its decision and clears the "No recap yet" list', 'No recap yet' not in page.inner_text('#projDecBody'))
        check('both meetings are named in the list', 'Follow-up call' in page.inner_text('#projDecBody') and 'Launch review' in page.inner_text('#projDecBody'))
        shot(page, '07-project-decisions-complete')
        dec = api('GET', f"/project/{project['id']}/decisions")['body']
        check('newest meeting is listed first', dec['decisions'][0]['meeting_title'] == 'Follow-up call', dec['decisions'])
        check('no console errors on the page', not errors, errors)
        browser.close()
finally:
    server.terminate()

today = datetime.date.today().isoformat()
lines = ['# Restore, speaker names and project decisions: browser test report (%d px wide)' % WIDTH, '',
         f'Run on {today} by `python scripts/drive-speakers-decisions.py {WIDTH}` against the product run from source (`node server.js`) with the mock AI provider',
         '(`tests/fixtures/flow-provider-preload.js`), in headless Microsoft Edge driven by Playwright. Screenshots (committed): `docs/reports/speakers-decisions-images/s-*-%d.png`.' % WIDTH, '',
         'Stand-ins: no microphone or consent announcement headless, so `mayShareMeetingText` is set to true and the spoken lines and cards are fed through the page\'s own',
         '`pushTurn()` and `addCards()`. The server, database, routes, prompts sent to the provider (read from the provider log) and every control clicked are the real ones.', '',
         '## Steps', ''] + [('- [x] ' if ok else '- [ ] **FAILED** ') + name for ok, name in steps] + ['',
         '## Result', '', 'Failures: %d. Console errors: %d.' % (len(failures), len(errors))] + (['', '```'] + errors + ['```'] if errors else [])
open(os.path.join(ROOT, 'docs', 'reports', 'speakers-decisions-%d.md' % WIDTH), 'w', encoding='utf8').write('\n'.join(lines) + '\n')
print('\n'.join(log))
sys.exit(1 if failures else 0)
