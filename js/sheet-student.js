// Lab sheets, student side: solve, submit once, then answer the check question
import * as S from './sdk.js';
import { ask, clock, icon } from './ui.js';
const { db, doc, getDoc, esc } = S;
const $ = id => document.getElementById(id);
const ref = (sid, ...p) => doc(db, 'sessions', sid, ...p);
const denied = e => e.code === 'permission-denied';
const tryGet = r => getDoc(r).catch(e => { if (denied(e)) return null; throw e; });

// 4-digit lab code to session
export async function sessionFromCode(code) {
  const d = await getDoc(doc(db, 'codes', code));
  return d.exists() ? d.data().session : null;
}

// true when this student has an open sheet
export async function sheetReady(sid) {
  const m = await tryGet(ref(sid, 'sheet', 'main'));
  return !!m?.exists() && m.data().status === 'open';
}

export async function openSheet(sid, id, { show, offline }) {
  try {
    const mine = await tryGet(ref(sid, 'attendance', id));
    if (mine?.data()?.status !== 'present')
      return show('bad', 'Check in first', 'This sheet only opens for students who checked in to this lab.');
    const [m, w] = await Promise.all([tryGet(ref(sid, 'sheet', 'main')), getDoc(ref(sid, 'work', id))]);
    if (w.exists()) return check(sid, id, w.data(), show, offline);
    if (!m?.exists() || m.data().status === 'draft') return show('idle', 'Not open yet', 'Wait for your instructor to open the sheet, then try again.');
    const sheet = m.data(), ends = sheet.openedAt.toMillis() + sheet.minutes * 60000;
    if (sheet.status !== 'open') return show('bad', 'The sheet is closed', 'Submission time is over.');
    form(sid, id, sheet, ends, show, offline);
  } catch (e) { offline(e); }
}

function form(sid, id, sheet, ends, show, offline) {
  const key = `sheet-${sid}-${id}`, photos = {};
  let draft = {};
  try { draft = JSON.parse(sessionStorage[key] || '{}'); } catch {}
  show('sheet', 'Lab sheet', `Closes at ${clock(ends)}. You can submit once.`, `
    <form id="work">${sheet.questions.map((q, i) => `<section class="q"><b class="n">${i + 1}</b><div><p class="ask" dir="auto">${esc(q.text)}</p>
      ${q.type === 'image'
        ? `<label class="file">${icon('image')}<span>Choose a picture or take a photo</span><input type="file" accept="image/*" data-img="${esc(q.id)}"></label><div id="p-${esc(q.id)}"></div>`
        : `<textarea data-a="${esc(q.id)}" dir="ltr" rows="9" spellcheck="false" autocapitalize="off" autocomplete="off" aria-label="Answer to question ${i + 1}">${esc(draft[q.id] || '')}</textarea>`}
      </div></section>`).join('')}
    <p id="err" class="error" role="alert"></p><button class="btn main big">Submit sheet</button></form>`);

  $('work').oninput = e => {
    if (!e.target.dataset.a) return;
    draft[e.target.dataset.a] = e.target.value;
    try { sessionStorage[key] = JSON.stringify(draft); } catch {}
  };
  $('work').onkeydown = e => {                         // Tab indents inside the code box
    if (e.key !== 'Tab' || e.shiftKey || !e.target.dataset.a) return;
    e.preventDefault();
    e.target.setRangeText('    ', e.target.selectionStart, e.target.selectionEnd, 'end');
    e.target.dispatchEvent(new Event('input', { bubbles: true }));
  };
  $('work').onchange = async e => {
    const q = e.target.dataset.img;
    if (!q || !e.target.files[0]) return;
    $('err').textContent = '';
    try {
      photos[q] = await shrink(e.target.files[0]);
      $('p-' + q).innerHTML = `<img src="${photos[q]}" alt="Your picture">`;
    } catch { delete photos[q]; $('p-' + q).innerHTML = ''; $('err').textContent = 'That picture could not be opened. Try a JPG or PNG.'; }
  };
  $('work').onsubmit = async e => {
    e.preventDefault();
    const empty = sheet.questions.findIndex(q => q.type === 'image' ? !photos[q.id] : !(draft[q.id] || '').trim());
    if (!await ask({ title: 'Submit your sheet?', body: `${empty >= 0 ? `Question ${empty + 1} is empty. ` : ''}You cannot change it afterwards.`, yes: 'Submit' })) return;
    const btn = $('work').querySelector('.main');
    btn.disabled = true; btn.textContent = 'Submitting';
    const b = S.writeBatch(db), answers = {};
    for (const q of sheet.questions) if (q.type !== 'image') answers[q.id] = (draft[q.id] || '').slice(0, 20000);
    b.set(ref(sid, 'work', id), { answers, at: S.serverTimestamp() });
    for (const [q, data] of Object.entries(photos)) b.set(ref(sid, 'work', id, 'images', q), { data });
    try {
      await b.commit();
      sessionStorage.removeItem(key);
      const w = await getDoc(ref(sid, 'work', id));
      check(sid, id, w.data(), show, offline);
    } catch (e2) {
      btn.disabled = false; btn.textContent = 'Submit sheet';
      $('err').textContent = denied(e2) ? 'Not accepted. The sheet has closed, or you already submitted from another device.'
        : 'Not sent. Check your connection and submit again. Your answers are still here.';
    }
  };
}

// Pictures are compressed on the device so they fit in the free database
async function shrink(file) {
  const bmp = await createImageBitmap(file);
  for (const [side, quality] of [[1600, .75], [1300, .6], [1000, .5], [700, .4]]) {
    const k = Math.min(1, side / Math.max(bmp.width, bmp.height)), c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.drawImage(bmp, 0, 0, c.width, c.height);
    const url = c.toDataURL('image/jpeg', quality);
    if (url.length < 850000) return url;
  }
  throw new Error('too big');
}

async function check(sid, id, work, show, offline) {
  try {
    const [c, done] = await Promise.all([getDoc(ref(sid, 'sheet', 'check')), getDoc(ref(sid, 'checks', id))]);
    if (done.exists()) return finish(show);
    if (Date.now() > work.at.toMillis() + 10 * 60000) return show('ok', 'Sheet submitted', 'Time for the check question is over.');
    // Choice order differs per student
    let seed = [...(sid + id)].reduce((a, ch) => Math.imul(a ^ ch.charCodeAt(0), 16777619) >>> 0, 2166136261);
    const rnd = n => { seed = (Math.imul(seed ^ (seed >>> 15), 2246822519) + 1) >>> 0; return (seed >>> 8) % n; };
    const opts = c.data().options.map((t, i) => ({ t, i }));
    for (let i = opts.length - 1; i > 0; i--) { const j = rnd(i + 1); [opts[i], opts[j]] = [opts[j], opts[i]]; }
    show('sheet', 'Submitted. One question left', 'It is worth half the lab mark. You have 10 minutes and one try.', `
      <form id="chk"><p class="ask" dir="auto">${esc(c.data().text)}</p>
      ${opts.map(o => `<label class="choice"><input type="radio" name="c" value="${o.i}" required><span dir="auto">${esc(o.t)}</span></label>`).join('')}
      <p id="err" class="error" role="alert"></p><button class="btn main big">Confirm answer</button></form>`);
    $('chk').onsubmit = async e => {
      e.preventDefault();
      try {
        await S.setDoc(ref(sid, 'checks', id), { choice: +new FormData(e.target).get('c'), at: S.serverTimestamp() });
        finish(show);
      } catch (e2) {
        $('err').textContent = denied(e2) ? 'Time is over for this question.' : 'Not sent. Check your connection and try again.';
      }
    };
  } catch (e) { offline(e); }
}

const finish = show => show('ok', 'Lab complete', 'Your sheet and answer were received. On a lab computer, sign out before you leave.');
