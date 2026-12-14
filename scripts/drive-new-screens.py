"""P1: checklist, document source label, Copy recap and All my data in a real browser at a narrow width.
Run: python scripts/drive-new-screens.py [width]  (own server on port 7617, fake AI provider). Screenshots: docs/reports/browser-evidence/ns-*.png"""
import os, subprocess, sys, time, tempfile, urllib.request, base64, json
from playwright.sync_api import sync_playwright
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'docs', 'reports', 'browser-evidence'); os.makedirs(OUT, exist_ok=True)
os.makedirs(os.path.join(ROOT, 'data'), exist_ok=True)
W = int(sys.argv[1]) if len(sys.argv) > 1 else 800
PORT = 7617
BASE = f'http://127.0.0.1:{PORT}'
d = tempfile.mkdtemp(prefix='meeteor-drive-ns-', dir=os.path.join(ROOT, 'data'))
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
        page.goto(BASE + '/')
        api = lambda m, u, body=None: page.evaluate(JS, [m, u, body])
        api('POST', '/auth/register', {'email': 'ns@example.invalid', 'password': 'drive-password'})
        page.reload()
        page.wait_for_selector('#setupChecklist', state='visible')
        cl = page.locator('#setupChecklist').bounding_box()
        check('checklist visible and inside the window', cl['x'] >= 0 and cl['x'] + cl['width'] <= W + 1, cl)
        page.screenshot(path=f'{OUT}/ns-01-checklist-{W}.png')
        api('POST', '/user/settings', {'provider': 'openai', 'openaiKey': 'sk-flow-valid'})
        page.reload()
        page.wait_for_timeout(800)
        page.screenshot(path=f'{OUT}/ns-02-key-saved-{W}.png')
        doc = api('POST', '/documents/upload', {'name': 'Price list.txt', 'data': base64.b64encode(b'The enterprise price list sets the annual licence fee at forty thousand dollars per site.').decode()})['body']
        tr = 'We reviewed the release plan today. Alex will send the release notes by Friday. Jamie will schedule the customer review next week and bring the updated delivery schedule. Nothing else was settled.'
        m = api('POST', '/meeting/start', {'title': 'Pricing call'})['body']
        api('POST', '/meeting/end', {'id': m['id'], 'transcript': tr, 'wordCount': 33, 'totalCards': 1})
        api('POST', '/card/save', {'meetingId': m['id'], 'cards': [{'tag': 'general', 'title': 'Licence fee', 'body': 'Forty thousand per site.', 'docs': [doc['id']]}]})
        api('POST', '/meeting/todos', {'id': m['id'], 'todos': json.dumps([{'id': 1, 'text': 'Send notes', 'done': False, 'owner': 'Alex', 'due': '2026-12-18'}])})
        api('POST', f"/meeting/{m['id']}/summarize")
        page.reload()
        page.click('#openHistoryBtn')
        page.wait_for_selector('#histList .hist-item')
        db = page.locator('#histAllDataBtn')
        bb = db.bounding_box()
        check('All my data visible, labelled, inside the window', db.is_visible() and 'All my data' in db.inner_text() and bb['x'] + bb['width'] <= W, bb)
        page.screenshot(path=f'{OUT}/ns-03-history-{W}.png')
        with page.expect_download() as dl:
            db.click()
        name = dl.value.suggested_filename
        check('All my data downloads a dated json file', name.startswith('meeteor-all-my-data-') and name.endswith('.json'), name)
        data = json.load(open(dl.value.path(), encoding='utf8'))
        check('file holds the meeting and no key', 'Pricing call' in json.dumps(data) and 'sk-flow' not in json.dumps(data))
        check('download gives feedback', 'Saving meeteor-all-my-data' in page.inner_text('#histDataNote'), page.inner_text('#histDataNote'))
        page.screenshot(path=f'{OUT}/ns-04-all-data-{W}.png')
        page.locator('#histList .hist-item', has_text='Pricing call').first.click()
        page.wait_for_selector('#histCopyRecapBtn', state='visible')
        check('card shows its document source', 'From document: Price list.txt' in page.inner_text('#histCards'), page.inner_text('#histCards'))
        page.click('#histCopyRecapBtn')
        page.wait_for_function("document.getElementById('histCopyNote').textContent.includes('copied')")
        clip = page.evaluate('navigator.clipboard.readText()')
        check('Copy recap puts a plain recap with to-do owner and due on the clipboard', clip.startswith('Pricing call') and 'owner: Alex, due: 2026-12-18' in clip, clip[:80])
        for sel in ('#histCopyRecapBtn', '#histSummarizeBtn', '#histFollowUpBtn'):
            bx = page.locator(sel).bounding_box()
            check(sel + ' fits', bx and bx['x'] >= 0 and bx['x'] + bx['width'] <= W, bx)
        page.screenshot(path=f'{OUT}/ns-05-detail-copied-{W}.png')
        check('no horizontal overflow', not page.evaluate('document.documentElement.scrollWidth > window.innerWidth + 2'))
        # finish the checklist: all steps done leaves no checklist
        page.click('button[aria-label="Back to all meetings"] >> visible=true')
        check('no console errors', not errs, errs)
        b.close()
finally:
    srv.terminate()
print('\n'.join(log))
sys.exit(1 if fails else 0)
