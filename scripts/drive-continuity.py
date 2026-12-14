"""Drives the recurring-meeting flow in a real browser (headless Edge) against the product run from source with the
mock AI provider: create a project, meeting 1 with to-dos, meeting 2 with Last time, carry-forward and project memory,
a labelled answer, memory off, and deletion.
Run: python scripts/drive-continuity.py [width]   (starts and stops its own server on port 7614)
Screenshots go to docs/reports/browser-evidence/ ; the report is written to docs/reports/project-continuity-<width>.md ; exits 1 on a failed step.
Stand-ins, stated plainly: the consent announcement needs a microphone, so the page's consent test is replaced by
`mayShareMeetingText = () => true`, and the spoken reply (local Piper voice) is replaced by a no-op. Everything else is the real page and server."""
import json, os, subprocess, sys, time, tempfile, urllib.request, datetime
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'docs', 'reports', 'browser-evidence'); os.makedirs(OUT, exist_ok=True)
WIDTH = int(sys.argv[1]) if len(sys.argv) > 1 else 1400
PORT = 7614
BASE = f'http://127.0.0.1:{PORT}'
os.makedirs(os.path.join(ROOT, 'data'), exist_ok=True)
os.makedirs(os.path.join(ROOT, 'docs', 'reports'), exist_ok=True)
data_dir = tempfile.mkdtemp(prefix='meeteor-drive4-', dir=os.path.join(ROOT, 'data'))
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
    page.screenshot(path=os.path.join(OUT, 'c-%s-%d.png' % (name, WIDTH)))


def sent_to_provider():
    try:
        return [l for l in open(env['FLOW_PROVIDER_LOG'], encoding='utf8').read().split('\n') if l]
    except Exception:
        return []


def tab(page, name):
    """On a narrow window the project strip is tabbed: open the tab that holds what we want next."""
    t = page.locator('#psTabs [data-tab="%s"]' % name)
    if t.is_visible():
        t.click()


def inside_strip(page, selector):
    """Fully visible inside the window AND inside the strip's own box (nothing clipped by its scroll area)."""
    box = page.locator(selector).first.bounding_box()
    strip = page.locator('#lastTimePanel').bounding_box()
    return bool(box) and page.locator(selector).first.is_visible() and box['x'] >= -1 and box['x'] + box['width'] <= WIDTH + 1 \
        and box['y'] >= strip['y'] - 1 and box['y'] + box['height'] <= strip['y'] + strip['height'] + 1


def inside(page, selector):
    box = page.locator(selector).first.bounding_box()
    return bool(box) and page.locator(selector).first.is_visible() and box['x'] >= -1 and box['x'] + box['width'] <= WIDTH + 1


try:
    with sync_playwright() as p:
        browser = p.chromium.launch(channel='msedge', headless=True)
        ctx = browser.new_context(viewport={'width': WIDTH, 'height': 820}, accept_downloads=True)
        page = ctx.new_page()
        page.on('console', lambda m: errors.append(m.text) if m.type == 'error' and 'ERR_' not in m.text and 'Failed to load resource' not in m.text else None)
        page.on('pageerror', lambda e: errors.append(str(e)))
        dialogs = []
        def on_dialog(d):
            dialogs.append((d.type, d.message))
            d.accept(dialogs_answer[0] if d.type == 'prompt' else None)
        dialogs_answer = ['']
        page.on('dialog', on_dialog)
        page.goto(BASE + '/')
        api = lambda method, path, body=None: page.evaluate(
            """async ([m, p, b]) => { const r = await fetch(p, {method: m, headers: {'Content-Type': 'application/json'}, body: b ? JSON.stringify(b) : undefined});
            const t = await r.text(); try { return {status: r.status, body: JSON.parse(t)}; } catch (e) { return {status: r.status, body: t}; } }""",
            [method, path, body])
        api('POST', '/auth/register', {'email': 'drive4@example.invalid', 'password': 'drive-password'})
        api('POST', '/user/settings', {'provider': 'openai', 'openaiKey': 'sk-flow-valid'})
        page.goto(BASE + '/')
        page.wait_for_selector('#liveProject')
        page.evaluate("window.mayShareMeetingText = () => true; window.speakAnswer = async () => {};")

        # 1. The picker is on the main page, before Record, with a clear label; no project yet.
        check('the project picker is in the toolbar before Record', page.is_visible('#liveProject') and inside(page, '#liveProject') and inside(page, '#startMeetingBtn'))
        check('no Last time panel while no project is chosen', not page.is_visible('#lastTimePanel'))
        shot(page, '01-live-first')

        # 2. Create a project from the live page.
        dialogs_answer[0] = 'Weekly pricing sync'
        page.click('button[aria-label="Make a new project"]')
        page.wait_for_function("document.getElementById('liveProject').selectedOptions[0].text === 'Weekly pricing sync'")
        check('a new project is made and chosen from the live page', True)
        page.wait_for_function("document.getElementById('ltPrevious').innerText.includes('No earlier meetings')")
        check('Last time says there are no earlier meetings yet', 'No earlier meetings in this project yet' in page.inner_text('#ltPrevious'))
        shot(page, '02-empty-last-time')

        # 3. Meeting 1: record, add to-dos, a transcript, end.
        page.fill('#meetingTitle', 'Pricing sync week 1')
        page.click('#startMeetingBtn')
        page.wait_for_function('currentMeetingId')
        m1 = page.evaluate('currentMeetingId')
        meeting1 = api('GET', f'/meeting/{m1}')['body']['meeting']
        check('meeting 1 is filed in the project from its first save', meeting1['project_id'] is not None)
        for text in ['Send the release notes', 'Book the review room']:
            page.fill('#todoInput', text)
            page.press('#todoInput', 'Enter')
        page.evaluate("transcript_final = 'We reviewed the release plan today. Alex will send the release notes by Friday. Jamie will schedule the customer review next week and bring the updated delivery schedule.'")
        page.wait_for_timeout(300)
        page.click('#endMeetingBtn')
        page.wait_for_function('!currentMeetingId')
        check('meeting 1 ended with two open to-dos', len(json.loads(api('GET', f'/meeting/{m1}')['body']['meeting']['todos'])) == 2)

        # 4. Summarize meeting 1 in History so Last time has a recap.
        page.click('#openHistoryBtn')
        page.wait_for_selector('.hist-item')
        page.click('.hist-item:has-text("Pricing sync week 1")')
        page.wait_for_selector('#histSummarizeBtn')
        page.click('#histSummarizeBtn')
        page.wait_for_selector('#histRecap', state='visible', timeout=15000)
        page.wait_for_function("document.getElementById('histRecap').innerText.includes('release plan')", timeout=15000)
        check('meeting 1 has a recap', 'release plan' in page.inner_text('#histRecap'))
        page.click('#histDetail .hist-detail-hdr button')
        page.click('#historyPanel button[onclick="closeHistory()"], #historyPanel .hist-close, #historyPanel button:has(.ti-x)')
        page.wait_for_timeout(500)

        # 5. Meeting 2: Last time, carry-forward.
        page.select_option('#liveProject', label='Weekly pricing sync')
        page.wait_for_selector('#ltPrevious .lt-title')
        last = page.text_content('#lastTimePanel')
        check('Last time names the previous meeting and shows its recap', 'Pricing sync week 1' in last and 'release plan' in last)
        check('Last time lists the open to-dos with their meeting', 'Send the release notes' in last and 'Book the review room' in last)
        check('project memory is off and unticked by default', not page.is_checked('#memoryToggle'))
        check('visible and inside the window: #liveProject, Record', inside(page, '#liveProject') and inside(page, '#startMeetingBtn'))
        check('Last time panel not clipped', inside_strip(page, '#ltPrevious'))
        shot(page, '03-last-time')
        tab(page, 'open')
        check('Still open and the Carry button are not clipped', inside_strip(page, '#ltCarryBtn') and inside_strip(page, '#ltTodos'))
        shot(page, '03b-still-open')
        tab(page, 'note')
        check('Project note box not clipped', inside_strip(page, '#projectNote'))
        shot(page, '03c-note')
        tab(page, 'memory')
        check('Memory switch and its explanation not clipped', inside_strip(page, '#memoryToggle') and inside_strip(page, '#memoryHint'))
        shot(page, '03d-memory')
        tab(page, 'open')
        page.uncheck('#ltTodos input[data-i="1"]')
        page.click('#ltCarryBtn')
        page.wait_for_selector('.todo-carried')
        check('one chosen to-do carried and labelled with its meeting', 'carried from "Pricing sync week 1"' in page.inner_text('#todoBody'))
        check('the carried to-do is no longer offered again', 'Send the release notes' not in page.text_content('#ltTodos'))
        tab(page, 'note')
        page.fill('#projectNote', 'Weekly pricing sync with Alex and Jamie. TTM means time to market.')
        page.click('button:has-text("Save note")')
        page.wait_for_function("document.getElementById('noteStatus').textContent === 'Saved.'")
        check('the project note is saved', True)

        # 6. Memory: confirm once.
        tab(page, 'memory')
        page.click('#memoryToggle')
        page.wait_for_selector('#memoryConfirm', state='visible')
        check('the confirmation is fully on screen', inside_strip(page, '#memoryConfirm'))
        check('turning memory on asks first and says what is sent and to whom', 'OpenAI' in page.text_content('#memoryConfirm') and not page.is_checked('#memoryToggle'))
        shot(page, '04-memory-confirm')
        page.click('#memoryConfirm button:has-text("Yes, use earlier meetings")')
        page.wait_for_function("document.getElementById('memoryToggle').checked")
        check('memory is on after the confirmation', True)

        # 7. Record meeting 2 and ask.
        page.fill('#meetingTitle', 'Pricing sync week 2')
        page.click('#startMeetingBtn')
        page.wait_for_function('currentMeetingId')
        m2 = page.evaluate('currentMeetingId')
        page.wait_for_timeout(600)
        check('carried to-do saved with the new meeting', any('carried' in t for t in json.loads(api('GET', f'/meeting/{m2}')['body']['meeting']['todos'])))
        mark = len(sent_to_provider())
        page.fill('#askInput', 'what did we decide last time?')
        page.press('#askInput', 'Enter')
        page.wait_for_selector('#cards .card-source', timeout=15000)
        card = page.inner_text('#cards .card')
        check('the answer card names the earlier meeting by title and date', 'From' in card and 'Pricing sync week 1' in card, card)
        check('the [M1] tag is not shown in the answer', '[M' not in card)
        sent = '\n'.join(sent_to_provider()[mark:])
        check('the provider received the earlier recap', 'EARLIER MEETINGS IN THIS PROJECT' in sent and 'Pricing sync week 1' in sent, sent[:600])
        check('the live screen says which meetings were sent', 'Pricing sync week 1' in page.text_content('#memoryUsed'))
        page.wait_for_timeout(400)
        shot(page, '05-labelled-answer')
        # the link opens that meeting
        page.click('#cards .card-source a')
        page.wait_for_selector('#histDetail.open')
        check('the card link opens the earlier meeting in History', 'Pricing sync week 1' in page.inner_text('#histDetailTitle'))
        shot(page, '06-opened-from-card')
        page.click('#histDetail .hist-detail-hdr button')
        page.click('#historyPanel button[onclick="closeHistory()"], #historyPanel .hist-close, #historyPanel button:has(.ti-x)')
        page.wait_for_timeout(400)

        # 8. Ticking the carried to-do in meeting 2 closes it in meeting 1.
        page.check('#todoBody input[type=checkbox]')
        page.wait_for_timeout(600)
        old = json.loads(api('GET', f'/meeting/{m1}')['body']['meeting']['todos'])
        check('ticking the carried to-do also closes it in the earlier meeting', [t for t in old if t['text'] == 'Send the release notes'][0]['done'] is True)

        # 9. Memory off: the question sends nothing from before and shows no label.
        check('while recording, the strip is folded but says memory is on', 'memory on' in page.inner_text('#psSummary'))
        page.click('#psToggle')
        tab(page, 'memory')
        page.click('#memoryToggle')
        page.wait_for_function("!document.getElementById('memoryToggle').checked")
        page.wait_for_timeout(400)
        before_cards = page.locator('#cards .card').count()
        mark = len(sent_to_provider())
        page.fill('#askInput', 'and what else came up?')
        page.press('#askInput', 'Enter')
        page.wait_for_function('document.querySelectorAll("#cards .card").length > %d' % before_cards, timeout=15000)
        sent = '\n'.join(sent_to_provider()[mark:])
        check('with memory off no earlier meeting text is sent', 'EARLIER MEETINGS' not in sent and 'Pricing sync week 1' not in sent)
        check('an answer that used no earlier meeting has no label', page.locator('#cards .card').first.locator('.card-source').count() == 0)
        shot(page, '07-memory-off')
        page.click('#endMeetingBtn')
        page.wait_for_function('!currentMeetingId')

        # 10. Delete meeting 1: gone from Last time, the carried item says so.
        page.click('#openHistoryBtn')
        page.wait_for_selector('.hist-item')
        page.click('.hist-item:has-text("Pricing sync week 1")')
        page.wait_for_selector('#histDetail.open')
        page.click('button[aria-label="Delete this meeting"]')
        page.wait_for_function("!document.querySelector('.hist-item:has-text(\"Pricing sync week 1\")')") if False else page.wait_for_timeout(900)
        page.click('#historyPanel button[onclick="closeHistory()"], #historyPanel .hist-close, #historyPanel button:has(.ti-x)')
        page.wait_for_timeout(500)
        page.select_option('#liveProject', value='')
        page.select_option('#liveProject', label='Weekly pricing sync')
        page.wait_for_selector('#ltPrevious', state='attached')
        page.wait_for_timeout(500)
        last = page.text_content('#lastTimePanel')
        check('after deletion Last time no longer shows the deleted meeting', 'Pricing sync week 1' not in last and 'Pricing sync week 2' in last, last)
        todos2 = json.loads(api('GET', f'/meeting/{m2}')['body']['meeting']['todos'])
        check('the carried to-do stays in meeting 2 and says it came from a deleted meeting', todos2 and todos2[0].get('carried') == {'deleted': True}, todos2)
        shot(page, '08-after-delete')
        check('no console errors on the page', not errors, errors)
        browser.close()
finally:
    server.terminate()

today = datetime.date.today().isoformat()
lines = ['# Recurring-meeting flow: browser test report (%d px wide)' % WIDTH, '',
         f'Run on {today} by `python scripts/drive-continuity.py {WIDTH}` against the product run from source (`node server.js`) with the mock AI provider',
         '(`tests/fixtures/flow-provider-preload.js`), in headless Microsoft Edge driven by Playwright. Screenshots: `docs/reports/browser-evidence/c-*-%d.png`.' % WIDTH, '',
         'Stand-ins: the consent announcement needs a microphone, so the page\'s `mayShareMeetingText` is set to true; the spoken reply (local Piper voice) is a no-op.',
         'The server, database, routes, prompts sent to the provider (read from the provider log) and every control clicked are the real ones.', '',
         '## Steps', ''] + [('- [x] ' if ok else '- [ ] **FAILED** ') + name for ok, name in steps] + ['',
         '## Result', '', 'Failures: %d. Console errors: %d.' % (len(failures), len(errors))] + (['', '```'] + errors + ['```'] if errors else [])
open(os.path.join(ROOT, 'docs', 'reports', 'project-continuity-%d.md' % WIDTH), 'w', encoding='utf8').write('\n'.join(lines) + '\n')
print('\n'.join(log))
sys.exit(1 if failures else 0)
