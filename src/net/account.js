// アカウント（プレイヤー名＋パスワード）：Firebase のときだけ使う
//   ・Firebase Authentication の「メール／パスワード」を使う。プレイヤーが打つのは「プレイヤー名」と「パスワード」だけ。
//     メールのかわりに、プレイヤー名から作った記号（nameKey：SHA-256 の先頭32けた）＋ @tamers.example.com を使う（メールは送らない）。
//     同じ名前は2人で使えない（同じメールは登録できないため）。名前の大文字・小文字・全角・半角は同じものとみなす。
//   ・パスワードは Firebase が元にもどせない形（ハッシュ）にして持つので、運営もだれも、元のパスワードは見られない。
//   ・Firestore
//       players/{名前の記号}  名前・uid・最後にログインした時・お金・いちばん高いレベル・図鑑・遊んだ時間・あやしい点（warn）
//                             → 運営が Firebase のサイトで見る（本人のほかは、ゲームからは読めない）
//       saves/{名前の記号}    セーブ（JSON の文字列）。本人だけが読み書きできる
//     セーブは「名前」についているので、パスワードを忘れた人は、運営がアカウントを消したあと同じ名前で登録しなおすと、セーブがもどる。
//   ・ずるをした人は、運営が Authentication で「アカウントを無効にする」と、ログインできなくなる。
//   ・App Check（firebase-config.js の appCheckSiteKey）：このゲームのページ以外からの書きこみを止める（無料）。
// 試験：tools/fbmock.js（mods で Firebase の部品を差しかえる）
import { FIREBASE } from './firebase-config.js';

export const DOMAIN = 'tamers.example.com';
export const NAME_MAX = 8;
const TIMEOUT = 15000;

function withTimeout(p, ms, msg) { return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(msg)), ms))]); }

const cache = new WeakMap();
let mainP = null;
/** Firebase の部品・アプリ・ログインを1回だけ用意する（firebase.js もこれを使う） */
export function initFirebase(FB = FIREBASE, mods = null) {
  const hit = mods ? cache.get(mods) : mainP;
  if (hit) return hit;
  const p = (async () => {
    if (!FB || !FB.config || !FB.config.apiKey) throw new Error('オンラインの設定がまだです');
    const v = FB.sdkVersion || '11.0.2';
    const base = `https://www.gstatic.com/firebasejs/${v}/`;
    const [AP, AU, FS, RT] = mods ? [mods.AP, mods.AU, mods.FS, mods.RT] : await withTimeout(Promise.all([
      import(base + 'firebase-app.js'), import(base + 'firebase-auth.js'), import(base + 'firebase-firestore.js'), import(base + 'firebase-database.js'),
    ]), TIMEOUT, 'オンラインの部品を読みこめませんでした（インターネットのようすを確かめてください）');
    const app = AP.initializeApp(FB.config);
    if (!mods && FB.appCheckSiteKey) {
      try {
        const AC = await import(base + 'firebase-app-check.js');
        AC.initializeAppCheck(app, { provider: new AC.ReCaptchaV3Provider(FB.appCheckSiteKey), isTokenAutoRefreshEnabled: true });
      } catch (e) { console.warn('[firebase] App Check を使えませんでした', e); }
    }
    const auth = AU.getAuth(app);
    if (auth.authStateReady) await withTimeout(auth.authStateReady(), TIMEOUT, 'ログインのようすを確かめられませんでした');
    return { AP, AU, FS, RT, app, auth, fs: FS.getFirestore(app) };
  })();
  if (mods) cache.set(mods, p); else mainP = p;
  p.catch(() => { if (mods) cache.delete(mods); else mainP = null; });
  return p;
}

// ---------------------------------------------------------------- 名前とパスワード
export function normName(n) { return String(n ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim(); }
export function nameError(n) {
  n = normName(n);
  if (!n) return 'プレイヤー名を入れてください';
  if ([...n].length > NAME_MAX) return `プレイヤー名は${NAME_MAX}文字までです`;
  if (/[\u0000-\u001f\u007f<>&"'`\\/@]/.test(n)) return 'プレイヤー名に使えない文字が入っています（< > & " \' / \\ @ など）';
  return null;
}
export function passError(p) {
  p = String(p ?? '');
  if (p.length < 6) return 'パスワードは6文字以上にしてください';
  if (p.length > 64) return 'パスワードは64文字までです';
  return null;
}
/** プレイヤー名 → 記号（同じ名前ならいつも同じ。名前は元にもどせない） */
export async function nameKey(n) {
  const t = normName(n).toLowerCase();
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('tamers-online:' + t));
  return 'p' + [...new Uint8Array(buf)].slice(0, 16).map((b) => b.toString(16).padStart(2, '0')).join('');
}

const MSG = {
  'auth/email-already-in-use': 'そのプレイヤー名は、もう使われています。ちがう名前にしてください',
  'auth/weak-password': 'パスワードは6文字以上にしてください',
  'auth/invalid-credential': 'プレイヤー名かパスワードがちがいます',
  'auth/invalid-login-credentials': 'プレイヤー名かパスワードがちがいます',
  'auth/wrong-password': 'パスワードがちがいます',
  'auth/user-not-found': 'そのプレイヤー名は登録されていません',
  'auth/user-disabled': 'このアカウントは運営によって止められています',
  'auth/too-many-requests': '何度もまちがえたので、しばらく待ってからためしてください',
  'auth/network-request-failed': 'インターネットにつながっていません',
  'auth/operation-not-allowed': 'いまはログインを受け付けていません（運営の設定）',
  'auth/requires-recent-login': 'もう一度ログインしてから、ためしてください',
  'auth/invalid-email': 'そのプレイヤー名は使えません',
};
export function authMsg(e) { const c = (e && e.code) || ''; return MSG[c] || `うまくいきませんでした（${c || (e && e.message) || e}）`; }

// ---------------------------------------------------------------- アカウント
export async function openAccount(FB = FIREBASE, mods = null) {
  const F = await initFirebase(FB, mods);
  const { AU, FS, auth, fs } = F;
  const pref = (key) => FS.doc(fs, 'players', key);
  const sref = (key) => FS.doc(fs, 'saves', key);
  const keyOf = (u) => String((u && u.email) || '').split('@')[0];
  let name0 = '';
  const acc = {
    F,
    /** ログインしている人 { uid, key, name }（していなければ null） */
    get user() { const u = auth.currentUser; return u ? { uid: u.uid, key: keyOf(u), name: u.displayName || name0 || '' } : null; },

    async register(name, pw) {
      name = normName(name);
      const e0 = nameError(name) || passError(pw);
      if (e0) return { ok: false, msg: e0 };
      const key = await nameKey(name);
      let cred;
      try { cred = await AU.createUserWithEmailAndPassword(auth, `${key}@${DOMAIN}`, pw); } catch (e) { return { ok: false, msg: authMsg(e) }; }
      name0 = name;
      try { await AU.updateProfile(cred.user, { displayName: name }); } catch (e) { console.warn('[account] profile', e); }
      try { await FS.setDoc(pref(key), { name, uid: cred.user.uid, created: FS.serverTimestamp(), last: FS.serverTimestamp() }, { merge: true }); } catch (e) { console.warn('[account] players', e); }
      return { ok: true, key, name };
    },

    async login(name, pw) {
      name = normName(name);
      if (!name || !pw) return { ok: false, msg: 'プレイヤー名とパスワードを入れてください' };
      const key = await nameKey(name);
      let cred;
      try { cred = await AU.signInWithEmailAndPassword(auth, `${key}@${DOMAIN}`, pw); } catch (e) { return { ok: false, msg: authMsg(e) }; }
      name0 = cred.user.displayName || name;
      if (!cred.user.displayName) AU.updateProfile(cred.user, { displayName: name0 }).catch(() => {});
      FS.setDoc(pref(key), { name: name0, uid: cred.user.uid, last: FS.serverTimestamp() }, { merge: true }).catch((e) => console.warn('[account] players', e));
      return { ok: true, key, name: name0 };
    },

    async logout() { await AU.signOut(auth); },

    async changePassword(oldPw, newPw) {
      const u = auth.currentUser;
      if (!u) return { ok: false, msg: 'ログインしていません' };
      const e0 = passError(newPw);
      if (e0) return { ok: false, msg: e0 };
      try {
        await AU.reauthenticateWithCredential(u, AU.EmailAuthProvider.credential(u.email, oldPw));
        await AU.updatePassword(u, newPw);
        return { ok: true };
      } catch (e) { return { ok: false, msg: e && e.code === 'auth/invalid-credential' ? 'いまのパスワードがちがいます' : authMsg(e) }; }
    },

    /** クラウドのセーブ { j, upd }（なければ null） */
    async pull() {
      const u = acc.user;
      if (!u) return null;
      const s = await FS.getDoc(sref(u.key));
      if (!s.exists()) return null;
      const d = s.data();
      return d && d.j ? { j: d.j, upd: Number(d.upd) || 0 } : null;
    },
    /** クラウドにセーブを送る。summary は運営が見る要約（players/{記号}） */
    async push(json, upd, summary) {
      const u = acc.user;
      if (!u) throw new Error('ログインしていません');
      await FS.setDoc(sref(u.key), { j: json, upd: Math.round(upd) || 0, t: FS.serverTimestamp() });
      if (summary) await FS.setDoc(pref(u.key), { ...summary, name: u.name, uid: u.uid, last: FS.serverTimestamp() }, { merge: true });
      return true;
    },
  };
  return acc;
}
