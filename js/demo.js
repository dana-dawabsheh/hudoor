// Demo mode: imitates Firebase inside the browser (localStorage) with made-up data.
// Never used once config.js is filled in.
const KEY = 'hudoor-demo-2';
const isTeacher = location.pathname.includes('teacher');
const load = () => JSON.parse(localStorage.getItem(KEY) || 'null') || seed();
const listeners = new Set();
const notify = () => listeners.forEach(f => f());
const save = d => { localStorage.setItem(KEY, JSON.stringify(d)); notify(); };
addEventListener('storage', e => e.key === KEY && notify());

const ts = ms => ({ __ts: ms });
const revive = o => Object.fromEntries(Object.entries(o).map(([k, v]) =>
  [k, v && v.__ts ? { toMillis: () => v.__ts } : v]));
const stamp = o => Object.fromEntries(Object.entries(o).map(([k, v]) =>
  [k, v === STAMP ? ts(Date.now()) : v && v.toMillis ? ts(v.toMillis()) : v]));
const STAMP = Symbol('ts');

function seed() {
  const names = ['Layan Odeh', 'Kareem Mansour', 'Salma Haddad', 'Yazan Khatib', 'Rana Shaheen', 'Adam Zaidan', 'Tala Nassar', 'Amr Qasem'];
  const d = {}, day = 864e5;
  d['sections/demo'] = { course: 'Demo course', name: 'Sunday 8:00', limit: 3, createdAt: ts(1) };
  names.forEach((name, i) => {
    const id = String(22610001 + i);
    d['directory/' + id] = { name };
    d['sections/demo/roster/' + id] = { name };
  });
  [21, 14, 7].forEach((ago, n) => {
    const at = Date.now() - ago * day, s = 'sessions/old' + n;
    d[s] = { sectionId: 'demo', title: 'Lab ' + (n + 1), status: 'closed', createdAt: ts(at) };
    names.forEach((_, i) => {
      if (i === 3 || (i === 5 && n)) return;
      d[`${s}/attendance/${22610001 + i}`] = i === 6 && n === 1
        ? { status: 'excused', note: 'Medical report' } : { status: 'present', at: ts(at + i * 5000) };
    });
  });
  localStorage.setItem(KEY, JSON.stringify(d));
  return d;
}

export const initializeApp = () => ({});
export const getFirestore = () => ({});
export const getAuth = () => authObj;
const authObj = { currentUser: null };
let authCb = () => {};
const uid = () => {
  if (isTeacher) return 'teacher';
  if (!sessionStorage.demoUid) sessionStorage.demoUid = 'u' + Math.random().toString(36).slice(2);
  return sessionStorage.demoUid;
};
const enter = () => {
  authObj.currentUser = { uid: uid(), email: isTeacher ? 'demo-teacher' : uid() + '@demo' };
  authCb(authObj.currentUser);
};
export const onAuthStateChanged = (_, cb) => {
  authCb = cb;
  isTeacher || sessionStorage.demoIn ? setTimeout(enter) : setTimeout(() => cb(null));
};
export class GoogleAuthProvider { setCustomParameters() {} }
export const signInWithPopup = async () => { sessionStorage.demoIn = '1'; enter(); };
export const setPersistence = async () => {}, browserSessionPersistence = 0, browserLocalPersistence = 1;
export const signOut = async () => { delete sessionStorage.demoIn; authObj.currentUser = null; authCb(null); };

export const collection = (_, ...p) => ({ col: p.join('/') });
export const doc = (_, ...p) => ({ path: p.join('/'), id: p.join('/').split('/').pop() });
export const serverTimestamp = () => STAMP;
const snap = (path, v) => ({ id: path.split('/').pop(), exists: () => !!v, data: () => v && revive(v) });
const list = col => {
  const d = load(), n = col.split('/').length + 1;
  const docs = Object.keys(d).filter(k => k.startsWith(col + '/') && k.split('/').length === n).map(k => snap(k, d[k]));
  return { docs, size: docs.length };
};
export const getDoc = async r => snap(r.path, load()[r.path]);
export const getDocs = async r => list(r.col);
export const onSnapshot = (r, cb) => {
  const run = () => cb(r.col ? list(r.col) : snap(r.path, load()[r.path]));
  listeners.add(run); setTimeout(run);
  return () => listeners.delete(run);
};

// A simplified version of firestore.rules
function check(d, path, value) {
  if (isTeacher) return;
  const deny = () => { throw Object.assign(new Error('denied'), { code: 'permission-denied' }); };
  const p = path.split('/');
  // Demo only: any tab may use any number, even one used before
  if (p[0] === 'students' || p[0] === 'users') return;
  if (d[path]) deny();
  if (p[2] === 'work' && p.length === 4) {
    const s = d[`sessions/${p[1]}/sheet/main`];
    if (d[`sessions/${p[1]}/attendance/${p[3]}`]?.status !== 'present') deny();
    if (s?.status !== 'open' || Date.now() > s.openedAt.__ts + s.minutes * 60000) deny();
  }
  if (p[2] === 'attendance') {
    const s = d['sessions/' + p[1]], t = d[`sessions/${p[1]}/tokens/${value.token}`];
    if (!s || s.status !== 'open' || !t || Date.now() > t.createdAt.__ts + 12000 * 10) deny();
    if (!d[`sections/${s.sectionId}/roster/${p[3]}`] && !d[`courses/${s.ckey}/members/${p[3]}`]) deny();
    if (d['users/' + uid()]?.studentId !== p[3]) deny();
  }
}
async function commit(ops) {
  const d = load();
  ops.forEach(o => o.t === 'set' && check(d, o.path, o.v));
  ops.forEach(o => {
    if (o.t === 'del') delete d[o.path];
    else d[o.path] = { ...(o.t === 'upd' || o.merge ? d[o.path] : {}), ...stamp(o.v) };
  });
  save(d);
}
export const setDoc = (r, v, o) => commit([{ t: 'set', path: r.path, v, merge: o?.merge }]);
export const updateDoc = (r, v) => commit([{ t: 'upd', path: r.path, v }]);
export const deleteDoc = r => commit([{ t: 'del', path: r.path }]);
export const writeBatch = () => {
  const ops = [];
  return {
    set: (r, v, o) => ops.push({ t: 'set', path: r.path, v, merge: o?.merge }),
    delete: r => ops.push({ t: 'del', path: r.path }),
    commit: () => commit(ops)
  };
};
