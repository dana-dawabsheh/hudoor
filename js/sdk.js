// Picks real Firebase or demo mode; the other files cannot tell the difference
import { firebaseConfig } from './config.js';

export const DEMO = !firebaseConfig.apiKey;

const CDN = 'https://www.gstatic.com/firebasejs/13.5.1/';
let sdk;
if (DEMO) {
  sdk = await import('./demo.js');
} else {
  const [app, auth, store] = await Promise.all([
    import(CDN + 'firebase-app.js'),
    import(CDN + 'firebase-auth.js'),
    import(CDN + 'firebase-firestore.js')
  ]);
  sdk = { ...app, ...auth, ...store };
}

const app = sdk.initializeApp(firebaseConfig);
export const auth = sdk.getAuth(app);
export const db = sdk.getFirestore(app);
export const {
  onAuthStateChanged, signInWithPopup, signOut, GoogleAuthProvider,
  collection, doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc,
  onSnapshot, writeBatch, serverTimestamp,
  setPersistence, browserSessionPersistence, browserLocalPersistence
} = sdk;

export const login = () => {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  return signInWithPopup(auth, provider);
};

// Stops text typed by students from running as code in the page
export const esc = s => String(s ?? '').replace(/[&<>"']/g,
  c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Arabic digits to Latin digits
export const latinDigits = s => String(s)
  .replace(/[٠-٩]/g, d => d.charCodeAt(0) - 0x660)
  .replace(/[۰-۹]/g, d => d.charCodeAt(0) - 0x6F0);

// Random text that cannot be guessed
export const randomId = (n = 16) => {
  const abc = 'abcdefghijkmnpqrstuvwxyz23456789';
  return [...crypto.getRandomValues(new Uint8Array(n))].map(b => abc[b % 32]).join('');
};
