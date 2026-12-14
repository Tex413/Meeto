"""Drives owner and due date in a real browser (headless Edge): the live To-dos panel, Extract, History -> To-dos tab,
Open to-dos (order, filters, Overdue word, CSV download), at a narrow and a wide window.
Run: python scripts/drive-owner-due.py [width ...]   (starts and stops its own server on port 7614, fake AI provider)
Screenshots go to docs/reports/browser-evidence/ ; exits 1 when a step fails or the page logs a console error."""
import json, os, subprocess, sys, time, tempfile, urllib.request, datetime
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'docs', 'reports', 'browser-evidence'); os.makedirs(OUT, exist_ok=True)
WIDTHS = [int(a) for a in sys.argv[1:]] or [700, 1200]
PORT = 7614
BASE = f'http://127.0.0.1:{PORT}'
today = datetime.date.today()
day = lambda n: (today + datetime.timedelta(days=n)).isoformat()
os.makedirs(os.path.join(ROOT, 'data'), exist_ok=True)
data_dir = tempfile.mkdtemp(prefix='meeteor-drive-od-', dir=os.path.join(ROOT, 'data'))
EXTRACT = json.dumps([{'text': 'Send the quote to Acme', 'owner': 'Sam', 'due': day(4)}, {'text': 'Tidy the shared drive', 'owner': '', 'due': ''}])
env = dict(os.environ, PORT=str(PORT), DATA_DIR=data_dir, MEETEOR_LIVE_WINDOW_SECONDS='2', FLOW_PROVIDER_EXTRACT=EXTRACT)
for k in ('NODE_OPTIONS', 'PUBLIC_URL', 'APP_URL', 'DESKTOP_MODE', 'DESKTOP_DEV'):
    env.pop(k, None)
server = subprocess.Popen(['node', '--require', os.path.join(ROOT, 'tests', 'fixtures', 'flow-provider-preload.js'),
                           os.path.join(ROOT, 'server.js')], cwd=ROOT, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
for _ in range(150):
    try:
        urllib.request.urlopen(BASE + '/auth/status', timeout=1); break
    except Exception:
        time.sleep(0.2)
log, errors, failures = [], [], []


def check(name, ok, detail=''):
    log.append(('PASS ' if ok else 'FAIL ') + name + (' - ' + str(detail) if detail and not ok else ''))
    if not ok:
        failures.append(name)


def inside(page, locator, width):
    """The element is shown, not clipped by the window, and not wider than the window."""
    box = locator.bounding_box()
    return bool(box) and locator.is_visible() and box['x'] >= -1 and box['x'] + box['width'] <= width + 1


try:
    with sync_playwright() as p:
        browser = p.chromium.launch(channel='msedge', headless=True)
        for width in WIDTHS:
            ctx = browser.new_context(viewport={'width': width, 'height': 800}, accept_downloads=True)
            page = ctx.new_page()
            page.on('console', lambda m: errors.append(m.text) if m.type == 'error' and 'ERR_' not in m.text and 'Failed to load resource' not in m.text else None)
            page.on('pageerror', lambda e: errors.append(str(e)))
            page.goto(BASE + '/')
            api = lambda method, path, body=None: page.evaluate(
                """async ([m, p, b]) => { const r = await fetch(p, {method: m, headers: {'Content-Type': 'application/json'}, body: b ? JSON.stringify(b) : undefined});
                const t = await r.text(); try { return {status: r.status, body: JSON.parse(t)}; } catch (e) { return {status: r.status, body: t}; } }""",
                [method, path, body])
            email = f'od{width}@example.invalid'
            api('POST', '/auth/register', {'email': email, 'password': 'drive-password'})
            api('POST', '/user/settings', {'provider': 'openai', 'openaiKey': 'sk-flow-valid'})
            ids = []
            for title, todos in [
                ('Pricing review', [{'id': 1, 'text': 'Update the price page', 'done': False, 'owner': 'Priya Natarajan', 'due': day(-6)},
                                    {'id': 2, 'text': 'Email the finance team about the annual discount', 'done': False, 'owner': 'Sam', 'due': day(2)},
                                    {'id': 3, 'text': 'Plan the spring launch', 'done': False}]),
                ('Weekly sync', [{'id': 1, 'text': 'Book the venue', 'done': False, 'owner': 'Dana', 'due': day(20)},
                                 {'id': 2, 'text': 'Chase the late invoice', 'done': False, 'owner': 'Sam', 'due': day(-1)}]),
            ]:
                m = api('POST', '/meeting/start', {'title': title})['body']
                api('POST', '/meeting/end', {'id': m['id'], 'transcript': 'We talked about pricing today. ' * 5, 'wordCount': 30, 'totalCards': 0})
                api('POST', '/meeting/todos', {'id': m['id'], 'todos': json.dumps(todos)})
                ids.append(m['id'])
            page.reload()
            page.wait_for_selector('#todoPanel')

            # ── live panel: a task with only text, exactly as before
            page.fill('#todoInput', 'Call the printer')
            page.press('#todoInput', 'Enter')
            check(f'{width}: text-only to-do is added with Enter', page.locator('#todoBody .todo-item').count() == 1)
            check(f'{width}: no owner or date is demanded', page.locator('#todoBody input[type=text]').first.input_value() == '' and page.locator('#todoBody input[type=date]').first.input_value() == '')
            # set an owner and a date by hand
            page.fill('#todoBody input[type=text]', 'Jo')
            page.press('#todoBody input[type=text]', 'Tab')
            page.fill('#todoBody input[type=date]', day(-3))
            page.press('#todoBody input[type=date]', 'Tab')
            page.wait_for_timeout(200)
            check(f'{width}: live item shows the Overdue word', 'Overdue' in page.locator('#todoBody').inner_text())
            check(f'{width}: live owner box fully on screen', inside(page, page.locator('#todoBody input[type=text]').first, width))
            check(f'{width}: live date box fully on screen', inside(page, page.locator('#todoBody input[type=date]').first, width))
            check(f'{width}: Extract button on screen', inside(page, page.locator('.todo-ai-btn').first, width))
            # Extract through the real page code, against the fake AI
            m = api('POST', '/meeting/start', {'title': 'Live one'})['body']
            page.evaluate("""(id) => { currentMeetingId = id; meetingStartedIso = new Date().toISOString(); mayShareMeetingText = () => true;
                transcript_final = 'Sam will send the quote to Acme by Friday. ' .repeat(8) + 'Somebody should tidy the shared drive.'; }""", m['id'])
            page.click('.todo-ai-btn')
            page.wait_for_function("document.querySelectorAll('#todoBody .todo-item').length >= 3", timeout=15000)
            body = page.locator('#todoBody').inner_text()
            check(f'{width}: Extract added both items', 'Send the quote to Acme' in body and 'Tidy the shared drive' in body)
            rows = page.locator('#todoBody .todo-item')
            vals = [(rows.nth(i).locator('input[type=text]').input_value(), rows.nth(i).locator('input[type=date]').input_value()) for i in range(rows.count())]
            check(f'{width}: Extract owner and date filled where said, blank where not', ('Sam', day(4)) in vals and ('', '') in vals, vals)
            page.screenshot(path=os.path.join(OUT, f'owner-due-live-{width}.png'))
            page.evaluate("currentMeetingId = null")

            # ── History -> meeting -> To-dos tab
            page.click('#openHistoryBtn')
            page.wait_for_selector('#histList .hist-item, #histList [onclick]', timeout=10000)
            page.click('text=Pricing review')
            page.wait_for_selector('#tabTodos')
            page.click('#tabTodos')
            page.wait_for_selector('#histTodos .todo-row')
            first = page.locator('#histTodos .todo-row').nth(2)   # 'Plan the spring launch', blank
            first.locator('input[type=text]').fill('Lee')
            first.locator('input[type=text]').press('Tab')
            page.wait_for_timeout(500)
            first = page.locator('#histTodos .todo-row').nth(2)
            first.locator('input[type=date]').fill(day(9))
            first.locator('input[type=date]').press('Tab')
            page.wait_for_timeout(500)
            saved = json.loads(api('GET', f'/meeting/{ids[0]}')['body']['meeting']['todos'])
            check(f'{width}: History edit saved owner and date', saved[2].get('owner') == 'Lee' and saved[2].get('due') == day(9), saved[2])
            for i in range(3):
                row = page.locator('#histTodos .todo-row').nth(i)
                check(f'{width}: History row {i} controls fully visible', inside(page, row.locator('input[type=text]'), width) and inside(page, row.locator('input[type=date]'), width))
            check(f'{width}: History shows Overdue word', 'Overdue' in page.locator('#histTodos').inner_text())
            # a too-long owner is refused with a message (maxlength stops typing, so set it directly)
            page.evaluate("document.querySelector('#histTodos .todo-row input[type=text]').removeAttribute('maxlength')")
            page.locator('#histTodos .todo-row').first.locator('input[type=text]').fill('x' * 81)
            page.locator('#histTodos .todo-row').first.locator('input[type=text]').press('Tab')
            page.wait_for_timeout(500)
            check(f'{width}: too-long owner gives a visible message', 'Not saved' in page.locator('#histTodos').inner_text() and '80' in page.locator('#histTodos').inner_text())
            page.screenshot(path=os.path.join(OUT, f'owner-due-history-{width}.png'))

            # ── Open to-dos
            page.click('button[onclick="backToList()"]')
            page.evaluate("openAllTodos()")
            page.wait_for_selector('#histTodoView .todo-row')
            texts = page.locator('#histTodoView .todo-text').all_inner_texts()
            check(f'{width}: overdue first', texts[:3] == ['Update the price page', 'Call the printer', 'Chase the late invoice'] and texts.index('Email the finance team about the annual discount') > 2, texts)
            check(f'{width}: undated last', texts[-1] == 'Tidy the shared drive' and texts[-2] == 'Book the venue', texts)
            check(f'{width}: Overdue word on screen', page.locator('#histTodoView .badge-overdue').count() >= 2 and 'Overdue' in page.locator('#histTodoView .badge-overdue').first.inner_text())
            for sel, label in [('#todoOwnerFilter', 'owner filter'), ('#todoOverdueOnly', 'overdue-only'), ('text=Download spreadsheet (.csv)', 'csv button')]:
                check(f'{width}: {label} visible', inside(page, page.locator(sel).first, width))
            r0 = page.locator('#histTodoView .todo-row').first
            check(f'{width}: Open to-dos row controls visible', inside(page, r0.locator('input[type=text]'), width) and inside(page, r0.locator('input[type=date]'), width))
            page.screenshot(path=os.path.join(OUT, f'owner-due-open-{width}.png'))
            page.select_option('#todoOwnerFilter', 'Sam')
            page.wait_for_timeout(600)
            texts = page.locator('#histTodoView .todo-text').all_inner_texts()
            check(f'{width}: owner filter narrows to Sam', texts == ['Chase the late invoice', 'Email the finance team about the annual discount', 'Send the quote to Acme'], texts)
            page.select_option('#todoOwnerFilter', '')
            page.wait_for_timeout(600)
            page.check('#todoOverdueOnly')
            page.wait_for_timeout(600)
            texts = page.locator('#histTodoView .todo-text').all_inner_texts()
            check(f'{width}: overdue-only filter', 'Update the price page' in texts and 'Book the venue' not in texts, texts)
            with page.expect_download() as dl:
                page.click('text=Download spreadsheet (.csv)')
            path = dl.value.path()
            raw = open(path, 'rb').read()
            check(f'{width}: CSV has BOM and header', raw[:3] == b'\xef\xbb\xbf' and b'"Owner","Due","Status","Meeting","Project","To-do"' in raw)
            check(f'{width}: CSV holds only overdue rows', b'Update the price page' in raw and b'Book the venue' not in raw)
            ctx.close()
except Exception:
    import traceback; traceback.print_exc(); failures.append('script error')
finally:
    server.terminate()
    print('\n'.join(log))
    if errors:
        print('CONSOLE ERRORS:', *errors, sep='\n  ')
    sys.exit(1 if failures or errors else 0)
