import * as S from './sdk.js';
import { sheetPage, sheetMarks, deleteSheet } from './sheet.js';
import { TEACHER_EMAIL, QR_SECONDS, AUTO_CLOSE_MINUTES } from './config.js';

// بعد كم دقيقة من "ابدئي الحضور" ينحسب الطالب متأخر
const LATE_MINUTES = 10;
// كل كم تأخير ينحسبوا غياب واحد
const LATES_PER_ABSENCE = 3;

const { db, auth, doc, collection, getDocs, onSnapshot, esc } = S;

const app = document.getElementById('app');
const bar = document.getElementById('bar');
const $ = id => document.getElementById(id);
const all = async (...path) => (await getDocs(collection(db, ...path))).docs.map(d => ({ id: d.id, ...d.data() }));
const time = t => t?.toMillis ? t.toMillis() : Date.now();
const dateOf = s => new Date(time(s.createdAt)).toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit' });
const fullDate = s => {
  const d = new Date(time(s.createdAt));
  return `${d.toLocaleDateString('ar', { weekday: 'long' })} ${d.toLocaleDateString('en-GB')}`;
};
const clock = t => new Date(time(t)).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
// قرار الدكتورة أولاً، وإذا ما قررت نحسب من وقت المسح
const isLate = (m, s) => m?.status === 'present' && (m.late ?? !!(m.at && time(m.at) - time(s.createdAt) > LATE_MINUTES * 60000));
const byTime = (a, b) => time(a.createdAt) - time(b.createdAt);
const byName = (a, b) => a.name.localeCompare(b.name, 'ar');

let cleanup = [];                       // أشياء توقف عند ترك الصفحة
const leave = () => { cleanup.forEach(f => f()); cleanup = []; };

function toast(text) {
  $('toast').textContent = text;
  $('toast').classList.add('on');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => $('toast').classList.remove('on'), 3500);
}
// يشغل عملية ويظهر رسالة واضحة لو فشلت
const run = fn => async (...a) => {
  try { return await fn(...a); }
  catch (e) {
    console.error(e);
    toast(e.code === 'permission-denied'
      ? 'Firebase رفض العملية. تأكدي إن إيميلك نفسه في config.js وfirestore.rules.'
      : 'ما انحفظ. تأكدي من النت وجربي مرة ثانية.');
  }
};

// ---------- الدخول ----------
S.onAuthStateChanged(auth, user => {
  leave();
  if (user && (S.DEMO || user.email?.toLowerCase() === TEACHER_EMAIL.toLowerCase())) {
    bar.innerHTML = `<a href="#" class="brand">دفتر الحضور</a>
      ${S.DEMO ? '<span class="demo">وضع التجربة: بيانات وهمية</span>' : '<button id="out" class="quiet">خروج</button>'}`;
    if ($('out')) $('out').onclick = () => S.signOut(auth);
    return route();
  }
  bar.innerHTML = '';
  app.innerHTML = `<div class="login"><h1>دفتر الحضور</h1>
    ${user ? `<p class="error">${esc(user.email)} مش حساب الدكتورة.</p>` : ''}
    <button id="in" class="primary">الدخول بحساب Google</button></div>`;
  $('in').onclick = run(S.login);
});

// ---------- التنقل: #section/ID/tab أو #session/ID ----------
addEventListener('hashchange', () => auth.currentUser && route());
const route = run(async () => {
  leave();
  const [page, id, tab] = location.hash.slice(1).split('/');
  if (page === 'section') await sectionPage(id, tab || 'labs');
  else if (page === 'session') await sessionPage(id);
  else if (page === 'sheet') await sheetPage(id, { app, run, toast, cleanup, clock, byName, fullDate });
  else await homePage();
});

// ---------- السكاشن ----------
async function homePage() {
  const sections = (await all('sections')).sort(byTime);
  app.innerHTML = `<h1>السكاشن</h1>
    ${sections.length ? `<ul class="rows">${sections.map(s => `
      <li><a href="#section/${s.id}"><strong>${esc(s.course)}</strong><span>${esc(s.name)}</span></a></li>`).join('')}</ul>`
      : '<p class="muted">ما في سكاشن لسا. أضيفي أول سكشن، وبعدها أسماء طلابه.</p>'}
    <form id="add" class="inline"><h2>سكشن جديد</h2>
      <label>المادة<input name="course" required></label>
      <label>السكشن<input name="name" required placeholder="الأحد 8 الصبح"></label>
      <label>حد الغياب<input name="limit" type="number" min="1" value="3" required></label>
      <button class="primary">أضيفي السكشن</button></form>`;
  $('add').onsubmit = run(async e => {
    e.preventDefault();
    const f = new FormData(e.target), id = S.randomId(10);
    await S.setDoc(doc(db, 'sections', id), {
      course: f.get('course').trim(), name: f.get('name').trim(),
      limit: +f.get('limit'), createdAt: S.serverTimestamp()
    });
    location.hash = `section/${id}/students`;
  });
}

async function sectionPage(id, tab) {
  const snap = await S.getDoc(doc(db, 'sections', id));
  if (!snap.exists()) return location.hash = '';
  const sec = { id, ...snap.data() };
  const tabs = { labs: 'اللابات', students: 'الطلاب', report: 'التقرير' };
  app.innerHTML = `<h1>${esc(sec.course)} <small>${esc(sec.name)}</small></h1>
    <nav>${Object.entries(tabs).map(([k, v]) =>
      `<a href="#section/${id}/${k}" ${k === tab ? 'aria-current="page"' : ''}>${v}</a>`).join('')}</nav>
    <section id="body"><p class="muted">لحظة...</p></section>`;
  await ({ labs: labsTab, students: studentsTab, report: reportTab }[tab] || labsTab)(sec);
}

const sessionsOf = async id => (await all('sessions')).filter(s => s.sectionId === id).sort(byTime);

async function labsTab(sec) {
  const [sessions, roster] = await Promise.all([sessionsOf(sec.id), all('sections', sec.id, 'roster')]);
  if (!roster.length) {
    $('body').innerHTML = `<p>قبل أول لاب، أضيفي أسماء الطلاب.</p>
      <a class="button primary" href="#section/${sec.id}/students">أضيفي الطلاب</a>`;
    return;
  }
  $('body').innerHTML = `<form id="start" class="inline">
      <label>عنوان اللاب<input name="title" value="لاب ${sessions.length + 1}" required></label>
      <button class="primary">ابدئي الحضور</button></form>
    <ul class="rows">${[...sessions].reverse().map(s => `<li>
      <a href="#session/${s.id}"><strong>${esc(s.title)}</strong><span>${fullDate(s)}</span>
      ${s.status === 'open' ? '<span class="tag open">التسجيل مفتوح</span>' : ''}</a></li>`).join('')}</ul>`;
  $('start').onsubmit = run(async e => {
    e.preventDefault();
    const id = S.randomId(8);
    await S.setDoc(doc(db, 'sessions', id), {
      sectionId: sec.id, title: new FormData(e.target).get('title').trim(),
      status: 'open', createdAt: S.serverTimestamp()
    });
    location.hash = 'session/' + id;
  });
}

// ---------- الطلاب ----------
// كل سطر فيه رقم جامعي واسم، بأي ترتيب (نسخ مباشر من Excel)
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

// دليل الأسماء بيقدر يقرأه أي حدا بيعرف الرقم، فبنحط فيه الاسم الأول بس.
// "عبد الرحمن" و"أبو ..." بينحسبوا اسم واحد.
export const firstName = name => {
  const w = name.split(' ');
  return w.slice(0, /^(عبد|أبو|ابو|abd|abdul|abdel|abu)$/i.test(w[0]) ? 2 : 1).join(' ');
};

async function studentsTab(sec) {
  const [roster, linked] = await Promise.all([all('sections', sec.id, 'roster'), all('students')]);
  const link = Object.fromEntries(linked.map(s => [s.id, s]));
  roster.sort(byName);
  $('body').innerHTML = `
    ${roster.length ? `<table><thead><tr><th>الاسم</th><th>الرقم الجامعي</th><th>الحساب</th><th></th></tr></thead><tbody>
      ${roster.map(s => `<tr><td>${esc(s.name)}</td><td class="num">${esc(s.id)}</td>
        <td>${link[s.id] ? `<span class="ltr">${esc(link[s.id].email)}</span>` : '<span class="muted">لسا ما دخل</span>'}</td>
        <td class="acts">${link[s.id] ? `<button data-unlink="${esc(s.id)}">فك الحساب</button>` : ''}
        <button data-drop="${esc(s.id)}">شيل من السكشن</button></td></tr>`).join('')}</tbody></table>` : ''}
    <form id="import"><h2>إضافة طلاب</h2>
      <label>انسخي عمودين الرقم والاسم من Excel والصقيهم هون، كل طالب بسطر
      <textarea name="text" rows="7" required placeholder="22610001  ليان عودة"></textarea></label>
      <button class="primary">أضيفي الطلاب</button></form>`;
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
    await studentsTab(sec);
    toast(`انضاف ${good.length}.` + (bad.length ? ` ${bad.length} سطر ما فهمته: ${bad.slice(0, 2).join('، ')}` : ''));
  });
  $('body').onclick = run(async e => {
    const { unlink, drop } = e.target.dataset;
    if (unlink && confirm('الطالب بيقدر بعدها يربط رقمه بحساب جديد. أفك الحساب؟')) {
      const b = S.writeBatch(db);
      b.delete(doc(db, 'students', unlink));
      b.delete(doc(db, 'users', link[unlink].uid));
      await b.commit();
      return studentsTab(sec);
    }
    if (drop && confirm('بينشال من السكشن ومن التقرير. متأكدة؟')) {
      await S.deleteDoc(doc(db, 'sections', sec.id, 'roster', drop));
      return studentsTab(sec);
    }
  });
}

// ---------- لاب واحد: الكود والقائمة ----------
async function sessionPage(id) {
  const first = await S.getDoc(doc(db, 'sessions', id));
  if (!first.exists()) return location.hash = '';
  let session = { id, ...first.data() };
  const roster = (await all('sections', session.sectionId, 'roster')).sort(byName);
  let marks = {};
  const back = `#section/${session.sectionId}`;

  app.innerHTML = `<h1>${esc(session.title)} <small>${fullDate(session)}، بدأ ${clock(session.createdAt)}</small></h1>
    <div class="session">
      <aside id="screen"></aside>
      <section><p><a class="button primary" href="#sheet/${id}">اللاب شيت</a></p><h2 id="count"></h2><table class="live"><tbody id="list"></tbody></table>
      <p class="foot"><a href="${back}">رجوع للسكشن</a><button id="del" class="quiet">احذفي اللاب كله</button></p></section>
    </div>`;

  const setMark = run((sid, status, note = '') =>
    S.setDoc(doc(db, 'sessions', id, 'attendance', sid), { status, note }, { merge: true }));
  const setLate = run((sid, late) =>
    S.setDoc(doc(db, 'sessions', id, 'attendance', sid), { late }, { merge: true }));

  const label = { present: 'حاضر', excused: 'عذر', removed: 'غايب' };
  function drawList() {
    const st = s => marks[s.id]?.status;
    const present = roster.filter(s => st(s) === 'present').length;
    const late = roster.filter(s => isLate(marks[s.id], session)).length;
    $('count').innerHTML = `${present} حاضر <small>من ${roster.length}${late ? `، منهم ${late} متأخر` : ''}</small>`;
    if ($('big')) $('big').textContent = present;
    // آخر واحد سجل فوق، واللي ما سجلوا تحت
    const rows = [...roster].sort((a, b) => (st(b) === 'present') - (st(a) === 'present')
      || (st(a) === 'present' ? (marks[b.id].at ? time(marks[b.id].at) : 0) - (marks[a.id].at ? time(marks[a.id].at) : 0) : byName(a, b)));
    $('list').innerHTML = rows.map(s => {
      const v = st(s), late = isLate(marks[s.id], session);
      return `<tr class="${v || 'none'}"><td>${esc(s.name)}<span class="num">${esc(s.id)}</span></td>
        <td class="state">${late ? '<span class="late">متأخر</span>' : label[v] || (session.status === 'open' ? 'لسا ما سجل' : 'غايب')}
        ${v === 'present' && marks[s.id].at ? `<span class="num">${clock(marks[s.id].at)}</span>` : ''}
        ${v === 'excused' && marks[s.id].note ? `<span class="muted">${esc(marks[s.id].note)}</span>` : ''}</td>
        <td class="acts">${v === 'present'
          ? `<button data-late="${esc(s.id)}" data-v="${late ? '' : '1'}">${late ? 'مش متأخر' : 'متأخر'}</button>
             <button data-s="${esc(s.id)}" data-to="removed">مش موجود</button>`
          : `<button data-s="${esc(s.id)}" data-to="present">حاضر</button>
             ${v === 'excused' ? '' : `<button data-s="${esc(s.id)}" data-to="excused">عذر</button>`}`}</td></tr>`;
    }).join('');
  }
  $('list').onclick = e => {
    const { s, to, late, v } = e.target.dataset;
    if (late) return setLate(late, !!v);
    if (!s) return;
    if (to !== 'excused') return setMark(s, to);
    const note = prompt('شو العذر؟ (اختياري)', '');
    if (note !== null) setMark(s, 'excused', note.trim());
  };
  $('del').onclick = run(async () => {
    if (!confirm('بينحذف اللاب وكل حضوره، وما بيرجع. متأكدة؟')) return;
    leave();
    await deleteSheet(id);
    for (const sub of ['attendance', 'devices', 'tokens'])
      for (const d of await all('sessions', id, sub)) await S.deleteDoc(doc(db, 'sessions', id, sub, d.id));
    await S.deleteDoc(doc(db, 'sessions', id));
    location.hash = back;
  });

  // ---- الكود المتغير ----
  let timer = null, live = [];
  const setStatus = run(status => S.updateDoc(doc(db, 'sessions', id), { status }));
  const dropToken = t => S.deleteDoc(doc(db, 'sessions', id, 'tokens', t)).catch(() => {});
  let startedAt = 0;

  async function tick() {
    if (Date.now() - startedAt > AUTO_CLOSE_MINUTES * 60000) return setStatus('closed');
    const token = S.randomId(12);
    try {
      // نحفظ الكود بالسيرفر أول، وبعدها نعرضه
      await S.setDoc(doc(db, 'sessions', id, 'tokens', token), { createdAt: S.serverTimestamp() });
      if (!timer) return dropToken(token);
      const url = new URL('index.html', location.href);
      url.hash = ''; url.search = `?s=${id}&t=${token}`;
      const qr = qrcode(0, 'M');
      qr.addData(url.href); qr.make();
      $('qr').innerHTML = qr.createSvgTag({ scalable: true, margin: 2 });
      $('qr').dataset.url = url.href;
      $('beat').replaceWith($('beat').cloneNode());   // يعيد حركة الشريط من أولها
      if ($('try')) $('try').href = url.href;
      $('qrerr').textContent = '';
      live.push(token);
      while (live.length > (S.DEMO ? 30 : 5)) dropToken(live.shift());
    } catch (e) {
      console.error(e);
      $('qr').innerHTML = '';
      $('qrerr').textContent = 'الكود واقف: ما في اتصال بالسيرفر. بنحاول كمان مرة.';
    }
  }
  let gone = false;                     // صارت true لما نترك الصفحة
  const stopQR = () => { clearInterval(timer); timer = null; live.splice(0).forEach(dropToken); };

  function drawScreen() {
    if (gone) return;
    const open = session.status === 'open';
    if (!open) {
      stopQR();
      document.body.classList.remove('wide');
      $('screen').innerHTML = `<p>التسجيل مسكّر. بتقدري تعدلي القائمة بأي وقت.</p>
        <button id="open">افتحي التسجيل مرة ثانية</button>`;
      $('open').onclick = () => setStatus('open');
    } else if (!timer) {
      $('screen').innerHTML = `<div id="qr" role="img" aria-label="كود الحضور"></div>
        <div class="track" style="--s:${QR_SECONDS}s"><i id="beat"></i></div>
        <p id="qrerr" class="error"></p>
        <p class="sofar"><b id="big">0</b> سجلوا</p>
        <div class="acts"><button id="stop" class="primary">سكّري التسجيل</button>
        <button id="wide">كبّري / صغّري الكود</button></div>
        ${S.DEMO ? '<p><a id="try" target="_blank">جربي كطالب بتبويب جديد</a> برقم من 22610001 إلى 22610008</p>' : ''}`;
      $('stop').onclick = () => setStatus('closed');
      $('wide').onclick = () => document.body.classList.toggle('wide');
      startedAt = Date.now();
      timer = setInterval(tick, QR_SECONDS * 1000);
      tick();
    }
  }
  const lost = e => { console.error(e); toast('انقطع التحديث المباشر. حدّثي الصفحة.'); };
  cleanup.push(() => { gone = true; stopQR(); }, () => document.body.classList.remove('wide'),
    onSnapshot(doc(db, 'sessions', id), s => {
      if (!s.exists()) return;
      session = { id, ...s.data() }; drawScreen(); drawList();
    }, lost),
    onSnapshot(collection(db, 'sessions', id, 'attendance'), s => {
      marks = Object.fromEntries(s.docs.map(d => [d.id, d.data()])); drawList();
    }, lost));
}

// ---------- التقرير ----------
async function reportTab(sec) {
  const [sessions, roster] = await Promise.all([sessionsOf(sec.id), all('sections', sec.id, 'roster')]);
  roster.sort(byName);
  const done = sessions.filter(s => s.status === 'closed');
  const marks = await Promise.all(done.map(async s =>
    Object.fromEntries((await all('sessions', s.id, 'attendance')).map(a => [a.id, a]))));
  const sheets = await Promise.all(done.map(s => sheetMarks(s.id)));
  if (!done.length) return $('body').innerHTML = '<p class="muted">التقرير بيظهر بعد ما تسكّري أول لاب.</p>';

  const rows = roster.map(s => {
    const cells = marks.map((m, i) => isLate(m[s.id], done[i]) ? 'م'
      : { present: 'ح', excused: 'ع' }[m[s.id]?.status] || 'غ');
    const n = c => cells.filter(x => x === c).length;
    const fromLate = Math.floor(n('م') / LATES_PER_ABSENCE);
    // اللاب اللي عنده فيه عذر ما بينحسب عليه
    const counted = sheets.map((m, i) => m && cells[i] !== 'ع' ? m : null).filter(Boolean);
    const got = counted.reduce((a, m) => a + (m[s.id] ?? 0), 0);
    return { ...s, cells, got, of: counted.length * 2, fromLate, total: n('غ') + fromLate, present: n('ح') + n('م'), late: n('م'), absent: n('غ'), excused: n('ع') };
  });
  const level = r => r.total >= sec.limit ? 'over' : r.total === sec.limit - 1 && r.total ? 'near' : '';
  $('body').innerHTML = `<p class="key"><b class="c-ح">ح</b> حاضر <b class="c-م">م</b> متأخر، كل ${LATES_PER_ABSENCE} بغياب <b class="c-غ">غ</b> غايب <b class="c-ع">ع</b> عذر، ما بينحسب غياب
      <button id="xls" class="primary">نزّلي Excel</button></p>
    <div class="scroll"><table class="grid"><thead><tr><th>الطالب</th>
      ${done.map(s => `<th><a href="#session/${s.id}">${esc(s.title)}</a><small>${dateOf(s)}</small></th>`).join('')}
      <th>التأخير</th>${sheets.some(Boolean) ? '<th>المشاركة</th>' : ''}<th>الغياب</th></tr></thead><tbody>
      ${rows.map(r => `<tr class="${level(r)}"><td>${esc(r.name)}<span class="num">${esc(r.id)}</span></td>
        ${r.cells.map(c => `<td class="c c-${c}">${c}</td>`).join('')}
        <td class="c">${r.late}</td>${sheets.some(Boolean) ? `<td class="c">${r.got} من ${r.of}</td>` : ''}<td class="total">${r.total} من ${sec.limit}
        ${r.fromLate ? `<span>منها ${r.fromLate} من التأخير</span>` : ''}
        ${level(r) === 'over' ? '<span>وصل الحد</span>' : level(r) === 'near' ? '<span>باقي غياب واحد</span>' : ''}</td></tr>`).join('')}
    </tbody></table></div>`;
  $('xls').onclick = run(async () => {
    if (!window.XLSX) await new Promise((ok, no) => {
      const s = document.createElement('script');
      s.src = 'vendor/xlsx.full.min.js'; s.onload = ok; s.onerror = no; document.head.append(s);
    });
    const ws = XLSX.utils.aoa_to_sheet([
      ['الرقم الجامعي', 'الاسم', ...done.map(s => `${s.title} (${fullDate(s)})`), 'حضور', 'منها تأخير', 'غياب', 'غياب من التأخير', 'مجموع الغياب', 'عذر', 'المشاركة', 'المشاركة من'],
      ...rows.map(r => [r.id, r.name, ...r.cells, r.present, r.late, r.absent, r.fromLate, r.total, r.excused, r.got, r.of])]);
    ws['!cols'] = [{ wch: 15 }, { wch: 26 }, ...done.map(() => ({ wch: 26 })), { wch: 8 }, { wch: 10 }, { wch: 8 }, { wch: 16 }, { wch: 14 }, { wch: 8 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'الحضور');
    wb.Workbook = { Views: [{ RTL: true }] };
    XLSX.writeFile(wb, `حضور ${sec.course} ${sec.name}.xlsx`.replace(/[\\/:*?"<>|]/g, '-'));
  });
}
