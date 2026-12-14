"""Drives rename, projects, the project filter, ask-in-a-project and interrupted meetings in a real browser
(headless Edge) against the product run from source with the fake AI provider.
Run: python scripts/drive-projects.py [width]   (starts and stops its own server on port 7613)
Screenshots go to docs/reports/browser-evidence/ ; exits 1 when a step fails or the page logs a console error."""
import json, os, subprocess, sys, time, tempfile, urllib.request
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'docs', 'reports', 'browser-evidence'); os.makedirs(OUT, exist_ok=True)
WIDTH = int(sys.argv[1]) if len(sys.argv) > 1 else 900
PORT = 7613
BASE = f'http://127.0.0.1:{PORT}'
os.makedirs(os.path.join(ROOT, 'data'), exist_ok=True)
data_dir = tempfile.mkdtemp(prefix='meeteor-drive3-', dir=os.path.join(ROOT, 'data'))
env = dict(os.environ, PORT=str(PORT), DATA_DIR=data_dir, MEETEOR_LIVE_WINDOW_SECONDS='2')
for k in ('NODE_OPTIONS', 'PUBLIC_URL', 'APP_URL', 'DESKTOP_MODE', 'DESKTOP_DEV'):
    env.pop(k, None)
server = subprocess.Popen(['node', '--require', os.path.join(ROOT, 'tests', 'fixtures', 'flow-provider-preload.js'),
                           os.path.join(ROOT, 'server.js')], cwd=ROOT, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
for _ in range(100):
    try:
        urllib.request.urlopen(BASE + '/auth/status', timeout=1); break
    except Exception:
        time.sleep(0.2)
log, errors, failures = [], [], []


def check(name, ok, detail=''):
    log.append(('PASS ' if ok else 'FAIL ') + name + (' - ' + detail if detail and not ok else ''))
    if not ok:
        failures.append(name)


def visible_in_panel(page, selector):
    """True when the element is shown and fully inside the history panel and the window."""
    box = page.locator(selector).first.bounding_box()
    panel = page.locator('#historyPanel').bounding_box()
    if not box or not page.locator(selector).first.is_visible():
        return False
    return box['x'] >= panel['x'] - 1 and box['x'] + box['width'] <= panel['x'] + panel['width'] + 1 and box['x'] + box['width'] <= WIDTH + 1


try:
    with sync_playwright() as p:
        browser = p.chromium.launch(channel='msedge', headless=True)
        ctx = browser.new_context(viewport={'width': WIDTH, 'height': 800}, accept_downloads=True)
        page = ctx.new_page()
        page.on('console', lambda m: errors.append(m.text) if m.type == 'error' and 'ERR_' not in m.text and 'Failed to load resource' not in m.text else None)
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto(BASE + '/')
        api = lambda method, path, body=None: page.evaluate(
            """async ([m, p, b]) => { const r = await fetch(p, {method: m, headers: {'Content-Type': 'application/json'}, body: b ? JSON.stringify(b) : undefined});
            const t = await r.text(); try { return {status: r.status, body: JSON.parse(t)}; } catch (e) { return {status: r.status, body: t}; } }""",
            [method, path, body])
        api('POST', '/auth/register', {'email': 'drive3@example.invalid', 'password': 'drive-password'})
        api('POST', '/user/settings', {'provider': 'openai', 'openaiKey': 'sk-flow-valid'})
        for title, text, todos in [
            ('Meeting Dec 3, 9:30 AM', 'We talked about pricing today. We decided to keep the starter plan at nine dollars and raise the team plan in spring. Nothing else was settled in this call.',
             [{'id': 1, 'text': 'Update the price page', 'done': False}]),
            ('Meeting Dec 4, 2:00 PM', 'Follow-up on pricing: the annual discount of twenty percent was approved by everyone present on the call and will start next quarter.',
             [{'id': 2, 'text': 'Draft the annual discount terms', 'done': False}]),
            ('Office move', 'The office move is scheduled for June and nobody has booked the removal van yet, so that needs to happen this week please.',
             [{'id': 3, 'text': 'Book the removal van', 'done': False}]),
        ]:
            mid = api('POST', '/meeting/start', {'title': title})['body']['id']
            api('POST', '/meeting/end', {'id': mid, 'transcript': text, 'wordCount': len(text.split()), 'totalCards': 0})
            api('POST', '/meeting/todos', {'id': mid, 'todos': json.dumps(todos)})
            time.sleep(0.05)
        # a meeting that "crashed": started, autosaved once, never ended
        crashed = api('POST', '/meeting/start', {'title': 'Budget call (crashed)'})['body']['id']
        api('POST', '/meeting/update', {'id': crashed, 'transcript': 'We had just started the budget review when the app closed unexpectedly on us.', 'wordCount': 13, 'totalCards': 0})
        # A second meeting that was also never ended and is newer: since a reload now brings the newest open meeting back on the live
        # screen, this one is restored there, and the older one above is what the Interrupted banner and History flow are about.
        newer = api('POST', '/meeting/start', {'title': 'Vendor call (still open)'})['body']['id']
        api('POST', '/meeting/update', {'id': newer, 'transcript': 'Vendor call in progress when the page was reloaded.', 'wordCount': 9, 'totalCards': 0})
        time.sleep(2.6)

        page.goto(BASE + '/')
        page.wait_for_selector('#interruptedBanner.show', timeout=8000)
        check('banner tells about the interrupted meeting once', 'cut short' in page.inner_text('#interruptedBannerText'))
        page.screenshot(path=os.path.join(OUT, '20-banner-%d.png' % WIDTH))
        page.click('#interruptedBanner button:has-text("Open in History")')
        page.wait_for_selector('#histInterrupted', state='visible')
        page.click('#tabTranscript')
        check('interrupted transcript shows autosaved text', 'budget review' in page.inner_text('#histTranscript'))
        page.screenshot(path=os.path.join(OUT, '21-interrupted-detail-%d.png' % WIDTH))
        page.click('#histFinishBtn')
        page.wait_for_selector('#histInterrupted', state='hidden')
        check('Finish this meeting hides the interrupted notice', True)
        page.click('#histDetail .hist-detail-hdr button')
        page.reload()
        page.wait_for_timeout(1200)
        check('banner is not shown a second time', 'show' not in (page.get_attribute('#interruptedBanner', 'class') or ''))

        # The reload brought the open vendor call back on the live screen; the customer ends it (asking past meetings is refused while a meeting is open without consent).
        page.click('#endMeetingBtn')
        page.wait_for_function('!currentMeetingId')
        page.click('#openHistoryBtn')
        page.wait_for_selector('#histNewProjectBtn')
        page.wait_for_timeout(500)
        check('first-time hint explains projects', page.is_visible('#histProjectHint'))
        for sel in ['#histSearchInput', '#histProjectFilter', '#histNewProjectBtn', '#histOpenTodosBtn', '#histAskInput', '#histAskBtn']:
            check('visible and inside the window: ' + sel, visible_in_panel(page, sel))
        page.screenshot(path=os.path.join(OUT, '22-history-first-%d.png' % WIDTH))

        # rename
        page.click('.hist-item:has-text("Dec 3, 9:30")')
        page.wait_for_selector('#histRenameBtn')
        page.click('#histRenameBtn')
        page.fill('#histRenameInput', '   ')
        page.click('#histRenameForm button:has-text("Save title")')
        page.wait_for_timeout(300)
        check('empty title refused with a message', 'cannot be empty' in page.inner_text('#histRenameError'))
        page.screenshot(path=os.path.join(OUT, '23-rename-error-%d.png' % WIDTH))
        page.fill('#histRenameInput', 'Pricing kickoff')
        page.click('#histRenameForm button:has-text("Save title")')
        page.wait_for_timeout(400)
        check('title changes in the detail header', page.inner_text('#histDetailTitle') == 'Pricing kickoff')
        # new project from the meeting itself
        page.click('.hist-meta-row button:has-text("New project")')
        page.fill('#histDetailNewProjectName', 'Pricing review')
        page.click('#histDetailNewProjectForm button:has-text("Create and file here")')
        page.wait_for_timeout(500)
        check('meeting filed in the new project', page.eval_on_selector('#histMeetingProject', 'e => e.options[e.selectedIndex].text') == 'Pricing review')
        page.screenshot(path=os.path.join(OUT, '24-detail-%d.png' % WIDTH))
        # a duplicate name is refused
        page.click('.hist-meta-row button:has-text("New project")')
        page.fill('#histDetailNewProjectName', 'pricing REVIEW')
        page.click('#histDetailNewProjectForm button:has-text("Create and file here")')
        page.wait_for_timeout(300)
        check('duplicate project name refused', 'already have a project' in page.inner_text('#histDetailNewProjectFormError'))
        page.click('#histDetailNewProjectForm button:has-text("Cancel")')
        page.click('#histDetail .hist-detail-hdr button')
        # second meeting into the project, via the Project box
        page.click('.hist-item:has-text("Dec 4, 2:00")')
        page.wait_for_selector('#histMeetingProject')
        page.select_option('#histMeetingProject', label='Pricing review')
        page.wait_for_timeout(500)
        page.click('#histDetail .hist-detail-hdr button')
        page.wait_for_timeout(300)
        items = page.locator('.hist-item').all_inner_texts()
        check('list shows the project on both filed meetings', sum('Pricing review' in t for t in items) == 2, str(items))
        page.screenshot(path=os.path.join(OUT, '25-list-with-projects-%d.png' % WIDTH))

        # filter
        page.select_option('#histProjectFilter', label=page.locator('#histProjectFilter option').nth(2).inner_text())
        page.wait_for_timeout(600)
        titles = page.locator('.hist-item-title').all_inner_texts()
        check('filter shows only the two filed meetings', len(titles) == 2 and all('Pricing' in t or 'Dec 4' in t for t in titles), str(titles))
        check('project actions shown', page.is_visible('#histProjectActions'))
        check('scope line shown', 'only' in page.inner_text('#histScope'))
        page.fill('#histSearchInput', 'discount')
        page.wait_for_timeout(700)
        check('search inside the filter', len(page.locator('.hist-item').all()) == 1)
        page.fill('#histSearchInput', 'removal van')
        page.wait_for_timeout(700)
        check('search for a word in another project finds nothing', 'No meetings' in page.inner_text('#histList'))
        page.click('#histSearchClear')
        page.wait_for_timeout(500)
        page.screenshot(path=os.path.join(OUT, '26-filtered-%d.png' % WIDTH))
        for sel in ['#histSearchInput', '#histProjectFilter', '#histOpenTodosBtn', '#histAskInput', '#histAskBtn']:
            check('filtered: visible ' + sel, visible_in_panel(page, sel))

        # ask inside the project
        page.fill('#histAskInput', 'what did we decide about pricing?')
        page.click('#histAskBtn')
        page.wait_for_selector('#histAnswer h4', timeout=15000)
        answer = page.inner_text('#histAnswer')
        check('answer comes from the project meetings', 'answer' in answer.lower() and 'Office move' not in answer, answer)
        page.screenshot(path=os.path.join(OUT, '27-ask-in-project-%d.png' % WIDTH))
        # open to-dos in the project and download
        page.click('#histOpenTodosBtn')
        page.wait_for_selector('.todo-row')
        todo_text = page.inner_text('#histTodoView')
        check('open to-dos limited to the project', 'Update the price page' in todo_text and 'Book the removal van' not in todo_text, todo_text)
        page.screenshot(path=os.path.join(OUT, '28-project-todos-%d.png' % WIDTH))
        with page.expect_download() as dl:
            page.click('#histTodoView button:has-text("Download these to-dos")')
        path = os.path.join(OUT, 'project-todos.txt'); dl.value.save_as(path)
        body = open(path, encoding='utf8').read()
        check('project to-do file has the project items only', 'OPEN TO-DOS: Pricing review' in body and 'Update the price page' in body and 'removal van' not in body, body)
        page.click('#histTodoView button[aria-label="Back to all meetings"]')
        # recap download with project name
        page.click('.hist-item:has-text("Pricing kickoff")')
        page.wait_for_selector('#histRecapDownloadBtn')
        with page.expect_download() as dl:
            page.click('#histRecapDownloadBtn')
        check('recap file named after the corrected title', dl.value.suggested_filename == 'Pricing kickoff - recap.md', dl.value.suggested_filename)
        path = os.path.join(OUT, 'Pricing kickoff - recap.md'); dl.value.save_as(path)
        recap = open(path, encoding='utf8').read()
        check('recap shows project and title', recap.startswith('# Pricing kickoff') and '**Project:** Pricing review' in recap)
        page.click('#histDetail .hist-detail-hdr button')
        # delete project keeps meetings
        page.once('dialog', lambda d: d.accept())
        page.click('#histProjectActions button:has-text("Delete project")')
        page.wait_for_timeout(700)
        check('after deleting the project all five meetings (the three finished ones, the finished crashed one and the restored one that was ended) are listed', len(page.locator('.hist-item').all()) == 5)
        page.screenshot(path=os.path.join(OUT, '29-after-delete-%d.png' % WIDTH))
        browser.close()
finally:
    server.kill()
check('no console errors', not errors, '; '.join(errors))
print('\n'.join(log))
sys.exit(1 if failures else 0)
