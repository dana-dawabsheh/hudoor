import * as S from './sdk.js';
import { sessionFromCode, sheetReady, openSheet } from './sheet-student.js';
const { db, auth, doc, getDoc, esc } = S;
const app = document.getElementById('app');

// 1) نأخذ الكود من اللينك ثم نمسحه فوراً من شريط العنوان.
//    لو الطالب نسخ اللينك بعدها، بينسخ صفحة فاضية من الكود.
const params = new URLSearchParams(location.search);
let scan = params.get('s') ? { session: params.get('s'), token: params.get('t') || '-' } : null;
let labCode = params.get('lab');
history.replaceState(null, '', location.pathname);

// رقم ثابت لهذا الجهاز، عشان ما يسجل لأكثر من طالب بنفس المحاضرة
const box = S.DEMO ? sessionStorage : localStorage;
function deviceId() {
  try { return box.hudoorDevice || (box.hudoorDevice = S.randomId(20)); }
  catch { return S.randomId(20); }
}

const show = (kind, title, text = '', extra = '') => {
  document.body.dataset.state = kind;
  app.innerHTML = `<h1>${title}</h1>${text && `<p>${text}</p>`}${extra}
    ${auth.currentUser && kind !== 'wait' ? '<button id="bye" class="bye">خروج من الحساب</button>' : ''}`;
  const bye = document.getElementById('bye');
  if (bye) bye.onclick = () => S.signOut(auth);
};
const sheet = (sid, id) => openSheet(sid, id, { show, offline });

S.onAuthStateChanged(auth, async user => {
  if (!user) return askLogin();
  try {
    const me = await getDoc(doc(db, 'users', user.uid));
    if (!me.exists()) return askId(user);
    scan ? await register(me.data().studentId) : idle(me.data().studentId);
  } catch (e) { offline(e); }
});

function askLogin() {
  show('form', 'أهلاً', 'أول مرة بس: ادخل بحساب Google واربطه برقمك الجامعي.',
    '<button id="in" class="primary">الدخول بحساب Google</button><p id="err" class="error"></p>');
  document.getElementById('in').onclick = () => {
    // على الكمبيوتر الدخول بينتهي مع إغلاق المتصفح، لأنه ممكن يكون جهاز المختبر
    const phone = matchMedia('(pointer: coarse)').matches;
    S.setPersistence(auth, phone ? S.browserLocalPersistence : S.browserSessionPersistence).catch(() => {});
    S.login().catch(() => {
    document.getElementById('err').textContent =
      'ما زبط الدخول. افتح الصفحة من Chrome أو Safari، مش من داخل تطبيق ثاني.';
    });
  };
}

function askId(user) {
  show('form', 'اكتب رقمك الجامعي', '', `
    <form id="f"><input id="num" inputmode="numeric" autocomplete="off" aria-label="الرقم الجامعي" required>
    <button class="primary">التالي</button></form><p id="err" class="error"></p>
    <p class="muted">${esc(user.email)}</p>`);
  const err = document.getElementById('err');
  document.getElementById('f').onsubmit = async e => {
    e.preventDefault();
    err.textContent = '';
    const id = S.latinDigits(document.getElementById('num').value).replace(/\D/g, '');
    if (!id) return err.textContent = 'اكتب الرقم بالأرقام فقط.';
    try {
      const who = await getDoc(doc(db, 'directory', id));
      if (!who.exists()) return err.textContent = 'هذا الرقم مش موجود بأي سكشن. تأكد منه، أو راجع الدكتورة.';
      confirmId(user, id, who.data().name);
    } catch (e2) { offline(e2); }
  };
}

function confirmId(user, id, name) {
  show('form', esc(name), `الرقم الجامعي ${esc(id)}. الربط بيصير مرة وحدة وما بتقدر تغيره بعدها.`, `
    <button id="yes" class="primary">آه، هذا أنا</button>
    <button id="no">رجوع</button><p id="err" class="error"></p>`);
  document.getElementById('no').onclick = () => askId(user);
  document.getElementById('yes').onclick = async () => {
    const b = S.writeBatch(db);
    b.set(doc(db, 'students', id), { uid: user.uid, email: user.email });
    b.set(doc(db, 'users', user.uid), { studentId: id });
    try {
      await b.commit();
    } catch (e) {
      if (e.code !== 'permission-denied') return offline(e);
      return document.getElementById('err').textContent = 'هذا الرقم مربوط بحساب ثاني. راجع الدكتورة لتفكه.';
    }
    // الكود اللي مسحه غالباً انتهى وهو يسجل دخوله، فنطلب مسح جديد لو ما زبط
    scan ? register(id) : idle(id);
  };
}

const nameOf = async id => (await getDoc(doc(db, 'directory', id))).data()?.name || id;

async function idle(id) {
  const name = esc(await nameOf(id));
  show('idle', name, 'لتسجيل الحضور، امسح الكود من شاشة المختبر بكاميرا التلفون.', `
    <form id="lab"><label>لفتح اللاب شيت، اكتب كود اللاب
    <input id="code" inputmode="numeric" maxlength="4" autocomplete="off" required></label>
    <button class="primary">افتح الشيت</button></form><p id="err" class="error" role="alert"></p>`);
  const go = async code => {
    try {
      const sid = /^\d{4}$/.test(code) && await sessionFromCode(code);
      sid ? sheet(sid, id) : document.getElementById('err').textContent = 'هذا الكود مش صحيح. تأكد منه من شاشة المختبر.';
    } catch (e) { offline(e); }
  };
  document.getElementById('lab').onsubmit = e => {
    e.preventDefault();
    go(S.latinDigits(document.getElementById('code').value.trim()));
  };
  if (labCode) { const c = labCode; labCode = null; go(c); }
}

// بعد التسجيل: زر للشيت من نفس الجهاز
async function present(session, id, title) {
  show('ok', title, esc(await nameOf(id)), '<button id="sheet">افتح اللاب شيت</button><p id="err"></p>');
  document.getElementById('sheet').onclick = async () => {
    if (await sheetReady(session).catch(() => false)) return sheet(session, id);
    // ممكن يكون سلّم أصلاً، أو الشيت لسا ما انفتح
    if ((await getDoc(doc(db, 'sessions', session, 'work', id)).catch(() => null))?.exists()) return sheet(session, id);
    document.getElementById('err').textContent = 'الشيت مش مفتوح هلأ. لما تفتحه الدكتورة اكبس مرة ثانية.';
  };
}

async function register(id) {
  show('wait', 'بنسجلك...');
  const { session, token } = scan;
  scan = null;
  const device = deviceId();
  const mine = doc(db, 'sessions', session, 'attendance', id);
  const b = S.writeBatch(db);
  b.set(doc(db, 'sessions', session, 'devices', device), { studentId: id });
  b.set(mine, { status: 'present', token, deviceId: device, at: S.serverTimestamp() });
  try {
    await b.commit();
    return present(session, id, 'تم تسجيل حضورك');
  } catch (e) {
    if (e.code !== 'permission-denied') return offline(e);
  }
  // انرفض: نعرف السبب ونحكيه للطالب
  try {
    const old = await getDoc(mine);
    if (old.exists()) return old.data().status === 'present'
      ? present(session, id, 'إنت مسجل أصلاً')
      : show('bad', 'ما بتقدر تسجل', 'حالتك بهذه المحاضرة عدلتها الدكتورة. راجعها.');
    const s = await getDoc(doc(db, 'sessions', session));
    if (!s.exists() || s.data().status !== 'open')
      return show('bad', 'التسجيل مسكّر', 'لو إنت موجود بالمختبر، احكي للدكتورة.');
    if (!(await getDoc(doc(db, 'sections', s.data().sectionId, 'roster', id))).exists())
      return show('bad', 'اسمك مش بهذا السكشن', 'احكي للدكتورة.');
    if ((await getDoc(doc(db, 'sessions', session, 'devices', device))).exists())
      return show('bad', 'هذا الجهاز سجل طالب ثاني', 'كل جهاز بيسجل طالب واحد بالمحاضرة.');
    show('bad', 'الكود انتهى', 'امسح الكود الجديد من شاشة المختبر.');
  } catch (e) { offline(e); }
}

function offline(e) {
  console.error(e);
  show('bad', 'ما وصلنا للسيرفر', 'تأكد من النت وامسح الكود مرة ثانية.');
}
