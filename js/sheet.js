// Lab sheets, instructor side: write the questions, open them, follow submissions
import * as S from './sdk.js';
import { icon, clock, toast, ask } from './ui.js';
const { db, doc, collection, getDoc, getDocs, esc } = S;

const $ = id => document.getElementById(id);
const rows = async (...p) => (await getDocs(collection(db, ...p))).docs.map(d => ({ id: d.id, ...d.data() }));
const ref = (sid, ...p) => doc(db, 'sessions', sid, ...p);

// ---------- Mark out of 2: one for submitting, one for the check question ----------
export function scoreOf(work, check, key) {
  if (!work) return 0;
  if (work.score != null) return work.score;          // set by the instructor
  return 1 + (check && check.choice === key?.answer ? 1 : 0);
}

// Marks for one lab, used by the report. null means the lab has no sheet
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

// ---------- Similar answers ----------
// Strips spaces and comments, then compares 4-character pieces. A hint, not proof.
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

// ---------- Page ----------
export async function sheetPage(sid, { app, run, cleanup, byName, fullDate, statusOf, crumbs, drawSide, guestInfo }) {
  const snap = await getDoc(doc(db, 'sessions', sid));
  if (!snap.exists()) return location.hash = '';
  const session = { id: sid, ...snap.data() };
  const [secSnap, students, m, c, k] = await Promise.all([getDoc(doc(db, 'sections', session.sectionId)), rows('sections', session.sectionId, 'roster'),
    ...['main', 'check', 'key'].map(x => getDoc(ref(sid, 'sheet', x)))]);
  const roster = students.sort(byName), nameOf = Object.fromEntries(roster.map(s => [s.id, s.name]));
  const listed = new Set(roster.map(s => s.id));
  let main = m.data() || { status: 'draft', minutes: 90, questions: [{ id: 'q1', type: 'text', text: '' }] };
  let check = c.data() || { text: '', options: ['', '', '', ''] };
  let key = k.data() || { answer: 0 };

  drawSide(session.sectionId);
  app.innerHTML = `<header class="head"><div>${crumbs({ id: session.sectionId, ...secSnap.data() }, `<a href="#session/${sid}" dir="auto">${esc(session.title)}</a>`)}
    <h1>Lab sheet</h1><p class="sub">${fullDate(session)}</p></div><a class="btn" href="#session/${sid}">Attendance</a></header><div id="sheet"></div>`;
  main.status === 'draft' ? editor() : live();

  // ---- Writing ----
  function editor() {
    $('sheet').innerHTML = `<div id="copybox"></div><form id="ed">
      <section class="panel"><h2>Questions</h2><div id="qs"></div>
        <button type="button" id="addq" class="btn">${icon('plus')}Add question</button></section>
      <section class="panel"><h2>Check question</h2>
        <p>Students see this after they submit, and it is marked for you. Ask about an idea from the lab they just solved.</p>
        <label>Question<textarea name="ct" rows="2" dir="auto" required>${esc(check.text)}</textarea></label>
        <fieldset><legend>Choices. Select the correct one.</legend>${[0, 1, 2, 3].map(i => `
          <div class="opt"><input type="radio" name="ans" value="${i}" ${key.answer === i ? 'checked' : ''} aria-label="Choice ${i + 1} is correct">
          <input name="o${i}" dir="auto" value="${esc(check.options[i] ?? '')}" ${i < 2 ? 'required' : ''} aria-label="Choice ${i + 1}" placeholder="${i < 2 ? '' : 'Optional'}"></div>`).join('')}</fieldset></section>
      <section class="panel foot"><label class="tiny">Open for (minutes)<input name="min" type="number" min="5" max="600" value="${main.minutes}" required></label>
        <div class="row"><button class="btn" value="save">Save draft</button><button class="btn main" value="open">Open to students</button></div></section></form>`;
    drawQs();
    copyList();
    $('addq').onclick = () => {
      readQs();
      main.questions.push({ id: 'q' + (1 + Math.max(0, ...main.questions.map(q => +q.id.slice(1)))), type: 'text', text: '' });
      drawQs();
      $('qs').lastElementChild.querySelector('textarea').focus();
    };
    $('ed').onsubmit = run(async e => {
      e.preventDefault();
      const f = new FormData(e.target), open = e.submitter?.value === 'open';
      readQs();
      const options = [0, 1, 2, 3].map(i => f.get('o' + i).trim()), answer = +f.get('ans');
      if (!options[answer]) return toast('The correct choice is empty. Fill it in or select another one.');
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
      if (!open) return toast('Draft saved. Students cannot see it yet.');
      main = (await getDoc(ref(sid, 'sheet', 'main'))).data();
      live();
      scrollTo(0, 0);
    });
  }
  function drawQs() {
    $('qs').innerHTML = main.questions.map((q, i) => `<div class="q" data-q="${q.id}"><b class="n">${i + 1}</b><div>
      <textarea rows="3" dir="auto" required aria-label="Question ${i + 1}">${esc(q.text)}</textarea>
      <div class="row between"><label class="inline">Answer type<select><option value="text">Code or text</option>
        <option value="image" ${q.type === 'image' ? 'selected' : ''}>Picture</option></select></label>
      ${main.questions.length > 1 ? `<button type="button" data-rm="${q.id}" class="btn ghost red">Remove</button>` : ''}</div></div></div>`).join('');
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
  // Same sheet for another section: copy it instead of writing it again
  async function copyList() {
    const [sessions, sections] = await Promise.all([rows('sessions'), rows('sections')]);
    const sec = Object.fromEntries(sections.map(s => [s.id, s]));
    const others = sessions.filter(s => s.hasSheet && s.id !== sid).sort((a, b) => b.createdAt.toMillis() - a.createdAt.toMillis());
    if (!others.length || !$('copybox')) return;
    $('copybox').innerHTML = `<label class="inline copy">Start from an earlier sheet<select id="copy"><option value="">Choose a lab</option>
      ${others.map(s => `<option value="${s.id}">${esc(`${sec[s.sectionId]?.course || ''} ${sec[s.sectionId]?.name || ''}, ${s.title}`)}</option>`).join('')}</select></label>`;
    $('copy').onchange = run(async e => {
      if (!e.target.value) return;
      const [m2, c2, k2] = await Promise.all(['main', 'check', 'key'].map(x => getDoc(ref(e.target.value, 'sheet', x))));
      main = { status: 'draft', minutes: m2.data().minutes, questions: m2.data().questions };
      check = c2.data(); key = k2.data();
      editor();
      toast('Copied. Review it before you open it.');
    });
  }

  // ---- During the lab ----
  function live() {
    let works = [], checks = {}, present = {}, guests = [], openRow = null;
    const images = {};
    $('sheet').innerHTML = '<div id="top"></div><div id="sum" class="sum"></div><ul id="subs" class="roll subs"></ul>';
    const ends = () => main.openedAt.toMillis() + main.minutes * 60000;
    const isOpen = () => main.status === 'open' && Date.now() < ends();

    function top() {
      $('top').innerHTML = isOpen() ? `<div class="codebox"><b class="pin">${main.code}</b><div class="grow">
            <p>Students who are checked in open <b>${esc(new URL('.', location.href).href.replace(/^https?:\/\/|\/$/g, ''))}</b> on any device and enter this code.</p>
            <p>Closes at ${clock(ends())}</p></div>
            <div class="row"><button id="more" class="btn">Add 10 minutes</button><button id="shut" class="btn gold">Close sheet</button></div></div>`
        : `<div class="codebox shut"><div class="grow"><p><b>The sheet is closed.</b> No one can submit.</p></div><button id="again" class="btn">Reopen for 10 minutes</button></div>`;
      const set = v => run(async () => { await S.updateDoc(ref(sid, 'sheet', 'main'), v); })();
      if ($('more')) $('more').onclick = () => set({ minutes: main.minutes + 10 });
      if ($('shut')) $('shut').onclick = async () => await ask({ title: 'Close the sheet?', body: 'Anyone who has not submitted will be locked out.', yes: 'Close sheet' }) && set({ status: 'closed' });
      if ($('again')) $('again').onclick = () => set({
        status: 'open', minutes: Math.max(main.minutes, Math.ceil((Date.now() - main.openedAt.toMillis()) / 60000)) + 10
      });
    }
    function table() {
      const by = Object.fromEntries(works.map(w => [w.id, w])), alike = lookalikes(works, main.questions);
      const here = [...roster, ...guests].filter(s => ['present', 'late'].includes(statusOf(present[s.id], session)) || by[s.id]);
      $('sum').innerHTML = `<h2>${works.length} of ${here.length} submitted</h2>`;
      $('subs').innerHTML = here.length ? here.map(s => {
        const w = by[s.id], ch = checks[s.id];
        if (!w) return `<li class="s-none"><div><b dir="auto">${esc(s.name)}</b><span class="num">${esc(s.id)}</span>${s.from ? `<span class="tagfrom">guest from <bdi>${esc(s.from)}</bdi></span>` : ''}</div><span class="soft">Working</span></li>`;
        const sc = scoreOf(w, ch, key), shown = openRow === s.id;
        return `<li class="s-${sc ? 'present' : 'absent'}"><div><b dir="auto">${esc(s.name)}</b><span class="num">${esc(s.id)}</span>${s.from ? `<span class="tagfrom">guest from <bdi>${esc(s.from)}</bdi></span>` : ''}
            <span>submitted ${clock(w.at)}</span><span>${ch ? (ch.choice === key.answer ? 'check answer correct' : 'check answer wrong') : 'check not answered'}</span>
            ${alike[s.id] ? `<span class="warn">Similar to ${[...alike[s.id]].map(x => `<bdi>${esc(nameOf[x] || x)}</bdi>`).join(', ')}</span>` : ''}</div>
          <div class="row"><div class="seg" role="group" aria-label="Mark for ${esc(s.name)}">${[0, 1, 2].map(n => `<button data-score="${n}" data-s="${esc(s.id)}" aria-pressed="${n === sc}">${n}</button>`).join('')}</div>
          <button class="btn small" data-show="${esc(s.id)}" aria-expanded="${shown}">${shown ? 'Hide answers' : 'View answers'}</button></div>
          ${shown ? `<div class="answers">${main.questions.map((q, i) => `<div class="q"><b class="n">${i + 1}</b><div><p dir="auto">${esc(q.text)}</p>${q.type === 'image'
              ? (images[s.id]?.[q.id] ? `<img src="${esc(images[s.id][q.id])}" alt="Answer to question ${i + 1}">` : '<p class="soft">No picture</p>')
              : `<pre dir="auto">${esc(w.answers[q.id] || 'Empty')}</pre>`}</div></div>`).join('')}</div>` : ''}</li>`;
      }).join('') : '<li class="soft">No one has checked in yet.</li>';
    }
    $('subs').onclick = run(async e => {
      const { show: id, score, s } = e.target.dataset;
      if (score) return S.setDoc(ref(sid, 'work', s), { score: +score }, { merge: true });
      if (!id) return;
      openRow = openRow === id ? null : id;
      if (openRow && !images[id] && main.questions.some(q => q.type === 'image'))
        images[id] = Object.fromEntries((await rows('sessions', sid, 'work', id, 'images')).map(i => [i.id, /^data:image\/jpeg;base64,/.test(i.data) ? i.data : '']));
      table();
    });
    const lost = e => { console.error(e); toast('Live updates stopped. Reload the page.'); };
    const on = (r, f) => cleanup.push(S.onSnapshot(r, f, lost));
    on(ref(sid, 'sheet', 'main'), s => { if (s.data()?.openedAt && $('top')) { main = s.data(); top(); } });
    on(collection(db, 'sessions', sid, 'work'), s => { works = s.docs.map(d => ({ id: d.id, ...d.data() })); $('subs') && table(); });
    on(collection(db, 'sessions', sid, 'checks'), s => { checks = Object.fromEntries(s.docs.map(d => [d.id, d.data()])); $('subs') && table(); });
    on(collection(db, 'sessions', sid, 'attendance'), async s => {
      present = Object.fromEntries(s.docs.map(d => [d.id, d.data()])); $('subs') && table();
      const ids = Object.keys(present).filter(x => !listed.has(x));
      if (ids.length === guests.length) return;
      guests = (await Promise.all(ids.map(x => guestInfo(session.ckey, x)))).sort(byName);
      guests.forEach(g => nameOf[g.id] = g.name);
      $('subs') && table();
    });
    const t = setInterval(() => { if (!!$('shut') !== isOpen()) top(); }, 5000);
    cleanup.push(() => clearInterval(t));
  }
}
