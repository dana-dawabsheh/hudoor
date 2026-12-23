import * as S from './sdk.js';
import { icon, logo, clock, plural, toast, ask } from './ui.js';
import { saveSection, saveAll } from './export.js';
import { sheetPage, sheetMarks, deleteSheet } from './sheet.js';
import { TEACHER_EMAIL, QR_SECONDS, AUTO_CLOSE_MINUTES } from './config.js';

const LATE_MINUTES = 10;        // minutes after "Start attendance" before a check-in counts as late
const LATES_PER_ABSENCE = 3;    // this many lates add up to one absence

const { db, auth, doc, collection, getDocs, onSnapshot, esc } = S;
const app = document.getElementById('app');
const side = document.getElementById('side');
const $ = id => document.getElementById(id);
const all = async (...path) => (await getDocs(collection(db, ...path))).docs.map(d => ({ id: d.id, ...d.data() }));
const time = t => t?.toMillis ? t.toMillis() : Date.now();
const day = (s, o) => new Date(time(s.createdAt)).toLocaleDateString('en-GB', o);
const shortDate = s => day(s, { day: 'numeric', month: 'short' });
const fullDate = s => day(s, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const byTime = (a, b) => time(a.createdAt) - time(b.createdAt);
const byName = (a, b) => a.name.localeCompare(b.name);

// One status per student: present, late, excused, absent, or '' when nothing is recorded.
// The teacher's own choice wins over the check-in time.
export function statusOf(mark, session) {
  if (!mark) return '';
  if (mark.status === 'removed') return 'absent';
  if (mark.status !== 'present') return mark.status;
  const late = mark.late ?? !!(mark.at && time(mark.at) - time(session.createdAt) > LATE_MINUTES * 60000);
  return late ? 'late' : 'present';
}

// ---------- Guests: students of another section of the same course ----------
const norm = t => t.trim().toLowerCase().replace(/\s+/g, ' ');
const siblings = sec => sections.filter(s => s.id !== sec.id && norm(s.course) === norm(sec.course));
async function courseKey(course) {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(norm(course)));
  return [...new Uint8Array(h)].slice(0, 10).map(b => b.toString(16).padStart(2, '0')).join('');
}
// The security rules look up this list to accept a guest
async function saveMembers(sec, ids) {
  const key = await courseKey(sec.course);
  for (let i = 0; i < ids.length; i += 400) {
    const b = S.writeBatch(db);
    ids.slice(i, i + 400).forEach(id => b.set(doc(db, 'courses', key, 'members', id), { sectionId: sec.id }));
    await b.commit();
  }
  if (sec.ckey !== key) await S.updateDoc(doc(db, 'sections', sec.id), { ckey: key });
  sec.ckey = key;
  return key;
}
async function dropMembers(sec, ids) {
  if (!sec.ckey) return;
  for (const id of ids) {
    const r = doc(db, 'courses', sec.ckey, 'members', id);
    if ((await S.getDoc(r)).data()?.sectionId === sec.id) await S.deleteDoc(r);
  }
}
// Makes sure every section of this course is on the list, then returns the course key
async function courseReady(sec) {
  const key = await courseKey(sec.course);
  for (const s of [...siblings(sec), sec])
    if (s.ckey !== key) await saveMembers(s, (await all('sections', s.id, 'roster')).map(r => r.id));
  return key;
}
const people = {};
export async function guestInfo(ckey, id) {
  if (people[id]) return people[id];
  const from = (await S.getDoc(doc(db, 'courses', ckey || '-', 'members', id))).data()?.sectionId;
  const [r, s] = from ? await Promise.all([S.getDoc(doc(db, 'sections', from, 'roster', id)), S.getDoc(doc(db, 'sections', from))]) : [];
  return people[id] = { id, name: r?.data()?.name || id, sectionId: from, from: s?.data()?.name || 'another section' };
}

let cleanup = [];
const leave = () => { cleanup.forEach(f => f()); cleanup = []; document.body.classList.remove('projector', 'menu'); };

const run = fn => async (...a) => {
  try { return await fn(...a); }
  catch (e) {
    console.error(e);
    toast(e.code === 'permission-denied'
      ? 'Firebase refused this. Check that your email matches in config.js and firestore.rules.'
      : 'Not saved. Check your connection and try again.');
  }
};

// ---------- Sign in ----------
S.onAuthStateChanged(auth, user => {
  leave();
  const ok = user && (S.DEMO || user.email?.toLowerCase() === TEACHER_EMAIL.toLowerCase());
  document.body.classList.toggle('signedout', !ok);
  if (ok) return route();
  side.innerHTML = '';
  app.innerHTML = `<div class="gate"><div class="gate-in">${logo}<h1>Hudoor</h1>
    <p>Attendance and lab sheets for your sections.</p>
    ${user ? `<p class="error">${esc(user.email)} is not the instructor account.</p>` : ''}
    <button id="in" class="btn main big">Sign in with Google</button>
    <p class="fine"><a href="index.html">I am a student</a></p></div></div>`;
  $('in').onclick = run(S.login);
});

// ---------- Navigation: #section/ID/tab, #session/ID, #sheet/ID ----------
let sections = [];
addEventListener('hashchange', () => auth.currentUser && route());
const route = run(async () => {
  leave();
  sections = (await all('sections')).sort(byTime);
  const [page, id, tab] = location.hash.slice(1).split('/');
  if (page === 'section') await sectionPage(id, tab || 'labs');
  else if (page === 'session') await sessionPage(id);
  else if (page === 'sheet') await sheetPage(id, { app, run, cleanup, byName, fullDate, statusOf, crumbs, drawSide, guestInfo });
  else await homePage();
  scrollTo(0, 0);
});

function drawSide(current) {
  side.innerHTML = `<div class="brandrow"><a class="brand" href="#">${logo}<span>Hudoor</span></a>
      <button id="burger" class="btn ghost" aria-label="Menu">${icon('menu')}</button></div>
    <nav aria-label="Sections"><a class="new" href="#">All sections</a>
      ${sections.map(s => `<a href="#section/${s.id}" ${s.id === current ? 'aria-current="true"' : ''}>
        <b dir="auto">${esc(s.course)}</b><span dir="auto">${esc(s.name)}</span></a>`).join('')}</nav>
    <div class="who">${S.DEMO ? '<p class="demo">Demo data. Nothing here is real.</p>'
      : `<p>${esc(auth.currentUser.email)}</p><button id="out" class="btn ghost">${icon('out')}Sign out</button>`}</div>`;
  if ($('out')) $('out').onclick = () => S.signOut(auth);
  $('burger').onclick = () => document.body.classList.toggle('menu');
}
const crumbs = (sec, extra = '') => `<p class="crumbs"><a href="#section/${sec.id}" dir="auto">${esc(sec.course)}, ${esc(sec.name)}</a>${extra}</p>`;

// ---------- All sections ----------
async function homePage() {
  drawSide();
  const [sessions, counts] = await Promise.all([all('sessions'), Promise.all(sections.map(s => all('sections', s.id, 'roster')))]);
  app.innerHTML = `<header class="head"><h1>Sections</h1><div class="row">${sections.length ? `<button id="zip" class="btn">${icon('down')}Download all reports</button>` : ''}
      <button id="new" class="btn main">${icon('plus')}New section</button></div></header>
    ${sections.length ? `<ul class="list">${sections.map((s, i) => {
      const mine = sessions.filter(x => x.sectionId === s.id).sort(byTime), last = mine.at(-1);
      return `<li><a href="#section/${s.id}"><span class="grow"><b dir="auto">${esc(s.course)}</b><span dir="auto">${esc(s.name)}</span></span>
        <span class="col">${plural(counts[i].length, 'student')}</span><span class="col">${plural(mine.length, 'lab')}</span>
        <span class="col wide">${!last ? 'No labs yet' : last.status === 'open' ? '<i class="tag live">Check-in open</i>' : `Last lab ${shortDate(last)}`}</span>${icon('chev')}</a></li>`;
    }).join('')}</ul>` : `<div class="empty"><h2>Add your first section</h2><p>Create a section, paste its students from Excel, and you are ready to take attendance.</p></div>`}
    <form id="add" class="panel" ${sections.length ? 'hidden' : ''}><h2>New section</h2><div class="fields">
      <label>Course<input name="course" required placeholder="Intro to Computer Science"></label>
      <label>Section<input name="name" required placeholder="Sunday 8:00"></label>
      <label class="tiny">Absence limit<input name="limit" type="number" min="1" value="3" required></label></div>
      <button class="btn main">Create section</button></form>`;
  if ($('zip')) $('zip').onclick = run(async () => {
    const b = $('zip'), label = b.innerHTML;
    b.disabled = true; b.textContent = 'Preparing files';
    try {
      const courses = {};
      for (const s of sections) (courses[norm(s.course)] ??= []).push(await reportData(s));
      await saveAll(Object.values(courses), excelDate, clock);
      toast(`Downloaded ${plural(Object.keys(courses).length, 'course file')} in one zip.`);
    } finally { b.disabled = false; b.innerHTML = label; }
  });
  $('new').onclick = () => { $('add').hidden = false; $('add').querySelector('input').focus(); };
  $('add').onsubmit = run(async e => {
    e.preventDefault();
    const f = new FormData(e.target), id = S.randomId(10);
    await S.setDoc(doc(db, 'sections', id), {
      course: f.get('course').trim(), name: f.get('name').trim(), limit: +f.get('limit'), createdAt: S.serverTimestamp()
    });
    location.hash = `section/${id}/students`;
  });
}

// ---------- One section ----------
async function sectionPage(id, tab) {
  const sec = sections.find(s => s.id === id);
  if (!sec) return location.hash = '';
  drawSide(id);
  const tabs = { labs: ['Labs', labsTab], students: ['Students', studentsTab], report: ['Report', reportTab], settings: ['Settings', settingsTab] };
  if (!tabs[tab]) tab = 'labs';
  app.innerHTML = `<header class="head"><div><h1 dir="auto">${esc(sec.course)}</h1><p class="sub" dir="auto">${esc(sec.name)}</p></div></header>
    <nav class="tabs" aria-label="Section">${Object.entries(tabs).map(([k, [v]]) =>
      `<a href="#section/${id}/${k}" ${k === tab ? 'aria-current="page"' : ''}>${v}</a>`).join('')}</nav>
    <section id="body"><p class="loading">Loading</p></section>`;
  await tabs[tab][1](sec);
}

const sessionsOf = async id => (await all('sessions')).filter(s => s.sectionId === id).sort(byTime);

async function labsTab(sec) {
  const [sessions, roster] = await Promise.all([sessionsOf(sec.id), all('sections', sec.id, 'roster')]);
  if (!roster.length) {
    $('body').innerHTML = `<div class="empty"><h2>No students yet</h2><p>Add the class list first. Only listed students can check in.</p>
      <a class="btn main" href="#section/${sec.id}/students">Add students</a></div>`;
    return;
  }
  $('body').innerHTML = `<form id="start" class="start"><label>Lab title<input name="title" value="Lab ${sessions.length + 1}" required></label>
      <button class="btn main big">Start attendance</button></form>
    ${sessions.length ? `<ul class="list">${[...sessions].reverse().map(s => `<li><a href="#session/${s.id}">
      <span class="grow"><b dir="auto">${esc(s.title)}</b><span>${fullDate(s)}</span></span>
      <span class="col">${s.hasSheet ? 'Lab sheet' : ''}</span>
      <span class="col">${s.status === 'open' ? '<i class="tag live">Check-in open</i>' : clock(s.createdAt)}</span>${icon('chev')}</a></li>`).join('')}</ul>` : ''}`;
  $('start').onsubmit = run(async e => {
    e.preventDefault();
    const id = S.randomId(8), title = new FormData(e.target).get('title').trim();
    e.submitter && (e.submitter.disabled = true);
    await S.setDoc(doc(db, 'sessions', id), {
      sectionId: sec.id, ckey: await courseReady(sec), title, status: 'open', createdAt: S.serverTimestamp()
    });
    location.hash = 'session/' + id;
  });
}

// ---------- Students ----------
// Each line holds a student number and a name, in either order (straight from Excel)
export function parseRoster(text) {
  const good = [], bad = [];
  for (const raw of S.latinDigits(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const id = line.match(/\d{5,}/)?.[0];
    const name = id && line.replace(id, ' ').replace(/^[\s\d.,;:|-]+/, '').replace(/[\s,;|-]+$/, '').replace(/[\s,;|]+/g, ' ');
    name ? good.push({ id, name }) : bad.push(line);
  }
  return { good, bad };
}
// Anyone who knows a student number can read this directory, so it only holds first names.
// Compound names such as "Abd Alrahman" count as one name.
export const firstName = name => {
  const w = name.split(' ');
  return w.slice(0, /^(عبد|أبو|ابو|abd|abdul|abdel|abu)$/i.test(w[0]) ? 2 : 1).join(' ');
};

async function studentsTab(sec) {
  const [roster, linked] = await Promise.all([all('sections', sec.id, 'roster'), all('students')]);
  const link = Object.fromEntries(linked.map(s => [s.id, s]));
  roster.sort(byName);
  $('body').innerHTML = `${roster.length ? `<div class="scroll"><table class="table"><thead><tr><th>Name</th><th>Student number</th><th>Account</th><th></th></tr></thead><tbody>
      ${roster.map(s => `<tr><td dir="auto"><b>${esc(s.name)}</b></td><td class="num">${esc(s.id)}</td>
        <td>${link[s.id] ? esc(link[s.id].email) : '<span class="soft">Not signed in yet</span>'}</td>
        <td class="acts">${link[s.id] ? `<button class="btn small" data-unlink="${esc(s.id)}">Unlink</button>` : ''}
        <button class="btn small" data-drop="${esc(s.id)}">Remove</button></td></tr>`).join('')}</tbody></table></div>` : ''}
    <form id="import" class="panel"><h2>Add students</h2>
      <label>Copy the number and name columns from Excel and paste them here, one student per line.
      <textarea name="text" rows="7" dir="auto" required placeholder="22610001  Layan Odeh"></textarea></label>
      <button class="btn main">Add students</button></form>`;
  $('import').onsubmit = run(async e => {
    e.preventDefault();
    const { good, bad } = parseRoster(new FormData(e.target).get('text'));
    for (let i = 0; i < good.length; i += 200) {
      const b = S.writeBatch(db);
      good.slice(i, i + 200).forEach(s => {
        b.set(doc(db, 'directory', s.id), { name: firstName(s.name) });
        b.set(doc(db, 'sections', sec.id, 'roster', s.id), { name: s.name });
      });
      await b.commit();
    }
    await saveMembers(sec, good.map(s => s.id));
    await studentsTab(sec);
    toast(`${plural(good.length, 'student')} added.` + (bad.length ? ` Skipped ${plural(bad.length, 'line')}: ${bad.slice(0, 2).join(', ')}` : ''));
  });
  $('body').onclick = run(async e => {
    const { unlink, drop } = e.target.dataset;
    if (unlink && await ask({ title: 'Unlink this account?', body: 'The student can then link their number to a different Google account.', yes: 'Unlink' })) {
      const b = S.writeBatch(db);
      b.delete(doc(db, 'students', unlink));
      b.delete(doc(db, 'users', link[unlink].uid));
      await b.commit();
      return studentsTab(sec);
    }
    if (drop && await ask({ title: 'Remove this student?', body: 'They disappear from the section and its report.', yes: 'Remove', danger: true })) {
      await S.deleteDoc(doc(db, 'sections', sec.id, 'roster', drop));
      await clearStanding(sec.id, [drop]);
      await dropMembers(sec, [drop]);
      return studentsTab(sec);
    }
  });
}

// ---------- Section settings ----------
async function deleteSession(id) {
  await deleteSheet(id);
  for (const sub of ['attendance', 'devices', 'tokens'])
    for (const d of await all('sessions', id, sub)) await S.deleteDoc(doc(db, 'sessions', id, sub, d.id));
  await S.deleteDoc(doc(db, 'sessions', id));
}
async function settingsTab(sec) {
  $('body').innerHTML = `<form id="set" class="panel"><h2>Section details</h2><div class="fields">
      <label>Course<input name="course" value="${esc(sec.course)}" dir="auto" required></label>
      <label>Section<input name="name" value="${esc(sec.name)}" dir="auto" required></label>
      <label class="tiny">Absence limit<input name="limit" type="number" min="1" value="${sec.limit}" required></label></div>
      <button class="btn main">Save changes</button></form>
    <div class="panel"><h2>Delete section</h2><p>Deletes its labs, attendance, and lab sheets. This cannot be undone.</p>
      <button id="gone" class="btn danger">Delete section</button></div>`;
  $('set').onsubmit = run(async e => {
    e.preventDefault();
    const f = new FormData(e.target), renamed = norm(f.get('course')) !== norm(sec.course);
    const ids = renamed ? (await all('sections', sec.id, 'roster')).map(r => r.id) : [];
    if (renamed) await dropMembers(sec, ids);
    await S.updateDoc(doc(db, 'sections', sec.id), { course: f.get('course').trim(), name: f.get('name').trim(), limit: +f.get('limit') });
    if (renamed) {
      const ckey = await saveMembers({ ...sec, course: f.get('course').trim() }, ids);
      for (const s of await sessionsOf(sec.id)) await S.updateDoc(doc(db, 'sessions', s.id), { ckey });
    }
    await route();
    toast('Changes saved.');
    refreshStanding(sections.find(s => s.id === sec.id));
  });
  $('gone').onclick = run(async () => {
    if (!await ask({ title: `Delete ${sec.course}, ${sec.name}?`, body: 'Download the Excel report first if you still need it. This cannot be undone.', yes: 'Delete section', danger: true })) return;
    $('gone').disabled = true; $('gone').textContent = 'Deleting';
    for (const s of await sessionsOf(sec.id)) await deleteSession(s.id);
    const roster = await all('sections', sec.id, 'roster');
    await clearStanding(sec.id, roster.map(r => r.id));
    await dropMembers(sec, roster.map(r => r.id));
    for (const r of roster) await S.deleteDoc(doc(db, 'sections', sec.id, 'roster', r.id));
    await S.deleteDoc(doc(db, 'sections', sec.id));
    location.hash = '';
    toast('Section deleted.');
  });
}

// ---------- One lab: live code and class list ----------
const STATES = { present: 'Present', late: 'Late', absent: 'Absent', excused: 'Excused' };

async function sessionPage(id) {
  const first = await S.getDoc(doc(db, 'sessions', id));
  if (!first.exists()) return location.hash = '';
  let session = { id, ...first.data() };
  const sec = sections.find(s => s.id === session.sectionId);
  if (!sec) return location.hash = '';
  const roster = (await all('sections', sec.id, 'roster')).sort(byName);
  let marks = {}, guests = [];
  const listed = new Set(roster.map(s => s.id));
  drawSide(sec.id);

  app.innerHTML = `<header class="head hide-p"><div>${crumbs(sec)}<h1 dir="auto">${esc(session.title)}</h1>
      <p class="sub">${fullDate(session)}, started ${clock(session.createdAt)}</p></div>
      <a class="btn" href="#sheet/${id}">${icon('sheet')}Lab sheet</a></header>
    <div class="lab"><section id="screen" class="screen"></section>
      <section class="hide-p"><div id="sum" class="sum"></div><ul id="list" class="roll"></ul>
      <button id="del" class="btn ghost red">${icon('trash')}Delete this lab</button></section></div>`;

  const put = run(async (sid, data) => {
    await S.setDoc(doc(db, 'sessions', id, 'attendance', sid), data, { merge: true });
    if (session.status === 'closed') later();
  });
  // After a change, update what students see once the clicking stops
  let due = null;
  // Guests count in their own section, so those sections are refreshed as well
  const refreshAll = () => [sec, ...sections.filter(s => guests.some(g => g.sectionId === s.id))].forEach(s => refreshStanding(s));
  const later = () => { clearTimeout(due); due = setTimeout(() => { due = null; refreshAll(); }, 2500); };
  const st = s => statusOf(marks[s.id], session);

  function draw() {
    const n = k => roster.filter(s => st(s) === k).length, here = n('present') + n('late');
    const visiting = guests.filter(s => ['present', 'late'].includes(st(s))).length;
    $('sum').innerHTML = `<h2>${here} of ${roster.length} here</h2><p>${[[visiting, visiting === 1 ? 'guest' : 'guests'], [n('late'), 'late'], [n('excused'), 'excused'],
      [roster.length - here - n('excused'), session.status === 'open' ? 'not here yet' : 'absent']].filter(x => x[0]).map(x => x.join(' ')).join(', ')}</p>`;
    // Newest check-in first, then everyone who has not checked in
    const at = s => marks[s.id]?.at ? time(marks[s.id].at) : 0;
    const on = s => ['present', 'late'].includes(st(s));
    const order = [...roster].sort((a, b) => on(b) - on(a) || (on(a) ? at(b) - at(a) : 0) || byName(a, b));
    const row = s => {
      const v = st(s), m = marks[s.id];
      return `<li class="s-${v || 'none'}"><div><b dir="auto">${esc(s.name)}</b><span class="num">${esc(s.id)}</span>${s.from ? `<span class="tagfrom">from <bdi>${esc(s.from)}</bdi></span>` : ''}
        ${on(s) && m.at ? `<span>checked in ${clock(m.at)}</span>` : ''}${v === 'excused' && m.note ? `<span dir="auto">${esc(m.note)}</span>` : ''}</div>
        <div class="seg" role="group" aria-label="Status for ${esc(s.name)}">${Object.entries(STATES).filter(([k]) => !s.from || k !== 'excused').map(([k, t]) =>
          `<button data-s="${esc(s.id)}" data-to="${k}" aria-pressed="${k === v}">${t}</button>`).join('')}</div></li>`;
    };
    $('list').innerHTML = order.map(row).join('') + (guests.length ? `<li class="group"><h2>Guests</h2><span>They count in their own section, in the lab with the same title.</span></li>${guests.map(row).join('')}` : '');
    // Seats fill in arrival order and carry no names, so they are safe to project
    if ($('seats')) {
      $('here').textContent = here;
      $('plus').textContent = visiting ? `, plus ${plural(visiting, 'guest')}` : '';
      $('seats').innerHTML = roster.map((_, i) => `<i class="${i < here ? 'on' : ''}"></i>`).join('') + '<i class="on"></i>'.repeat(visiting);
    }
  }
  $('list').onclick = async e => {
    const { s, to } = e.target.dataset;
    if (!s) return;
    if (to === 'present' || to === 'late') return put(s, { status: 'present', late: to === 'late' });
    if (to === 'absent') return put(s, { status: 'removed' });
    const note = await ask({ title: 'Excused absence', body: 'It will not count toward the absence limit.', yes: 'Mark excused', input: 'Reason (optional)' });
    if (note !== null) put(s, { status: 'excused', note });
  };
  $('del').onclick = run(async () => {
    if (!await ask({ title: 'Delete this lab?', body: 'Its attendance and lab sheet are deleted too. This cannot be undone.', yes: 'Delete lab', danger: true })) return;
    leave();
    await deleteSession(id);
    refreshAll();
    location.hash = `section/${sec.id}`;
  });

  // ---- Rotating code ----
  let timer = null, live = [], startedAt = 0, gone = false;
  const setStatus = run(async status => {
    await S.updateDoc(doc(db, 'sessions', id), status === 'open' ? { status, ckey: await courseReady(sec) } : { status });
    if (status === 'closed') later();
  });
  const dropToken = t => S.deleteDoc(doc(db, 'sessions', id, 'tokens', t)).catch(() => {});

  async function tick() {
    if (Date.now() - startedAt > AUTO_CLOSE_MINUTES * 60000) return setStatus('closed');
    const token = S.randomId(12);
    try {
      // Save the code on the server first, then show it
      await S.setDoc(doc(db, 'sessions', id, 'tokens', token), { createdAt: S.serverTimestamp() });
      if (!timer) return dropToken(token);
      const url = new URL('index.html', location.href);
      url.hash = ''; url.search = `?s=${id}&t=${token}`;
      const qr = qrcode(0, 'M');
      qr.addData(url.href); qr.make();
      $('qr').innerHTML = qr.createSvgTag({ scalable: true, margin: 0 });
      $('qr').dataset.url = url.href;
      $('beat').replaceWith($('beat').cloneNode());
      if ($('try')) $('try').href = url.href;
      $('qrerr').textContent = '';
      live.push(token);
      while (live.length > (S.DEMO ? 30 : 5)) dropToken(live.shift());
    } catch (e) {
      console.error(e);
      if (!timer) return;
      $('qr').innerHTML = '';
      $('qrerr').textContent = 'No connection, so the code is paused. Retrying.';
    }
  }
  const stopQR = () => { clearInterval(timer); timer = null; live.splice(0).forEach(dropToken); };
  const project = on => {
    document.body.classList.toggle('projector', on);
    if (on) document.documentElement.requestFullscreen?.().catch(() => {});
    else if (document.fullscreenElement) document.exitFullscreen();
  };
  const fs = () => { if (!document.fullscreenElement) document.body.classList.remove('projector'); };
  document.addEventListener('fullscreenchange', fs);

  function drawScreen() {
    if (gone) return;
    if (session.status !== 'open') {
      stopQR();
      if (document.body.classList.contains('projector')) project(false);
      $('screen').className = 'screen shut';
      $('screen').innerHTML = `<h2>Check-in is closed</h2><p>You can still change anyone's status. Reopening keeps the original start time, so new arrivals count as late.</p>
        <button id="open" class="btn">Reopen check-in</button>`;
      $('open').onclick = () => setStatus('open');
    } else if (!timer) {
      $('screen').className = 'screen';
      $('screen').innerHTML = `<div class="code"><div id="qr" role="img" aria-label="Check-in code"></div>
          <div class="track" style="--s:${QR_SECONDS}s"><i id="beat"></i></div></div>
        <div class="info"><h2 class="only-p">Scan to check in</h2><p class="only-p">Open your phone camera and point it at the code. It changes every ${QR_SECONDS} seconds.</p>
          <p id="qrerr" class="error"></p>
          <p class="big"><b id="here">0</b> of ${roster.length} here<span id="plus"></span></p><div id="seats" class="seats" aria-hidden="true"></div>
          <div class="row"><button id="wide" class="btn gold hide-p">${icon('expand')}Show on projector</button>
          <button id="back" class="btn only-p">Back to class list</button>
          <button id="stop" class="btn">Close check-in</button></div>
          ${S.DEMO ? '<p class="fine hide-p"><a id="try" target="_blank">Try it as a student</a> with a number from 22610001 to 22610008</p>' : ''}</div>`;
      $('stop').onclick = () => setStatus('closed');
      $('wide').onclick = () => project(true);
      $('back').onclick = () => project(false);
      startedAt = Date.now();
      timer = setInterval(tick, QR_SECONDS * 1000);
      tick();
    }
  }
  const lost = e => { console.error(e); toast('Live updates stopped. Reload the page.'); };
  cleanup.push(() => { if (due) { clearTimeout(due); refreshAll(); } },
    () => { gone = true; stopQR(); if (document.fullscreenElement) document.exitFullscreen(); },
    () => document.removeEventListener('fullscreenchange', fs),
    onSnapshot(doc(db, 'sessions', id), s => {
      if (!s.exists() || gone) return;
      session = { id, ...s.data() }; drawScreen(); draw();
    }, lost),
    onSnapshot(collection(db, 'sessions', id, 'attendance'), async s => {
      if (gone) return;
      marks = Object.fromEntries(s.docs.map(d => [d.id, d.data()])); draw();
      const ids = Object.keys(marks).filter(x => !listed.has(x));
      if (ids.length === guests.length) return;
      const found = await Promise.all(ids.map(x => guestInfo(session.ckey, x)));
      if (!gone) { guests = found.sort(byName); draw(); }
    }, lost));
}

// ---------- Report ----------
const LETTER = { present: 'P', late: 'L', absent: 'A', excused: 'E', guest: 'G', guestlate: 'GL' };
const MEANING = { ...STATES, guest: 'Guest in another section', guestlate: 'Guest, late' };

// Attendance totals for every student over the labs whose check-in is closed
async function tally(sec) {
  const [every, roster] = await Promise.all([all('sessions'), all('sections', sec.id, 'roster')]);
  roster.sort(byName);
  const closed = every.filter(s => s.status === 'closed').sort(byTime), done = closed.filter(s => s.sectionId === sec.id);
  const others = new Set(siblings(sec).map(s => s.id));
  // The same lab in the other sections of this course
  const twins = done.map(d => closed.filter(s => others.has(s.sectionId) && norm(s.title) === norm(d.title)));
  const marks = await Promise.all(done.map(async s => Object.fromEntries((await all('sessions', s.id, 'attendance')).map(a => [a.id, a]))));
  const rows = await Promise.all(roster.map(async s => {
    const cells = marks.map((m, i) => statusOf(m[s.id], done[i]) || 'absent'), host = {};
    // Absent here, but present in the same lab with another section?
    await Promise.all(cells.map(async (c, i) => {
      if (c !== 'absent') return;
      for (const t of twins[i]) {
        const v = statusOf((await S.getDoc(doc(db, 'sessions', t.id, 'attendance', s.id))).data(), t);
        if (v !== 'present' && v !== 'late') continue;
        cells[i] = v === 'late' ? 'guestlate' : 'guest';
        host[i] = t.id;
        return;
      }
    }));
    const n = c => cells.filter(x => x === c).length;
    const late = n('late') + n('guestlate'), fromLate = Math.floor(late / LATES_PER_ABSENCE), total = n('absent') + fromLate;
    return { ...s, cells, host, late, guest: n('guest') + n('guestlate'), notes: marks.map(m => m[s.id]?.note), excused: n('excused'), attended: n('present') + n('guest') + late, missed: n('absent'), fromLate, total,
      missedLabs: done.filter((_, i) => cells[i] === 'absent').map(d => `${d.title} (${shortDate(d)})`),
      level: total >= sec.limit ? 'over' : total && total === sec.limit - 1 ? 'near' : '' };
  }));
  // Head counts per lab, as they were in the room
  const listed = new Set(roster.map(s => s.id));
  const labs = done.map((d, i) => {
    const n = c => roster.filter(s => (statusOf(marks[i][s.id], d) || 'absent') === c).length;
    return { ...d, present: n('present'), late: n('late'), absent: n('absent'), excused: n('excused'),
      guests: Object.values(marks[i]).filter(m => !listed.has(m.id) && ['present', 'late'].includes(statusOf(m, d))).length };
  });
  return { sec, done, rows, labs };
}

// The tally plus lab sheet marks: everything the report and the Excel files show
async function reportData(sec) {
  const data = await tally(sec), { done, rows, labs } = data;
  const sheets = await Promise.all(done.map(s => sheetMarks(s.id)));
  const away = {};
  await Promise.all([...new Set(rows.flatMap(r => Object.values(r.host)))].map(async h => away[h] = await sheetMarks(h)));
  for (const r of rows) {
    // A lab the student was excused from does not count toward participation
    const counted = sheets.map((m, i) => r.cells[i] === 'excused' ? null : r.host[i] && away[r.host[i]] || m).filter(Boolean);
    r.got = counted.reduce((a, m) => a + (m[r.id] ?? 0), 0);
    r.of = counted.length * 2;
  }
  labs.forEach((l, i) => { l.submitted = sheets[i] && Object.keys(sheets[i]).length; });
  return { ...data, anySheet: sheets.some(Boolean) || Object.values(away).some(Boolean) };
}
const excelDate = s => day(s, { day: '2-digit', month: 'short', year: 'numeric' });

// Each student can read one small document with their own absence count
async function saveStanding(sec, rows) {
  for (let i = 0; i < rows.length; i += 200) {
    const b = S.writeBatch(db);
    rows.slice(i, i + 200).forEach(r => b.set(doc(db, 'standing', r.id), { [sec.id]: {
      course: sec.course, section: sec.name, total: r.total, limit: sec.limit, late: r.late, fromLate: r.fromLate, missed: r.missedLabs
    } }, { merge: true }));
    await b.commit();
  }
}
const clearStanding = (secId, ids) => Promise.all(ids.map(id => S.setDoc(doc(db, 'standing', id), { [secId]: null }, { merge: true })));
const refreshStanding = run(async sec => saveStanding(sec, (await tally(sec)).rows));

// Opens a ready message in Gmail. Nothing is sent until the instructor presses Send.
function warningLink(sec, r, email) {
  const left = r.level === 'near';
  const body = [`Dear ${firstName(r.name)},`,
    left ? `You have ${plural(r.total, 'absence')} in ${sec.course}, ${sec.name}. The limit is ${sec.limit}, so you have one absence left.`
      : `You have reached the absence limit in ${sec.course}, ${sec.name}. You have ${plural(r.total, 'absence')} and the limit is ${sec.limit}.`,
    [r.missedLabs.length ? `Missed labs: ${r.missedLabs.join(', ')}.` : '',
      r.fromLate ? `${plural(r.fromLate, 'absence')} from late arrivals: every ${LATES_PER_ABSENCE} lates count as one absence.` : ''].filter(Boolean).join('\n'),
    left ? 'If something here is wrong, or you had an excuse, please reply to this email.'
      : 'Please come and see me before the next lab. If something here is wrong, or you had an excuse, reply to this email.',
    'Your lab instructor'].join('\n\n');
  return 'https://mail.google.com/mail/?' + new URLSearchParams({ authuser: auth.currentUser.email, view: 'cm', fs: '1', to: email,
    su: `${left ? 'Attendance warning' : 'Absence limit reached'}: ${sec.course}`, body });
}

async function reportTab(sec) {
  const [data, linked] = await Promise.all([reportData(sec), all('students')]), { done, rows, anySheet } = data;
  if (!done.length) return $('body').innerHTML = '<div class="empty"><h2>Nothing to report yet</h2><p>The report starts after you close check-in for the first lab.</p></div>';
  const mail = Object.fromEntries(linked.map(s => [s.id, s.email]));
  saveStanding(sec, rows).catch(console.error);
  const over = rows.filter(r => r.level === 'over'), near = rows.filter(r => r.level === 'near');
  const names = l => `<ul>${l.map(r => `<li><bdi>${esc(r.name)}</bdi>${mail[r.id]
    ? `<a class="btn small" target="_blank" rel="noopener" href="${esc(warningLink(sec, r, mail[r.id]))}">Email warning</a>` : '<span class="fine">no email yet, has not signed in</span>'}</li>`).join('')}</ul>`;

  $('body').innerHTML = `${over.length || near.length ? `<div class="alerts">
      ${over.length ? `<div class="over"><b>At the absence limit</b>${names(over)}</div>` : ''}
      ${near.length ? `<div class="near"><b>One absence left</b>${names(near)}</div>` : ''}</div>` : ''}
    <div class="bar"><p class="key">${Object.entries(LETTER).map(([k, l]) => `<span><i class="c-${k}">${l}</i>${MEANING[k]}</span>`).join('')}
      <span>${LATES_PER_ABSENCE} lates count as 1 absence</span></p>
      <button id="xls" class="btn main">${icon('down')}Download Excel</button></div>
    <div class="scroll"><table class="grid"><thead><tr><th>Student</th>
      ${done.map(s => `<th class="c"><a href="#session/${s.id}" dir="auto">${esc(s.title)}</a><small>${shortDate(s)}</small></th>`).join('')}
      <th class="c">Lates</th>${anySheet ? '<th class="c">Lab sheets</th>' : ''}<th>Absences</th></tr></thead><tbody>
      ${rows.map(r => `<tr class="${r.level}"><td><b dir="auto">${esc(r.name)}</b><span class="num">${esc(r.id)}</span></td>
        ${r.cells.map(c => `<td class="c"><i class="c-${c}" title="${MEANING[c]}">${LETTER[c]}</i></td>`).join('')}
        <td class="c">${r.late}</td>${anySheet ? `<td class="c">${r.got}/${r.of}</td>` : ''}
        <td class="total"><b>${r.total}</b> of ${sec.limit}${r.fromLate ? `<span>${r.fromLate} from lates</span>` : ''}</td></tr>`).join('')}
    </tbody></table></div>`;
  $('xls').onclick = run(() => saveSection(data, excelDate, clock));
}
