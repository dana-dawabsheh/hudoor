import * as S from './sdk.js';
import { logo, icon } from './ui.js';
import { sessionFromCode, sheetReady, openSheet } from './sheet-student.js';
const { db, auth, doc, getDoc, esc } = S;
const app = document.getElementById('app');

// Take the code from the link, then clear it from the address bar right away,
// so a copied link carries no code.
const params = new URLSearchParams(location.search);
let scan = params.get('s') ? { session: params.get('s'), token: params.get('t') || '-' } : null;
let labCode = params.get('lab');
history.replaceState(null, '', location.pathname);

// A fixed id for this device, so it checks in one student per lab
const box = S.DEMO ? sessionStorage : localStorage;
function deviceId() {
  try { return box.hudoorDevice || (box.hudoorDevice = S.randomId(20)); }
  catch { return S.randomId(20); }
}

const show = (kind, title, text = '', extra = '') => {
  document.body.dataset.state = kind;
  document.getElementById('top').innerHTML = `<span class="brand">${logo}<span>Hudoor</span></span>
    ${auth.currentUser && kind !== 'wait' ? '<button id="bye" class="btn ghost">Sign out</button>' : ''}`;
  app.innerHTML = `${kind === 'ok' || kind === 'bad' ? `<div class="badge">${icon(kind === 'ok' ? 'check' : 'x')}</div>` : ''}<h1>${title}</h1>${text && `<p class="sub">${text}</p>`}${extra}`;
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
  show('form', 'Welcome', 'Sign in once with Google and link your student number. After that, checking in takes one scan.',
    '<button id="in" class="btn main big">Sign in with Google</button><p id="err" class="error"></p>');
  document.getElementById('in').onclick = () => {
    // On computers the sign-in ends with the browser session: it may be a lab machine
    const phone = matchMedia('(pointer: coarse)').matches;
    S.setPersistence(auth, phone ? S.browserLocalPersistence : S.browserSessionPersistence).catch(() => {});
    S.login().catch(() => {
    document.getElementById('err').textContent =
      'Sign-in did not work. Open this page in Chrome or Safari, not inside another app.';
    });
  };
}

function askId(user) {
  show('form', 'Your student number', '', `
    <form id="f"><input id="num" inputmode="numeric" autocomplete="off" aria-label="Student number" required>
    <button class="btn main big">Continue</button></form><p id="err" class="error"></p>
    <p class="fine">Signed in as ${esc(user.email)}</p>`);
  const err = document.getElementById('err');
  document.getElementById('f').onsubmit = async e => {
    e.preventDefault();
    err.textContent = '';
    const id = S.latinDigits(document.getElementById('num').value).replace(/\D/g, '');
    if (!id) return err.textContent = 'Use digits only.';
    try {
      const who = await getDoc(doc(db, 'directory', id));
      if (!who.exists()) return err.textContent = 'This number is not in any section. Check it, or ask your instructor.';
      confirmId(user, id, who.data().name);
    } catch (e2) { offline(e2); }
  };
}

function confirmId(user, id, name) {
  show('form', esc(name), `Student number ${esc(id)}. You can link it once, and only your instructor can undo it.`, `
    <button id="yes" class="btn main big">Yes, this is me</button>
    <button id="no" class="btn big">Go back</button><p id="err" class="error"></p>`);
  document.getElementById('no').onclick = () => askId(user);
  document.getElementById('yes').onclick = async () => {
    const b = S.writeBatch(db);
    b.set(doc(db, 'students', id), { uid: user.uid, email: user.email });
    b.set(doc(db, 'users', user.uid), { studentId: id });
    try {
      await b.commit();
    } catch (e) {
      if (e.code !== 'permission-denied') return offline(e);
      return document.getElementById('err').textContent = 'This number is linked to another account. Ask your instructor to unlink it.';
    }
    // The scanned code has probably expired by now; if so, ask for a new scan
    scan ? register(id) : idle(id);
  };
}

const nameOf = async id => (await getDoc(doc(db, 'directory', id))).data()?.name || id;

// The student's own absence count per section, kept up to date by the instructor's app
const standingOf = async id => {
  const d = await getDoc(doc(db, 'standing', id)).catch(() => null);
  return Object.entries(d?.data() || {}).filter(([, v]) => v).map(([sec, v]) => ({ sec, ...v }));
};
const advice = v => v.total >= v.limit ? 'You have reached the limit. Talk to your instructor.'
  : v.total === v.limit - 1 && v.total ? 'You have one absence left.' : '';

async function idle(id) {
  const name = esc(await nameOf(id));
  show('idle', name, 'To check in, scan the code on the lab screen with your phone camera.', `
    <form id="lab"><label>Doing the lab sheet? Enter the lab code
    <input id="code" class="pinbox" inputmode="numeric" maxlength="4" autocomplete="off" required></label>
    <button class="btn main big">Open lab sheet</button></form><p id="err" class="error" role="alert"></p>`);
  standingOf(id).then(list => {
    if (!document.getElementById('lab') || !list.length) return;
    app.insertAdjacentHTML('beforeend', `<section class="mine"><h2>Your absences</h2>${list.map(v => `
      <div class="${v.total >= v.limit ? 'over' : advice(v) ? 'near' : ''}"><p><b dir="auto">${esc(v.course)}</b><span dir="auto">${esc(v.section)}</span></p>
      <p class="tot"><b>${+v.total}</b> of ${+v.limit}</p>
      ${advice(v) ? `<p class="full"><b>${advice(v)}</b></p>` : ''}${v.missed?.length ? `<p class="full" dir="auto">Missed: ${esc(v.missed.join(', '))}</p>` : ''}
      ${v.late ? `<p class="full">Late ${v.late === 1 ? 'once' : `${+v.late} times`}. Every 3 lates count as 1 absence.</p>` : ''}</div>`).join('')}</section>`);
  });
  const go = async code => {
    try {
      const sid = /^\d{4}$/.test(code) && await sessionFromCode(code);
      sid ? sheet(sid, id) : document.getElementById('err').textContent = 'That code is not right. Check it on the lab screen.';
    } catch (e) { offline(e); }
  };
  document.getElementById('lab').onsubmit = e => {
    e.preventDefault();
    go(S.latinDigits(document.getElementById('code').value.trim()));
  };
  if (labCode) { const c = labCode; labCode = null; go(c); }
}

// After check-in: go to the sheet on the same device
async function present(session, id, title) {
  show('ok', title, esc(await nameOf(id)), '<button id="sheet" class="btn big">Open lab sheet</button><p id="err"></p>');
  Promise.all([standingOf(id), getDoc(doc(db, 'sessions', session))]).then(([list, s]) => {
    const v = list.find(x => x.sec === s.data()?.sectionId), h = document.querySelector('[data-state=ok] .sub');
    if (v && h && document.getElementById('sheet')) h.insertAdjacentHTML('afterend', `<p class="note">Absences so far: ${+v.total} of ${+v.limit}. ${advice(v)}</p>`);
  }).catch(() => {});
  document.getElementById('sheet').onclick = async () => {
    if (await sheetReady(session).catch(() => false)) return sheet(session, id);
    // They may have submitted already, or the sheet is not open yet
    if ((await getDoc(doc(db, 'sessions', session, 'work', id)).catch(() => null))?.exists()) return sheet(session, id);
    document.getElementById('err').textContent = 'The sheet is not open right now. Try again when your instructor opens it.';
  };
}

async function register(id) {
  show('wait', 'Checking you in');
  const { session, token } = scan;
  scan = null;
  const device = deviceId();
  const mine = doc(db, 'sessions', session, 'attendance', id);
  const b = S.writeBatch(db);
  b.set(doc(db, 'sessions', session, 'devices', device), { studentId: id });
  b.set(mine, { status: 'present', token, deviceId: device, at: S.serverTimestamp() });
  try {
    await b.commit();
    return present(session, id, 'You are checked in');
  } catch (e) {
    if (e.code !== 'permission-denied') return offline(e);
  }
  // Refused: find out why and tell the student
  try {
    const old = await getDoc(mine);
    if (old.exists()) return old.data().status === 'present'
      ? present(session, id, 'You are already checked in')
      : show('bad', 'You cannot check in', 'Your instructor changed your status for this lab. Please talk to her.');
    const s = await getDoc(doc(db, 'sessions', session));
    if (!s.exists() || s.data().status !== 'open')
      return show('bad', 'Check-in is closed', 'If you are in the lab, tell your instructor.');
    const [own, member] = await Promise.all([getDoc(doc(db, 'sections', s.data().sectionId, 'roster', id)),
      getDoc(doc(db, 'courses', s.data().ckey || '-', 'members', id))]);
    if (!own.exists() && !member.exists()) return show('bad', 'You are not in this course', 'Tell your instructor.');
    if ((await getDoc(doc(db, 'sessions', session, 'devices', device))).exists())
      return show('bad', 'This device checked in someone else', 'Each device can check in one student per lab.');
    show('bad', 'That code expired', 'Scan the new code on the lab screen.');
  } catch (e) { offline(e); }
}

function offline(e) {
  console.error(e);
  show('bad', 'No connection', 'Check your internet and scan the code again.');
}
