"""R10: Draft follow-up email in History, driven in headless Edge against the fake AI provider on a fresh data folder.
Run: python scripts/drive-follow-up-email.py [width]   (own server on port 7616). Screenshots: docs/reports/browser-evidence/fu-*.png"""
import os, subprocess, sys, time, tempfile, urllib.request, urllib.parse
from playwright.sync_api import sync_playwright
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'docs', 'reports', 'browser-evidence'); os.makedirs(OUT, exist_ok=True)
os.makedirs(OUT, exist_ok=True)
os.makedirs(os.path.join(ROOT, 'data'), exist_ok=True)
W = int(sys.argv[1]) if len(sys.argv) > 1 else 1200
PORT = 7616
BASE = f'http://127.0.0.1:{PORT}'
d = tempfile.mkdtemp(prefix='meeteor-drive-fu-', dir=os.path.join(ROOT, 'data'))
env = dict(os.environ, PORT=str(PORT), DATA_DIR=d)
for k in ('NODE_OPTIONS', 'PUBLIC_URL', 'APP_URL', 'DESKTOP_MODE', 'DESKTOP_DEV'):
    env.pop(k, None)
srv = subprocess.Popen(['node', '--require', os.path.join(ROOT, 'tests/fixtures/flow-provider-preload.js'), os.path.join(ROOT, 'server.js')],
                       cwd=ROOT, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
for _ in range(150):
    try:
        urllib.request.urlopen(BASE + '/auth/status', timeout=1)
        break
    except Exception:
        time.sleep(0.2)
log, fails, errs = [], [], []


def check(n, ok, det=''):
    log.append(('PASS ' if ok else 'FAIL ') + n + ('' if ok else ' - ' + str(det)))
    if not ok:
        fails.append(n)


JS = """async ([m, u, b]) => { const r = await fetch(u, {method: m, headers: {'Content-Type': 'application/json'}, body: b ? JSON.stringify(b) : undefined});
const t = await r.text(); try { return {status: r.status, body: JSON.parse(t)}; } catch (e) { return {status: r.status, body: t}; } }"""
try:
    with sync_playwright() as p:
        b = p.chromium.launch(channel='msedge', headless=True)
        ctx = b.new_context(viewport={'width': W, 'height': 900}, accept_downloads=True)
        ctx.grant_permissions(['clipboard-read', 'clipboard-write'], origin=BASE)
        page = ctx.new_page()
        page.on('console', lambda m: errs.append(m.text) if m.type == 'error' and 'ERR_' not in m.text and 'Failed to load' not in m.text else None)
        page.on('pageerror', lambda e: errs.append(str(e)))
        page.add_init_script("window.__opened = []; ")
        page.goto(BASE + '/')
        api = lambda m, u, body=None: page.evaluate(JS, [m, u, body])
        api('POST', '/auth/register', {'email': 'fu@example.invalid', 'password': 'drive-password'})
        api('POST', '/user/settings', {'provider': 'openai', 'openaiKey': 'sk-flow-valid'})
        tr = 'We reviewed the release plan today. Alex will send the release notes by Friday. Jamie will schedule the customer review next week and bring the updated delivery schedule. Nothing else was settled.'
        proj = api('POST', '/projects', {'name': 'Launch'})['body']
        for title, todos in (('Release review', [
                {'id': 1, 'text': 'Send the release notes', 'done': False, 'owner': 'Alex', 'due': '2026-12-18'},
                {'id': 2, 'text': 'Schedule the customer review', 'done': False, 'owner': 'Jamie'},
                {'id': 3, 'text': 'Book the venue', 'done': True}]),
                ('Kickoff', [{'id': 1, 'text': 'Order banners', 'done': False}])):
            m = api('POST', '/meeting/start', {'title': title})['body']
            api('POST', '/meeting/end', {'id': m['id'], 'transcript': tr, 'wordCount': 33, 'totalCards': 0})
            api('POST', '/meeting/todos', {'id': m['id'], 'todos': __import__('json').dumps(todos)})
            api('POST', '/meeting/' + str(m['id']) + '/project', {'projectId': proj['id']})
            if title == 'Release review':
                api('POST', '/meeting/' + str(m['id']) + '/summarize')
        page.reload()
        page.click('#openHistoryBtn')
        page.wait_for_selector('#histList .hist-item')
        page.screenshot(path=f'{OUT}/fu-01-list-{W}.png')
        page.locator('#histList .hist-item', has_text='Release review').first.click()
        page.wait_for_selector('#histFollowUpBtn', state='visible')
        btn = page.locator('#histFollowUpBtn')
        copy = page.locator('#histCopyRecapBtn')
        bb, cb = btn.bounding_box(), copy.bounding_box()
        check('button is visible and sits beside Copy recap', btn.is_visible() and abs(bb['y'] - cb['y']) < 60 and bb['x'] + bb['width'] <= W, (bb, cb))
        tip = btn.get_attribute('title') or ''
        check('tooltip discloses AI provider and what is sent', 'AI provider' in tip and 'saved recap' in tip, tip)
        page.screenshot(path=f'{OUT}/fu-02-detail-{W}.png')
        btn.click()
        page.wait_for_function("document.getElementById('histFuBody').value.length > 20")
        body = page.input_value('#histFuBody')
        check('draft names decisions and to-dos with owner and due', 'Decisions:' in body and '(owner: Alex, due: 2026-12-18)' in body and '(owner: Jamie)' in body, body)
        check('ticked to-do left out', 'Book the venue' not in body)
        check('draft is editable', page.locator('#histFuBody').is_editable() and page.locator('#histFuSubject').is_editable())
        page.screenshot(path=f'{OUT}/fu-03-draft-{W}.png')
        page.fill('#histFuSubject', 'Edited subject')
        page.locator('#histFuBody').fill(body + '\nP.S. edited')
        page.click('#histFuBox >> text=Copy')
        page.wait_for_timeout(300)
        clip = page.evaluate('navigator.clipboard.readText()')
        check('Copy puts edited subject and message on the clipboard', clip.startswith('Subject: Edited subject') and 'P.S. edited' in clip, clip[:80])
        note = page.inner_text('#histFuNote')
        check('Copy gives feedback', 'copied' in note.lower(), note)
        page.screenshot(path=f'{OUT}/fu-04-copied-{W}.png')
        page.evaluate("window.__nav = null; Object.defineProperty(window, 'location', {configurable: true, value: {set href(v) { window.__nav = v; }, get href() { return ''; }}})") if False else None
        # a mailto navigation does nothing visible headless; capture the link the button builds
        href = page.evaluate("mailtoFor(document.getElementById('histFuSubject').value, document.getElementById('histFuBody').value).href")
        check('mail link carries subject and body', href.startswith('mailto:?subject=Edited%20subject&body=') and 'P.S.%20edited' in href, href[:90])
        page.click('#histFuBox >> text=Open in mail program')
        page.wait_for_timeout(300)
        check('Open in mail program gives feedback', 'mail program' in page.inner_text('#histFuNote'), page.inner_text('#histFuNote'))
        # error path: bad key still offers a local draft
        api('POST', '/user/settings', {'provider': 'openai', 'openaiKey': 'sk-flow-wrong'})
        page.click('#histFollowUpBtn')
        page.wait_for_function("document.getElementById('histFuWho').textContent.includes('without AI')")
        check('bad key says what to fix and still shows a draft', 'Settings' in page.inner_text('#histFuNote') and 'Owner' not in page.input_value('#histFuBody') and '(owner: Alex' in page.input_value('#histFuBody'))
        page.screenshot(path=f'{OUT}/fu-05-error-{W}.png')
        api('POST', '/user/settings', {'provider': 'openai', 'openaiKey': 'sk-flow-valid'})
        # project draft
        page.click('button[aria-label="Back to all meetings"] >> visible=true')
        page.wait_for_timeout(300)
        page.select_option('#histProjectFilter', str(proj['id']))
        page.wait_for_selector('#histProjFollowUpBtn', state='visible')
        page.click('#histProjFollowUpBtn')
        page.wait_for_function("document.getElementById('projFuBody').value.length > 20")
        pb = page.input_value('#projFuBody')
        check('project draft groups by owner', 'Alex:\n- Send the release notes (due: 2026-12-18)' in pb and 'No owner yet:\n- Order banners' in pb, pb)
        page.screenshot(path=f'{OUT}/fu-06-project-{W}.png')
        overflow = page.evaluate("document.documentElement.scrollWidth > window.innerWidth + 2")
        check('no horizontal overflow', not overflow)
        check('no console errors', not errs, errs)
        b.close()
finally:
    srv.terminate()
print('\n'.join(log))
sys.exit(1 if fails else 0)
