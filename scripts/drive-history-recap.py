"""P7: search box, Summarize and Download transcript are visible and labelled; recap matches the transcript; a failure gives a fix-it sentence.
Run: python scripts/drive-history-recap.py [width]   (own server on port 7615, fake AI provider). Screenshots in docs/reports/browser-evidence/."""
import os, subprocess, sys, time, tempfile, urllib.request
from playwright.sync_api import sync_playwright
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'docs', 'reports', 'browser-evidence'); os.makedirs(OUT, exist_ok=True)
os.makedirs(OUT, exist_ok=True)
os.makedirs(os.path.join(ROOT, 'data'), exist_ok=True)
W = int(sys.argv[1]) if len(sys.argv) > 1 else 900
PORT = 7615
BASE = f'http://127.0.0.1:{PORT}'
d = tempfile.mkdtemp(prefix='meeteor-drive-p7-', dir=os.path.join(ROOT, 'data'))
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
        page = b.new_context(viewport={'width': W, 'height': 800}, accept_downloads=True).new_page()
        page.on('console', lambda m: errs.append(m.text) if m.type == 'error' and 'ERR_' not in m.text and 'Failed to load' not in m.text else None)
        page.on('pageerror', lambda e: errs.append(str(e)))
        page.goto(BASE + '/')
        api = lambda m, u, body=None: page.evaluate(JS, [m, u, body])
        api('POST', '/auth/register', {'email': 'p7@example.invalid', 'password': 'drive-password'})
        api('POST', '/user/settings', {'provider': 'openai', 'openaiKey': 'sk-flow-valid'})
        tr = 'We reviewed the release plan today. Alex will send the release notes by Friday. Jamie will schedule the customer review next week and bring the updated delivery schedule. Nothing else was settled.'
        m = api('POST', '/meeting/start', {'title': 'Release review'})['body']
        api('POST', '/meeting/end', {'id': m['id'], 'transcript': tr, 'wordCount': 33, 'totalCards': 0})
        s = api('POST', '/meeting/start', {'title': 'Too short'})['body']
        api('POST', '/meeting/end', {'id': s['id'], 'transcript': 'hi there', 'wordCount': 2, 'totalCards': 0})
        page.reload()
        page.click('#openHistoryBtn')
        page.wait_for_selector('#histSearchInput')
        box = page.locator('#histSearchInput').bounding_box()
        check('search box visible at the top of History', page.locator('#histSearchInput').is_visible() and box['y'] < 200 and box['x'] + box['width'] <= W)
        page.fill('#histSearchInput', 'delivery')
        page.wait_for_timeout(900)
        lst = page.locator('#histList').inner_text()
        check('search finds the word with a snippet', 'Release review' in lst and 'delivery' in lst, lst)
        page.fill('#histSearchInput', '')
        page.wait_for_timeout(700)
        page.click('text=Too short')
        page.wait_for_selector('#historyPanel button:has-text("Summarize")')
        page.click('#historyPanel button:has-text("Summarize")')
        page.wait_for_timeout(1500)
        txt = page.locator('#historyPanel').inner_text()
        check('too-short meeting gives a fix-it sentence, no endless spinner', ('short' in txt.lower() or 'at least' in txt.lower()) and 'Summarizing' not in txt, txt[-300:])
        page.screenshot(path=os.path.join(OUT, 'p7-error-short.png'))
        page.click('button[onclick="backToList()"]')
        page.click('text=Release review')
        page.wait_for_selector('#historyPanel button:has-text("Summarize")')
        for lbl in ('Summarize', 'Download transcript', 'Download recap'):
            loc = page.locator('#historyPanel button:has-text("%s")' % lbl).first
            bb = loc.bounding_box()
            check('%s button visible and labelled' % lbl, loc.is_visible() and bb['x'] + bb['width'] <= W)
        page.screenshot(path=os.path.join(OUT, 'p7-detail.png'))
        page.click('#historyPanel button:has-text("Summarize")')
        page.wait_for_function("document.getElementById('histRecap').innerText.toLowerCase().includes('decisions')", timeout=20000)
        rec = page.locator('#histRecap').inner_text()
        check('recap shows summary, decisions and open questions', all(w in rec.lower() for w in ('release', 'decisions', 'open questions')), rec)
        check('recap says it is AI-written and to check it', 'AI' in rec or 'check' in rec.lower(), rec)
        page.screenshot(path=os.path.join(OUT, 'p7-recap.png'))
        with page.expect_download() as dl:
            page.click('#historyPanel button:has-text("Download transcript")')
        check('transcript downloads with the saved words', 'Alex will send the release notes' in open(dl.value.path(), encoding='utf8').read())
        api('POST', '/user/settings', {'provider': 'openai', 'openaiKey': 'sk-flow-wrong'})
        page.click('#historyPanel button:has-text("Summarize again")')
        page.wait_for_timeout(1500)
        t2 = page.locator('#historyPanel').inner_text()
        check('bad key gives a fix-it sentence (Settings)', 'Settings' in t2 or 'key' in t2.lower(), t2[-300:])
        page.screenshot(path=os.path.join(OUT, 'p7-error-key.png'))
except Exception:
    import traceback
    traceback.print_exc()
    fails.append('script error')
finally:
    srv.terminate()
    print('\n'.join(log))
    if errs:
        print('CONSOLE ERRORS', *errs, sep='\n ')
    sys.exit(1 if fails or errs else 0)
