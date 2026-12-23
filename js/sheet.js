// اللاب شيت من جهة الدكتورة: كتابة الأسئلة، فتحها، ومتابعة التسليمات
import * as S from './sdk.js';
const { db, doc, collection, getDoc, getDocs, esc } = S;

const $ = id => document.getElementById(id);
const rows = async (...p) => (await getDocs(collection(db, ...p))).docs.map(d => ({ id: d.id, ...d.data() }));
const ref = (sid, ...p) => doc(db, 'sessions', sid, ...p);

// ---------- العلامة من 2: تسليم + سؤال فحص ----------
export function scoreOf(work, check, key) {
  if (!work) return 0;
  if (work.score != null) return work.score;          // الدكتورة غيرتها بإيدها
  return 1 + (check && check.choice === key?.answer ? 1 : 0);
}

// كل اللازم لحساب مشاركة لاب واحد (للتقرير). null يعني اللاب ما إله شيت
export async function sheetMarks(sid) {
  const main = await getDoc(ref(sid, 'sheet', 'main'));
  if (!main.exists() || main.data().status === 'draft') return null;
  const [works, checks, key] = await Promise.all([rows('sessions', sid, 'work'), rows('sessions', sid, 'checks'), getDoc(ref(sid, 'sheet', 'key'))]);
  const c = Object.fromEntries(checks.map(x => [x.id, x]));
  return Object.fromEntries(works.map(w => [w.id, scoreOf(w, c[w.id], key.data())]));
}

export async function deleteSheet(sid) {
  const main = await getDoc(ref(sid, 'sheet', 'main'));
  if (main.data()?.code) await S.deleteDoc(doc(db, 'codes', main.data().code));
  for (const w of await rows('sessions', sid, 'work')) {
    for (const i of await rows('sessions', sid, 'work', w.id, 'images')) await S.deleteDoc(ref(sid, 'work', w.id, 'images', i.id));
    await S.deleteDoc(ref(sid, 'work', w.id));
  }
  for (const sub of ['checks', 'sheet'])
    for (const d of await rows('sessions', sid, sub)) await S.deleteDoc(ref(sid, sub, d.id));
}

// ---------- الحلول المتشابهة ----------
// بنشيل الفراغات والتعليقات، ونقارن مقاطع من 4 أحرف. للتنبيه فقط.
const clean = t => t.replace(/#.*|\/\/.*|\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, '').toLowerCase();
const grams = t => { const s = new Set(); for (let i = 0; i + 4 <= t.length; i++) s.add(t.slice(i, i + 4)); return s; };
export function lookalikes(works, questions) {
  const out = {};
  for (const q of questions.filter(q => q.type === 'text')) {
    const list = works.map(w => ({ id: w.id, t: clean(w.answers[q.id] || '') }))
      .filter(x => x.t.length >= 80).map(x => ({ ...x, g: grams(x.t) }));
    list.forEach((a, i) => list.slice(i + 1).forEach(b => {
      let same = 0;
      a.g.forEach(x => b.g.has(x) && same++);
      if (2 * same / (a.g.size + b.g.size) >= 0.9) {
        (out[a.id] ??= new Set()).add(b.id);
        (out[b.id] ??= new Set()).add(a.id);
      }
    }));
  }
  return out;
}

// ---------- الصفحة ----------
export async function sheetPage(sid, { app, run, toast, cleanup, clock, byName, fullDate }) {
  const snap = await getDoc(doc(db, 'sessions', sid));
  if (!snap.exists()) return location.hash = '';
  const session = { id: sid, ...snap.data() };
  const roster = (await rows('sections', session.sectionId, 'roster')).sort(byName);
  const nameOf = Object.fromEntries(roster.map(s => [s.id, s.name]));
  const [m, c, k] = await Promise.all(['main', 'check', 'key'].map(x => getDoc(ref(sid, 'sheet', x))));
  let main = m.data() || { status: 'draft', minutes: 90, questions: [{ id: 'q1', type: 'text', text: '' }] };
  let check = c.data() || { text: '', options: ['', '', '', ''] };
  let key = k.data() || { answer: 0 };

  app.innerHTML = `<h1>اللاب شيت <small>${esc(session.title)}، ${fullDate(session)}</small></h1>
    <p><a href="#session/${sid}">رجوع للحضور</a></p><div id="sheet"></div>`;
  main.status === 'draft' ? editor() : live();

  // ---- كتابة الشيت ----
  function editor() {
    $('sheet').innerHTML = `
      <p id="copybox"></p>
      <form id="ed"><h2>الأسئلة</h2><div id="qs"></div>
        <button type="button" id="addq">أضيفي سؤال</button>
        <h2 class="gap">سؤال الفحص</h2>
        <p class="muted">بيظهر للطالب بعد ما يسلّم، والتطبيق بيصححه. اسألي عن فكرة من حل اللاب.</p>
        <label>السؤال<textarea name="ct" rows="3" required>${esc(check.text)}</textarea></label>
        <fieldset><legend>الخيارات. علّمي على الجواب الصح</legend>${[0, 1, 2, 3].map(i => `
          <div class="opt"><input type="radio" name="ans" value="${i}" ${key.answer === i ? 'checked' : ''} aria-label="الخيار ${i + 1} هو الصح">
          <input name="o${i}" value="${esc(check.options[i] ?? '')}" ${i < 2 ? 'required' : ''} aria-label="الخيار ${i + 1}"></div>`).join('')}</fieldset>
        <label class="short">مدة الشيت بالدقايق<input name="min" type="number" min="5" max="600" value="${main.minutes}" required></label>
        <div class="acts start"><button class="primary" value="open">افتحي الشيت للطلاب</button>
        <button value="save">احفظي بدون ما تفتحيه</button></div></form>`;
    drawQs();
    copyList();
    $('addq').onclick = () => {
      readQs();
      main.questions.push({ id: 'q' + (1 + Math.max(0, ...main.questions.map(q => +q.id.slice(1)))), type: 'text', text: '' });
      drawQs();
    };
    $('ed').onsubmit = run(async e => {
      e.preventDefault();
      const f = new FormData(e.target), open = e.submitter?.value === 'open';
      readQs();
      const options = [0, 1, 2, 3].map(i => f.get('o' + i).trim());
      const answer = +f.get('ans');
      if (!options[answer]) return toast('الجواب الصح فاضي. اكتبيه أو علّمي على خيار ثاني.');
      const used = options.map((t, i) => ({ t, i })).filter(o => o.t);
      check = { text: f.get('ct').trim(), options: used.map(o => o.t) };
      key = { answer: used.findIndex(o => o.i === answer) };
      main = { ...main, minutes: +f.get('min'), status: open ? 'open' : 'draft' };
      if (open) { main.openedAt = S.serverTimestamp(); main.code ??= await freeCode(); }
      const b = S.writeBatch(db);
      b.set(ref(sid, 'sheet', 'main'), main);
      b.set(ref(sid, 'sheet', 'check'), check);
      b.set(ref(sid, 'sheet', 'key'), key);
      b.set(doc(db, 'sessions', sid), { hasSheet: true }, { merge: true });
      if (open) b.set(doc(db, 'codes', main.code), { session: sid });
      await b.commit();
      if (!open) return toast('انحفظ. الطلاب ما بيشوفوه لحد ما تفتحيه.');
      main = (await getDoc(ref(sid, 'sheet', 'main'))).data();
      live();
    });
  }
  function drawQs() {
    $('qs').innerHTML = main.questions.map((q, i) => `<div class="q" data-q="${q.id}">
      <label>سؤال ${i + 1}<textarea rows="4" required>${esc(q.text)}</textarea></label>
      <label class="short">نوع الجواب<select><option value="text">كود أو نص</option>
        <option value="image" ${q.type === 'image' ? 'selected' : ''}>صورة أو رسمة</option></select></label>
      ${main.questions.length > 1 ? `<button type="button" data-rm="${q.id}" class="quiet">احذفي السؤال</button>` : ''}</div>`).join('');
    $('qs').onclick = e => {
      if (!e.target.dataset.rm) return;
      readQs();
      main.questions = main.questions.filter(q => q.id !== e.target.dataset.rm);
      drawQs();
    };
  }
  const readQs = () => main.questions = [...$('qs').children].map(d => ({
    id: d.dataset.q, type: d.querySelector('select').value, text: d.querySelector('textarea').value.trim()
  }));
  async function freeCode() {
    for (;;) {
      const code = String(1000 + crypto.getRandomValues(new Uint32Array(1))[0] % 9000);
      if (!(await getDoc(doc(db, 'codes', code))).exists()) return code;
    }
  }
  // نفس الشيت لأكثر من سكشن: ننسخه بدل ما ينكتب من جديد
  async function copyList() {
    const [sessions, sections] = await Promise.all([rows('sessions'), rows('sections')]);
    const sec = Object.fromEntries(sections.map(s => [s.id, s]));
    const others = sessions.filter(s => s.hasSheet && s.id !== sid).sort((a, b) => b.createdAt.toMillis() - a.createdAt.toMillis());
    if (!others.length || !$('copybox')) return;
    $('copybox').innerHTML = `<label class="short">انسخي شيت من لاب سابق<select id="copy"><option value="">اختاري</option>
      ${others.map(s => `<option value="${s.id}">${esc(`${sec[s.sectionId]?.course || ''} ${sec[s.sectionId]?.name || ''}، ${s.title}`)}</option>`).join('')}</select></label>`;
    $('copy').onchange = run(async e => {
      if (!e.target.value) return;
      const [m2, c2, k2] = await Promise.all(['main', 'check', 'key'].map(x => getDoc(ref(e.target.value, 'sheet', x))));
      main = { status: 'draft', minutes: m2.data().minutes, questions: m2.data().questions };
      check = c2.data(); key = k2.data();
      editor();
      toast('انتسخ. راجعيه قبل ما تفتحيه.');
    });
  }

  // ---- المتابعة وقت اللاب ----
  function live() {
    let works = [], checks = {}, present = {}, openRow = null;
    const images = {};
    $('sheet').innerHTML = `<div id="top"></div><h2 id="sum"></h2>
      <table class="live"><tbody id="subs"></tbody></table>`;
    const ends = () => main.openedAt.toMillis() + main.minutes * 60000;
    const isOpen = () => main.status === 'open' && Date.now() < ends();

    function top() {
      $('top').innerHTML = isOpen()
        ? `<div class="codebox"><div><b class="code">${main.code}</b><p>كود اللاب. الطالب الحاضر بيفتح
            <span class="ltr">${esc(new URL('.', location.href).href.replace(/^https?:\/\/|\/$/g, ''))}</span> وبيكتبه.</p></div>
            <p>بيسكّر الساعة ${clock({ toMillis: ends })}</p>
            <div class="acts start"><button id="more">زيدي 10 دقايق</button><button id="shut" class="primary">سكّري الشيت</button></div></div>`
        : `<div class="codebox"><p>الشيت مسكّر، وما حدا بيقدر يسلّم.</p>
            <div class="acts start"><button id="again">افتحيه 10 دقايق كمان</button></div></div>`;
      const set = v => run(async () => { await S.updateDoc(ref(sid, 'sheet', 'main'), v); })();
      if ($('more')) $('more').onclick = () => set({ minutes: main.minutes + 10 });
      if ($('shut')) $('shut').onclick = () => confirm('اللي لسا ما سلّم ما بيقدر يسلّم بعدها. أسكّره؟') && set({ status: 'closed' });
      if ($('again')) $('again').onclick = () => set({
        status: 'open', minutes: Math.max(main.minutes, Math.ceil((Date.now() - main.openedAt.toMillis()) / 60000)) + 10
      });
    }
    function table() {
      const by = Object.fromEntries(works.map(w => [w.id, w])), alike = lookalikes(works, main.questions);
      const here = roster.filter(s => present[s.id]?.status === 'present' || by[s.id]);
      $('sum').innerHTML = `${works.length} سلّموا <small>من ${here.length} حاضر</small>`;
      $('subs').innerHTML = here.length ? here.map(s => {
        const w = by[s.id], ch = checks[s.id];
        if (!w) return `<tr class="none"><td>${esc(s.name)}<span class="num">${esc(s.id)}</span></td><td class="state" colspan="3">لسا ما سلّم</td></tr>`;
        const sc = scoreOf(w, ch, key);
        return `<tr class="${sc ? 'present' : 'removed'}"><td>${esc(s.name)}<span class="num">${esc(s.id)}</span></td>
          <td class="state">سلّم<span class="num">${clock(w.at)}</span>
            <span class="muted">${ch ? (ch.choice === key.answer ? 'الفحص صح' : 'الفحص غلط') : 'ما جاوب الفحص'}</span>
            ${alike[s.id] ? `<span class="late">حله شبه ${[...alike[s.id]].map(x => esc(nameOf[x] || x)).join('، ')}</span>` : ''}</td>
          <td><label class="mark">العلامة<select data-score="${esc(s.id)}">${[0, 1, 2].map(n => `<option ${n === sc ? 'selected' : ''}>${n}</option>`).join('')}</select></label></td>
          <td class="acts"><button data-show="${esc(s.id)}" aria-expanded="${openRow === s.id}">${openRow === s.id ? 'سكّري الحل' : 'شوفي الحل'}</button></td></tr>
          ${openRow === s.id ? `<tr><td colspan="4" class="answers">${main.questions.map((q, i) => `
            <p><b>سؤال ${i + 1}</b> ${esc(q.text)}</p>${q.type === 'image'
              ? (images[s.id]?.[q.id] ? `<img src="${esc(images[s.id][q.id])}" alt="حل سؤال ${i + 1}">` : '<p class="muted">ما في صورة</p>')
              : `<pre dir="auto">${esc(w.answers[q.id] || 'فاضي')}</pre>`}`).join('')}</td></tr>` : ''}`;
      }).join('') : '<tr><td class="muted">لسا ما في طلاب حاضرين.</td></tr>';
    }
    $('subs').onclick = run(async e => {
      const id = e.target.dataset.show;
      if (!id) return;
      openRow = openRow === id ? null : id;
      if (openRow && !images[id] && main.questions.some(q => q.type === 'image'))
        images[id] = Object.fromEntries((await rows('sessions', sid, 'work', id, 'images')).map(i => [i.id, /^data:image\/jpeg;base64,/.test(i.data) ? i.data : '']));
      table();
    });
    $('subs').onchange = run(async e => {
      const id = e.target.dataset.score;
      if (id) await S.setDoc(ref(sid, 'work', id), { score: +e.target.value }, { merge: true });
    });
    const lost = e => { console.error(e); toast('انقطع التحديث المباشر. حدّثي الصفحة.'); };
    const on = (r, f) => cleanup.push(S.onSnapshot(r, f, lost));
    on(ref(sid, 'sheet', 'main'), s => { if (s.data()?.openedAt) { main = s.data(); top(); } });
    on(collection(db, 'sessions', sid, 'work'), s => { works = s.docs.map(d => ({ id: d.id, ...d.data() })); table(); });
    on(collection(db, 'sessions', sid, 'checks'), s => { checks = Object.fromEntries(s.docs.map(d => [d.id, d.data()])); table(); });
    on(collection(db, 'sessions', sid, 'attendance'), s => { present = Object.fromEntries(s.docs.map(d => [d.id, d.data()])); table(); });
    const t = setInterval(() => { if (!!$('shut') !== isOpen()) top(); }, 5000);
    cleanup.push(() => clearInterval(t));
  }
}
