'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { server, browserFunctions } = require('./fixtures/flow-harness');
const { seedMeeting } = require('./fixtures/meetings');

const TODAY = '2026-12-10';
const text = (app, cookie, url) => app.fetch(cookie)(url).then(r => r.text());
// fetch's text() drops a leading byte-order mark, so spreadsheet files are decoded by hand.
const csvText = async (app, cookie, url) => { const b = Buffer.from(await (await app.fetch(cookie)(url)).arrayBuffer()); return b.toString('utf8').replace(/^\ufeff/, ''); };

async function seeded(t) {
  const app = await server(t);
  const cookie = await app.register();
  const project = (await app.request('POST', '/projects', { name: 'Café, "Launch"' }, cookie)).body;
  const { meetingId } = await seedMeeting(app, cookie, { title: 'Réunion, été', todos: [
    { id: 1, text: 'Send the quote, with "terms"', done: false, owner: 'Zoë Müller', due: '2026-12-05' },
    { id: 2, text: '=HYPERLINK("http://evil.example","click")', done: false, owner: '@boss', due: '2026-12-24' },
    { id: 3, text: '-2+3 is a plan', done: false, owner: '+44 7700', due: '2027-01-02' },
    { id: 4, text: '日本語のタスク', done: false },
    { id: 5, text: 'Finished one', done: true, owner: 'Sam', due: '2026-12-01' },
  ] });
  await app.request('POST', `/meeting/${meetingId}/project`, { projectId: project.id }, cookie);
  return { app, cookie, meetingId, project };
}

test('Export to-dos (text), the .ics file and the Markdown recap show owner and due date', async t => {
  const { app, cookie, meetingId } = await seeded(t);
  const txt = await text(app, cookie, `/meeting/${meetingId}/todos.txt`);
  assert.match(txt, /\[ \] Send the quote, with "terms" \(owner: Zoë Müller, due: 2026-12-05\)/);
  assert.match(txt, /\[ \] 日本語のタスク\r\n/, 'an item with neither shows no placeholder noise');
  assert.match(txt, /\[x\] Finished one \(owner: Sam, due: 2026-12-01\)/);

  const ics = await text(app, cookie, `/meeting/${meetingId}/todos.ics`);
  assert.match(ics, /SUMMARY:Send the quote\\, with "terms"\r\nDUE;VALUE=DATE:20261205\r\nDESCRIPTION:Owner: Zoë Müller\r\n/);
  assert.equal((ics.match(/DUE;VALUE=DATE:/g) || []).length, 4, 'one DUE per dated item, none for the undated one');

  const md = await text(app, cookie, `/meeting/${meetingId}/recap.md`);
  assert.match(md, /- \[ \] Send the quote, with "terms" \(owner: Zoë Müller, due: 2026-12-05\)/);
  assert.match(md, /- \[x\] Finished one \(owner: Sam, due: 2026-12-01\)/);
  assert.match(md, /- \[ \] 日本語のタスク\n/);
});

test('the project to-do download shows owner and due date', async t => {
  const { app, cookie, project } = await seeded(t);
  const txt = await text(app, cookie, `/project/${project.id}/todos.txt`);
  assert.match(txt, /\[ \] Send the quote, with "terms" \(owner: Zoë Müller, due: 2026-12-05\)/);
});

test('the spreadsheet download has a UTF-8 byte-order mark, escaped quotes, neutralised formulas and the five columns', async t => {
  const { app, cookie, project } = await seeded(t);
  const res = await app.fetch(cookie)(`/todos/open.csv?today=${TODAY}`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /^text\/csv; charset=utf-8/);
  assert.match(res.headers.get('content-disposition'), /attachment; filename="open-to-dos\.csv"/);
  const bytes = Buffer.from(await res.arrayBuffer());
  assert.deepEqual([...bytes.subarray(0, 3)], [0xEF, 0xBB, 0xBF], 'starts with a UTF-8 byte-order mark');
  const csv = bytes.toString('utf8').slice(1);   // after the mark
  const lines = csv.split('\r\n');
  assert.equal(lines[0], '"Owner","Due","Status","Meeting","Project","To-do"');
  // Overdue first, then soonest, then undated.
  assert.equal(lines[1], '"Zoë Müller","2026-12-05","Overdue","Réunion, été","Café, ""Launch""","Send the quote, with ""terms"""');
  assert.equal(lines[2], `"'@boss","2026-12-24","Open","Réunion, été","Café, ""Launch""","'=HYPERLINK(""http://evil.example"",""click"")"`);
  assert.equal(lines[3], `"'+44 7700","2027-01-02","Open","Réunion, été","Café, ""Launch""","'-2+3 is a plan"`);
  assert.equal(lines[4], '"","","Open","Réunion, été","Café, ""Launch""","日本語のタスク"');
  assert.equal(lines.length, 6, 'header, four open items, trailing newline; the done item is left out');
  for (const line of lines.slice(1, 5)) for (const cell of line.slice(1, -1).split('","')) assert.doesNotMatch(cell, /^[=+\-@]/, 'no cell starts like a formula: ' + cell);

  // The same filters as the screen.
  const overdue = (await csvText(app, cookie, `/todos/open.csv?today=${TODAY}&overdue=1`)).split('\r\n');
  assert.equal(overdue.length, 3);
  const mine = (await csvText(app, cookie, `/todos/open.csv?today=${TODAY}&owner=${encodeURIComponent('zoë müller')}`)).split('\r\n');
  assert.equal(mine.length, 3);
  const scoped = (await csvText(app, cookie, `/todos/open.csv?today=${TODAY}&project=${project.id}`)).split('\r\n');
  assert.equal(scoped.length, 6);
  const withDone = (await csvText(app, cookie, `/todos/open.csv?today=${TODAY}&done=1`));
  assert.match(withDone, /"Sam","2026-12-01","Done"/);
  // Another account sees none of it.
  const other = await app.register('other@example.invalid');
  assert.equal((await csvText(app, other, '/todos/open.csv')), '"Owner","Due","Status","Meeting","Project","To-do"\r\n');
});

test("the live page's own Export action items file lists owner and due date", async t => {
  const ui = browserFunctions(['esc', 'exportTodos', 'exportTodosIcs', 'icsEscape', 'icsFold'], {
    todos: [{ id: 1, text: 'Send the quote', done: false, time: '10:00', owner: 'Sam', due: '2026-12-18' }, { id: 2, text: 'Plain one', done: false, time: '10:01' }],
  });
  ui.context.exportTodos();
  const file = await ui.blobs.at(-1).text();
  assert.match(file, /\[ \] Send the quote \(owner: Sam, due: 2026-12-18\) \(10:00\)/);
  assert.match(file, /\[ \] Plain one \(10:01\)/);
  ui.context.exportTodosIcs();
  const ics = await ui.blobs.at(-1).text();
  assert.match(ics, /DUE;VALUE=DATE:20261218/);
  assert.match(ics, /DESCRIPTION:Owner: Sam/);
});
