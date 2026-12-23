// اللاب شيت من جهة الطالب: حل، تسليم مرة وحدة، ثم سؤال الفحص
import * as S from './sdk.js';
const { db, doc, getDoc, esc } = S;
const $ = id => document.getElementById(id);
const ref = (sid, ...p) => doc(db, 'sessions', sid, ...p);
const denied = e => e.code === 'permission-denied';
const tryGet = r => getDoc(r).catch(e => { if (denied(e)) return null; throw e; });

// كود اللاب من 4 أرقام -> المحاضرة
export async function sessionFromCode(code) {
  const d = await getDoc(doc(db, 'codes', code));
  return d.exists() ? d.data().session : null;
}

// بيرجع true لو في شيت مفتوح لهذا الطالب
export async function sheetReady(sid) {
  const m = await tryGet(ref(sid, 'sheet', 'main'));
  return !!m?.exists() && m.data().status === 'open';
}

export async function openSheet(sid, id, { show, offline }) {
  try {
    const mine = await tryGet(ref(sid, 'attendance', id));
    if (mine?.data()?.status !== 'present')
      return show('bad', 'لازم تسجل حضور أول', 'الشيت بيفتح بس للي سجل حضوره بهذا اللاب.');
    const [m, w] = await Promise.all([tryGet(ref(sid, 'sheet', 'main')), getDoc(ref(sid, 'work', id))]);
    if (w.exists()) return check(sid, id, w.data(), show, offline);
    if (!m?.exists() || m.data().status === 'draft') return show('idle', 'الشيت لسا مش مفتوح', 'استنى الدكتورة تفتحه وجرب مرة ثانية.');
    const sheet = m.data(), ends = sheet.openedAt.toMillis() + sheet.minutes * 60000;
    if (sheet.status !== 'open') return show('bad', 'الشيت مسكّر', 'خلص وقت التسليم.');
    form(sid, id, sheet, ends, show, offline);
  } catch (e) { offline(e); }
}

function form(sid, id, sheet, ends, show, offline) {
  const key = `sheet-${sid}-${id}`, photos = {};
  let draft = {};
  try { draft = JSON.parse(sessionStorage[key] || '{}'); } catch {}
  show('sheet', 'اللاب شيت', `بيسكّر الساعة ${new Date(ends).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}. التسليم مرة وحدة.`, `
    <form id="work">${sheet.questions.map((q, i) => `<section class="q"><h2>سؤال ${i + 1}</h2><p class="ask" dir="auto">${esc(q.text)}</p>
      ${q.type === 'image'
        ? `<label>صورة الحل<input type="file" accept="image/*" data-img="${esc(q.id)}"></label><div id="p-${esc(q.id)}"></div>`
        : `<textarea data-a="${esc(q.id)}" dir="ltr" rows="9" spellcheck="false" autocapitalize="off" autocomplete="off" aria-label="حل سؤال ${i + 1}">${esc(draft[q.id] || '')}</textarea>`}
      </section>`).join('')}
    <p id="err" class="error" role="alert"></p><button class="primary">سلّم الشيت</button></form>`);

  $('work').oninput = e => {
    if (!e.target.dataset.a) return;
    draft[e.target.dataset.a] = e.target.value;
    try { sessionStorage[key] = JSON.stringify(draft); } catch {}
  };
  $('work').onkeydown = e => {                         // زر Tab بيعمل مسافة داخل الكود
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
      $('p-' + q).innerHTML = `<img src="${photos[q]}" alt="الصورة اللي اخترتها">`;
    } catch { delete photos[q]; $('p-' + q).innerHTML = ''; $('err').textContent = 'هذه الصورة ما انفتحت. جرب صورة JPG أو PNG.'; }
  };
  $('work').onsubmit = async e => {
    e.preventDefault();
    const empty = sheet.questions.findIndex(q => q.type === 'image' ? !photos[q.id] : !(draft[q.id] || '').trim());
    if (!confirm(empty >= 0 ? `سؤال ${empty + 1} فاضي. بعد التسليم ما بتقدر تعدل. أسلّم؟` : 'بعد التسليم ما بتقدر تعدل. أسلّم؟')) return;
    const btn = e.target.querySelector('.primary');
    btn.disabled = true; btn.textContent = 'بنسلّم...';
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
      btn.disabled = false; btn.textContent = 'سلّم الشيت';
      $('err').textContent = denied(e2) ? 'ما انقبل التسليم: الشيت سكّر، أو إنت مسلّم من جهاز ثاني. راجع الدكتورة.'
        : 'ما وصل التسليم. تأكد من النت واكبس مرة ثانية. حلك لسا موجود.';
    }
  };
}

// الصورة بتنضغط على جهاز الطالب لتوسع داخل قاعدة البيانات المجانية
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
    if (Date.now() > work.at.toMillis() + 10 * 60000) return show('ok', 'حلك مسلّم', 'خلص وقت سؤال الفحص.');
    // ترتيب الخيارات بيختلف من طالب لطالب
    let seed = [...(sid + id)].reduce((a, ch) => Math.imul(a ^ ch.charCodeAt(0), 16777619) >>> 0, 2166136261);
    const rnd = n => { seed = (Math.imul(seed ^ (seed >>> 15), 2246822519) + 1) >>> 0; return (seed >>> 8) % n; };
    const opts = c.data().options.map((t, i) => ({ t, i }));
    for (let i = opts.length - 1; i > 0; i--) { const j = rnd(i + 1); [opts[i], opts[j]] = [opts[j], opts[i]]; }
    show('sheet', 'حلك وصل. ضل سؤال واحد', 'عليه نص علامة اللاب. معك 10 دقايق، والجواب مرة وحدة.', `
      <form id="chk"><p class="ask" dir="auto">${esc(c.data().text)}</p>
      ${opts.map(o => `<label class="choice"><input type="radio" name="c" value="${o.i}" required><span dir="auto">${esc(o.t)}</span></label>`).join('')}
      <p id="err" class="error" role="alert"></p><button class="primary">أكّد الجواب</button></form>`);
    $('chk').onsubmit = async e => {
      e.preventDefault();
      try {
        await S.setDoc(ref(sid, 'checks', id), { choice: +new FormData(e.target).get('c'), at: S.serverTimestamp() });
        finish(show);
      } catch (e2) {
        $('err').textContent = denied(e2) ? 'خلص وقت السؤال.' : 'ما وصل الجواب. تأكد من النت واكبس مرة ثانية.';
      }
    };
  } catch (e) { offline(e); }
}

const finish = show => show('ok', 'خلصت اللاب', 'حلك وجوابك وصلوا. إذا إنت على جهاز المختبر، سجل خروج.');
