"""R8/R9: Restore from backup in a real browser (Edge via Playwright), at 800 and 1400 px.
Run: python scripts/drive-restore.py   (own servers on ports 7621 and 7622, fake AI provider, fresh data folders)
Server A is the old PC: it builds meetings and downloads All my data. Server B is the new PC with an empty data folder:
the script signs up there, follows the help article's steps in History, restores, restores again, and tries a wrong file.
Screenshots: docs/reports/restore-images/. Report: docs/reports/restore-<width>.md."""
import os, subprocess, sys, time, tempfile, urllib.request, base64, json
from playwright.sync_api import sync_playwright
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'docs', 'reports', 'restore-images'); os.makedirs(OUT, exist_ok=True)
os.makedirs(os.path.join(ROOT, 'data'), exist_ok=True)
PRELOAD = os.path.join(ROOT, 'tests/fixtures/flow-provider-preload.js')
JS = """async ([m, u, b]) => { const r = await fetch(u, {method: m, headers: {'Content-Type': 'application/json'}, body: b ? JSON.stringify(b) : undefined});
const t = await r.text(); try { return {status: r.status, body: JSON.parse(t)}; } catch (e) { return {status: r.status, body: t}; } }"""
TR = 'We reviewed the release plan today. Alex will send the release notes by Friday. Jamie will schedule the customer review next week and bring the updated delivery schedule. Nothing else was settled.'


def start(port):
    d = tempfile.mkdtemp(prefix='meeteor-drive-restore-', dir=os.path.join(ROOT, 'data'))
    env = dict(os.environ, PORT=str(port), DATA_DIR=d)
    for k in ('NODE_OPTIONS', 'PUBLIC_URL', 'APP_URL', 'DESKTOP_MODE', 'DESKTOP_DEV'):
        env.pop(k, None)
    p = subprocess.Popen(['node', '--require', PRELOAD, os.path.join(ROOT, 'server.js')], cwd=ROOT, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(150):
        try:
            urllib.request.urlopen(f'http://127.0.0.1:{port}/auth/status', timeout=1)
            return p, d
        except Exception:
            time.sleep(0.2)
    raise SystemExit('server did not start')


def run(W, backup_path):
    log, fails, errs, dialogs = [], [], [], []

    def check(n, ok, det=''):
        log.append(('PASS ' if ok else 'FAIL ') + n + ('' if ok else ' - ' + str(det)))
        if not ok:
            fails.append(n)
    srv, _ = start(7622)
    base = 'http://127.0.0.1:7622'
    try:
        with sync_playwright() as p:
            b = p.chromium.launch(channel='msedge', headless=True)
            ctx = b.new_context(viewport={'width': W, 'height': 900}, accept_downloads=True)
            page = ctx.new_page()
            page.on('console', lambda m: errs.append(m.text) if m.type == 'error' and 'ERR_' not in m.text and 'Failed to load' not in m.text else None)
            page.on('pageerror', lambda e: errs.append(str(e)))
            page.on('dialog', lambda d: (dialogs.append(d.message), d.dismiss()))
            page.goto(base + '/')
            api = lambda m, u, body=None: page.evaluate(JS, [m, u, body])
            # Article step: create the account on the new PC. No AI key is added: restore must not need one.
            api('POST', '/auth/register', {'email': 'newpc@example.invalid', 'password': 'drive-password'})
            page.reload()
            page.wait_for_timeout(600)
            # Article step: open History.
            page.click('#openHistoryBtn')
            page.wait_for_selector('#histRestoreBtn', state='visible')
            check('empty History says how to start', 'No saved meetings yet' in page.inner_text('#histList'), page.inner_text('#histList'))
            rb, ab = page.locator('#histRestoreBtn').bounding_box(), page.locator('#histAllDataBtn').bounding_box()
            check('Restore from backup is visible, labelled and inside the window', 'Restore from backup' in page.inner_text('#histRestoreBtn') and rb['x'] >= 0 and rb['x'] + rb['width'] <= W, rb)
            check('it sits next to All my data', abs((rb['y'] + rb['height'] / 2) - (ab['y'] + ab['height'] / 2)) < 12 or (rb['y'] - ab['y'] < 60 and rb['x'] <= ab['x'] + 400), (rb, ab))
            check('tooltip says nothing leaves the computer', 'nothing is sent' in page.get_attribute('#histRestoreBtn', 'title'))
            page.screenshot(path=f'{OUT}/r-01-empty-history-{W}.png')
            # Wrong file first: refused, plain words, History unchanged.
            bad = os.path.join(tempfile.mkdtemp(prefix='meeteor-badfile-'), 'notes.json')
            open(bad, 'w').write('{"hello": "world"}')
            page.set_input_files('#histRestoreFile', bad)
            page.wait_for_function("document.getElementById('histRestoreNote').textContent.includes('Nothing was changed')")
            note = page.inner_text('#histRestoreNote')
            check('wrong file refused in plain words beside the button', 'not a Meeteor' in note and 'Choose' in note, note)
            check('the refusal is red text, not an alert', 'error' in page.get_attribute('#histRestoreNote', 'class') and not dialogs, dialogs)
            check('History still empty after the wrong file', 'No saved meetings yet' in page.inner_text('#histList'))
            page.screenshot(path=f'{OUT}/r-02-wrong-file-{W}.png')
            # The real file.
            page.set_input_files('#histRestoreFile', backup_path)
            page.wait_for_function("document.getElementById('histRestoreNote').textContent.includes('Added')")
            note = page.inner_text('#histRestoreNote')
            check('result line has counts', 'Added 3 meetings' in note and 'project' in note, note)
            check('result is green text beside the button', 'ok' in page.get_attribute('#histRestoreNote', 'class'))
            page.wait_for_selector('#histList .hist-item')
            titles = page.locator('#histList .hist-item-title').all_inner_texts()
            check('three meetings are in the list', len(titles) == 3, titles)
            check('a title that holds script shows as text and ran nothing', any('<script>' in t or '<img' in t for t in titles) and not dialogs and not errs, (titles, dialogs, errs))
            check('none is marked interrupted', not any('Interrupted' in t for t in titles), titles)
            rn = page.locator('#histRestoreNote').bounding_box()
            check('result line is inside the window', rn['x'] >= 0 and rn['x'] + rn['width'] <= W, rn)
            page.screenshot(path=f'{OUT}/r-03-restored-{W}.png')
            # Open the meeting: to-do owner and due date, speaker names, cards.
            page.locator('#histList .hist-item', has_text='Release review').first.click()
            page.wait_for_selector('#histCards')
            page.wait_for_timeout(500)
            body = page.inner_text('#histDetail')
            check('detail shows recap, pinned card and its document name', 'reviewed the release plan' in body and 'Price list.txt' in body and 'Licence fee' in body, body[:600])
            page.locator('#histDetail').get_by_text('Transcript', exact=True).last.click()
            page.wait_for_timeout(400)
            check('transcript tab shows the saved speaker names', 'Dana' in page.inner_text('#histDetail') and 'Client' in page.inner_text('#histDetail'), page.inner_text('#histDetail')[-500:])
            page.screenshot(path=f'{OUT}/r-04b-speakers-{W}.png')
            page.screenshot(path=f'{OUT}/r-04-detail-{W}.png')
            todos = api('GET', '/meetings')['body']
            mid = [m for m in todos if m['title'] == 'Release review'][0]['id']
            t = json.loads(api('GET', f'/meeting/{mid}')['body']['meeting']['todos'])
            check('to-do keeps owner and due date', t[0].get('owner') == 'Alex' and t[0].get('due') == '2026-12-18', t)
            page.evaluate('backToList()')
            page.wait_for_selector('#histList .hist-item')
            # Restore again: nothing doubles.
            page.set_input_files('#histRestoreFile', backup_path)
            page.wait_for_function("document.getElementById('histRestoreNote').textContent.includes('Nothing new')")
            note = page.inner_text('#histRestoreNote')
            check('second restore says nothing new, with the count', 'all 3 meetings' in note and 'already in History' in note, note)
            page.wait_for_selector('#histList .hist-item')
            check('still three meetings', page.locator('#histList .hist-item').count() == 3, page.locator('#histList .hist-item').count())
            page.screenshot(path=f'{OUT}/r-05-again-{W}.png')
            check('no console errors', not errs, errs)
            b.close()
    finally:
        srv.kill()
    with open(os.path.join(ROOT, 'docs', 'reports', f'restore-{W}.md'), 'w', encoding='utf8') as f:
        f.write(f'# Restore from backup, driven in Edge at {W} px\n\nRun by scripts/drive-restore.py against a fresh data folder with the fake AI provider. Screenshots in docs/reports/restore-images/.\n\n')
        f.write('\n'.join('- ' + l for l in log) + '\n')
    print(f'--- {W} px'); print('\n'.join(log))
    return not fails


def build_backup():
    """Server A, the old PC: meetings, a project with a note, cards with a document, speaker names, recap; then All my data."""
    srv, _ = start(7621)
    base = 'http://127.0.0.1:7621'
    path = os.path.join(ROOT, 'docs', 'reports', 'restore-images', 'sample-meeteor-all-my-data.json')
    try:
        with sync_playwright() as p:
            b = p.chromium.launch(channel='msedge', headless=True)
            page = b.new_page()
            page.goto(base + '/')
            api = lambda m, u, body=None: page.evaluate(JS, [m, u, body])
            api('POST', '/auth/register', {'email': 'oldpc@example.invalid', 'password': 'drive-password'})
            api('POST', '/user/settings', {'provider': 'openai', 'openaiKey': 'sk-flow-valid'})
            proj = api('POST', '/projects', {'name': 'Launch'})['body']
            api('POST', f"/project/{proj['id']}/note", {'note': 'Launch notes for Alex.'})
            doc = api('POST', '/documents/upload', {'name': 'Price list.txt', 'data': base64.b64encode(b'The licence fee is forty thousand dollars per site every year.').decode()})['body']
            turns = [{'who': 'me', 'text': 'We reviewed the release plan today.', 'time': '10:00:01'}, {'who': 'others', 'text': 'Alex will send the release notes by Friday.', 'time': '10:00:20'}]

            def meeting(title, transcript, **extra):
                m = api('POST', '/meeting/start', {'title': title})['body']
                api('POST', '/meeting/end', {'id': m['id'], 'transcript': transcript, 'wordCount': len(transcript.split()), 'totalCards': 0, **({'turns': turns} if extra.get('turns') else {})})
                return m['id']
            a = meeting('Release review', TR, turns=True)
            c = api('POST', '/card/save', {'meetingId': a, 'cards': [{'tag': 'general', 'title': 'Licence fee', 'body': 'Forty thousand per site.', 'docs': [doc['id']]}, {'tag': 'general', 'title': 'Coffee', 'body': 'Not from a document.'}]})['body']
            api('POST', '/card/update', {'id': c['ids'][0], 'pinned': True})
            api('POST', '/meeting/todos', {'id': a, 'todos': json.dumps([{'id': 1, 'text': 'Send the release notes', 'done': False, 'owner': 'Alex', 'due': '2026-12-18'}])})
            api('POST', f'/meeting/{a}/project', {'projectId': proj['id']})
            api('POST', f'/meeting/{a}/speakers', {'me': 'Dana', 'others': 'Client', 'lines': {}})
            api('POST', f'/meeting/{a}/summarize')
            meeting('Budget talk', 'The second meeting covered hiring and the budget for next quarter. Nothing was decided about hiring yet at all.')
            meeting('<img src=x onerror=alert(1)><script>alert(2)</script>', 'A third meeting about the office move and the new lease terms, to be signed in January by the whole board.')
            text = page.evaluate("async () => (await fetch('/export/all.json')).text()")
            open(path, 'w', encoding='utf8').write(text)
            b.close()
    finally:
        srv.kill()
    return path


if __name__ == '__main__':
    backup = build_backup()
    ok = all([run(800, backup), run(1400, backup)])
    sys.exit(0 if ok else 1)
