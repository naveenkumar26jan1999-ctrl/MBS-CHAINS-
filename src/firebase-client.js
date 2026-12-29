import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged
} from 'firebase/auth';
import {
  getFirestore,
  collection,
  doc,
  query,
  where,
  getDocs,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  writeBatch,
  onSnapshot,
  serverTimestamp
} from 'firebase/firestore';

export const OperationType = {
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  LIST: 'list',
  GET: 'get',
  WRITE: 'write'
};

let app = null;
let auth = null;
let db = null;
let configData = null;

function isEmbeddedFrame() {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

function handleFirestoreError(error, operationType, path) {
  const u = auth ? auth.currentUser : null;
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path: path || null,
    authInfo: {
      userId: u ? u.uid : null,
      email: u ? u.email : null,
      emailVerified: u ? u.emailVerified : null,
      isAnonymous: u ? u.isAnonymous : null,
      tenantId: u ? u.tenantId : null,
      providerInfo: u && Array.isArray(u.providerData)
        ? u.providerData.map(p => ({ providerId: p.providerId, email: p.email }))
        : []
    }
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  return errInfo;
}

function toLocalDateStr() {
  const t = new Date();
  return new Date(t.getTime() - t.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

async function init() {
  if (window.location.hostname === '127.0.0.1') {
    const standaloneUrl = new URL(window.location.href);
    standaloneUrl.hostname = 'localhost';
    window.location.replace(standaloneUrl.toString());
    return { redirected: true };
  }
  const resp = await fetch('./firebase-config.json', { cache: 'no-store' });
  if (!resp.ok) throw new Error('Could not load cloud configuration.');
  configData = await resp.json();
  if (!configData || !configData.apiKey || !configData.projectId || !configData.firestoreDatabaseId) {
    throw new Error('Cloud configuration is incomplete.');
  }
  app = initializeApp({
    apiKey: configData.apiKey,
    authDomain: configData.authDomain,
    projectId: configData.projectId,
    storageBucket: configData.storageBucket,
    messagingSenderId: configData.messagingSenderId,
    appId: configData.appId
  });
  auth = getAuth(app);
  db = getFirestore(app, configData.firestoreDatabaseId);
  return { redirected: false, config: configData };
}

function onAuth(callback) {
  if (!auth) throw new Error('Auth not initialized');
  return onAuthStateChanged(auth, callback);
}

function currentUser() {
  return auth ? auth.currentUser : null;
}

async function signInWithGoogle() {
  if (!auth) throw new Error('Auth not initialized');
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  try {
    const cred = await signInWithPopup(auth, provider);
    return { ok: true, user: cred.user };
  } catch (err) {
    const code = err && err.code ? err.code : '';
    console.error('Firebase Auth Error:', code, err && err.message ? err.message : err);
    const needsNewTab = isEmbeddedFrame() ||
      code === 'auth/popup-blocked' ||
      code === 'auth/popup-closed-by-user' ||
      code === 'auth/cancelled-popup-request' ||
      code === 'auth/unauthorized-domain';
    return {
      ok: false,
      code,
      message: err && err.message ? err.message : 'Sign-in failed.',
      needsNewTab,
      standaloneUrl: window.location.href
    };
  }
}

async function signOutUser() {
  if (!auth) return;
  await signOut(auth);
}

async function loadUserShops(user) {
  if (!db || !user) return [];
  const results = new Map();
  try {
    const qOwn = query(collection(db, 'shops'), where('ownerId', '==', user.uid));
    const snapOwn = await getDocs(qOwn);
    snapOwn.forEach(d => results.set(d.id, { id: d.id, ...d.data(), _role: 'owner' }));
  } catch (err) {
    throw handleFirestoreError(err, OperationType.LIST, 'shops (owner)');
  }
  if (user.emailVerified && user.email) {
    const emailLower = user.email.trim().toLowerCase();
    try {
      const qInv = query(collection(db, 'shops'), where('invitedEmails', 'array-contains', emailLower));
      const snapInv = await getDocs(qInv);
      snapInv.forEach(d => {
        if (!results.has(d.id)) results.set(d.id, { id: d.id, ...d.data(), _role: 'member' });
      });
    } catch (err) {
      throw handleFirestoreError(err, OperationType.LIST, 'shops (invited)');
    }
  }
  return Array.from(results.values());
}

async function createShop(user, shopName) {
  if (!db || !user) throw new Error('Sign in required.');
  if (!user.emailVerified || !user.email) {
    throw new Error('Please use a verified Google email account.');
  }
  const cleanName = String(shopName || 'SRI MBS CHAINS').trim().slice(0, 80) || 'SRI MBS CHAINS';
  const ref = doc(collection(db, 'shops'));
  const emailLower = user.email.trim().toLowerCase();
  const payload = {
    ownerId: user.uid,
    ownerEmail: emailLower,
    invitedEmails: [],
    name: cleanName,
    addr: '',
    phone: '',
    rate: 12960,
    hm: 30,
    lwm: 70,
    lhm: 10,
    asOf: toLocalDateStr(),
    hand: 0,
    billN: 0,
    tagN: 0,
    rates: {},
    days: [],
    months: [],
    daily: [],
    orders: [],
    lastRet: null,
    lastBackupAt: '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    updatedBy: emailLower
  };
  try {
    await setDoc(ref, payload);
    const snap = await getDoc(ref);
    return { id: ref.id, ...snap.data(), _role: 'owner' };
  } catch (err) {
    throw handleFirestoreError(err, OperationType.CREATE, `shops/${ref.id}`);
  }
}

async function updateInvitedEmails(shopId, emails) {
  if (!db || !auth || !auth.currentUser) throw new Error('Sign in required.');
  const cleanEmails = Array.from(new Set(
    (Array.isArray(emails) ? emails : [])
      .map(e => String(e || '').trim().toLowerCase())
      .filter(Boolean)
  )).slice(0, 20);
  const emailLower = (auth.currentUser.email || '').trim().toLowerCase();
  const ref = doc(db, 'shops', shopId);
  try {
    await updateDoc(ref, {
      invitedEmails: cleanEmails,
      updatedAt: serverTimestamp(),
      updatedBy: emailLower
    });
    return cleanEmails;
  } catch (err) {
    throw handleFirestoreError(err, OperationType.UPDATE, `shops/${shopId}`);
  }
}

function subscribeShop(shopId, { onShop, onCollection, onError }) {
  if (!db || !shopId) return () => {};
  const unsubs = [];

  unsubs.push(onSnapshot(
    doc(db, 'shops', shopId),
    snap => {
      if (!snap.exists()) {
        onShop(null);
        return;
      }
      onShop({ id: snap.id, ...snap.data() });
    },
    err => {
      const info = handleFirestoreError(err, OperationType.GET, `shops/${shopId}`);
      if (onError) onError(info);
    }
  ));

  const subNames = ['customers', 'pending', 'stock', 'bills', 'activity', 'history'];
  for (const name of subNames) {
    unsubs.push(onSnapshot(
      collection(db, 'shops', shopId, name),
      snap => {
        const docs = [];
        snap.forEach(d => docs.push({ _id: d.id, ...d.data() }));
        onCollection(name, docs, snap.metadata);
      },
      err => {
        const info = handleFirestoreError(err, OperationType.LIST, `shops/${shopId}/${name}`);
        if (onError) onError(info);
      }
    ));
  }

  return () => {
    for (const u of unsubs) {
      try { u(); } catch {}
    }
  };
}

async function commitOperations(shopId, ops) {
  if (!db || !auth || !auth.currentUser || !shopId || !ops.length) return;
  const emailLower = (auth.currentUser.email || '').trim().toLowerCase();
  const nowTs = serverTimestamp();
  const CHUNK = 400;
  for (let i = 0; i < ops.length; i += CHUNK) {
    const slice = ops.slice(i, i + CHUNK);
    const batch = writeBatch(db);
    for (const op of slice) {
      if (op.type === 'shopUpdate') {
        const ref = doc(db, 'shops', shopId);
        batch.update(ref, { ...op.data, updatedAt: nowTs, updatedBy: emailLower });
      } else if (op.type === 'set') {
        const ref = doc(db, 'shops', shopId, op.col, op.id);
        batch.set(ref, { ...op.data, updatedAt: nowTs, updatedBy: emailLower });
      } else if (op.type === 'delete') {
        const ref = doc(db, 'shops', shopId, op.col, op.id);
        batch.delete(ref);
      }
    }
    try {
      await batch.commit();
    } catch (err) {
      throw handleFirestoreError(err, OperationType.WRITE, `shops/${shopId}/batch`);
    }
  }
}

async function wipeSubcollections(shopId) {
  if (!db || !auth || !auth.currentUser || !shopId) return;
  const subNames = ['customers', 'pending', 'stock', 'bills', 'activity', 'history'];
  const ops = [];
  for (const name of subNames) {
    const snap = await getDocs(collection(db, 'shops', shopId, name));
    snap.forEach(d => ops.push({ type: 'delete', col: name, id: d.id }));
  }
  const emailLower = (auth.currentUser.email || '').trim().toLowerCase();
  ops.push({
    type: 'shopUpdate',
    data: {
      asOf: toLocalDateStr(),
      hand: 0,
      billN: 0,
      tagN: 0,
      rates: {},
      days: [],
      months: [],
      daily: [],
      orders: [],
      lastRet: null,
      lastBackupAt: ''
    }
  });
  await commitOperations(shopId, ops);
  return emailLower;
}

function subscribeUsers(shopId, { onUsers, onError }) {
  if (!db || !shopId) return () => {};
  return onSnapshot(
    collection(db, 'shops', shopId, 'users'),
    snap => {
      const list = [];
      snap.forEach(d => list.push({ _id: d.id, ...d.data() }));
      list.sort((a, b) => String(a.username || a._id).localeCompare(String(b.username || b._id)));
      onUsers(list, snap.metadata);
    },
    err => {
      const info = handleFirestoreError(err, OperationType.LIST, `shops/${shopId}/users`);
      if (onError) onError(info);
    }
  );
}

async function createShopUser(shopId, userDoc) {
  if (!db || !auth || !auth.currentUser || !shopId) throw new Error('Sign in required.');
  const emailLower = (auth.currentUser.email || '').trim().toLowerCase();
  const uname = String(userDoc.username || '').trim().toLowerCase();
  const ref = doc(db, 'shops', shopId, 'users', uname);
  const nowTs = serverTimestamp();
  try {
    await setDoc(ref, {
      fid: uname,
      username: uname,
      displayName: String(userDoc.displayName || '').trim().slice(0, 80),
      role: userDoc.role,
      active: userDoc.active !== false,
      salt: userDoc.salt,
      passHash: userDoc.passHash,
      iterations: userDoc.iterations,
      mustChangePassword: !!userDoc.mustChangePassword,
      createdAt: nowTs,
      updatedAt: nowTs,
      updatedBy: emailLower
    });
  } catch (err) {
    throw handleFirestoreError(err, OperationType.CREATE, `shops/${shopId}/users/${uname}`);
  }
}

async function updateShopUser(shopId, username, patch) {
  if (!db || !auth || !auth.currentUser || !shopId) throw new Error('Sign in required.');
  const emailLower = (auth.currentUser.email || '').trim().toLowerCase();
  const uname = String(username || '').trim().toLowerCase();
  const ref = doc(db, 'shops', shopId, 'users', uname);
  try {
    await updateDoc(ref, {
      ...patch,
      updatedAt: serverTimestamp(),
      updatedBy: emailLower
    });
  } catch (err) {
    throw handleFirestoreError(err, OperationType.UPDATE, `shops/${shopId}/users/${uname}`);
  }
}

async function deleteShopUser(shopId, username) {
  if (!db || !auth || !auth.currentUser || !shopId) throw new Error('Sign in required.');
  const uname = String(username || '').trim().toLowerCase();
  const ref = doc(db, 'shops', shopId, 'users', uname);
  try {
    await deleteDoc(ref);
  } catch (err) {
    throw handleFirestoreError(err, OperationType.DELETE, `shops/${shopId}/users/${uname}`);
  }
}

function subscribeShopConfig(shopId, { onRecovery, onEmailLabels, onError }) {
  if (!db || !shopId) return () => {};
  const unsubs = [];
  unsubs.push(onSnapshot(
    doc(db, 'shops', shopId, 'config', 'recovery'),
    snap => {
      if (onRecovery) onRecovery(snap.exists() ? snap.data() : null);
    },
    err => {
      const info = handleFirestoreError(err, OperationType.GET, `shops/${shopId}/config/recovery`);
      if (onError) onError(info);
    }
  ));
  unsubs.push(onSnapshot(
    doc(db, 'shops', shopId, 'config', 'email_labels'),
    snap => {
      if (onEmailLabels) onEmailLabels(snap.exists() && snap.data().labels ? snap.data().labels : {});
    },
    err => {
      const info = handleFirestoreError(err, OperationType.GET, `shops/${shopId}/config/email_labels`);
      if (onError) onError(info);
    }
  ));
  return () => {
    for (const u of unsubs) {
      try { u(); } catch {}
    }
  };
}

async function saveRecoveryKeyConfig(shopId, hashedObj) {
  if (!db || !auth || !auth.currentUser || !shopId) throw new Error('Sign in required.');
  const emailLower = (auth.currentUser.email || '').trim().toLowerCase();
  const ref = doc(db, 'shops', shopId, 'config', 'recovery');
  try {
    await setDoc(ref, {
      fid: 'recovery',
      salt: hashedObj.salt,
      passHash: hashedObj.passHash,
      iterations: hashedObj.iterations,
      updatedAt: serverTimestamp(),
      updatedBy: emailLower
    });
  } catch (err) {
    throw handleFirestoreError(err, OperationType.WRITE, `shops/${shopId}/config/recovery`);
  }
}

async function saveEmailLabelsConfig(shopId, labelsMap) {
  if (!db || !auth || !auth.currentUser || !shopId) throw new Error('Sign in required.');
  const emailLower = (auth.currentUser.email || '').trim().toLowerCase();
  const clean = {};
  const keys = Object.keys(labelsMap || {}).slice(0, 25);
  for (const k of keys) {
    const em = String(k || '').trim().toLowerCase();
    const lbl = String(labelsMap[k] || '').trim().slice(0, 80);
    if (em && lbl) clean[em] = lbl;
  }
  const ref = doc(db, 'shops', shopId, 'config', 'email_labels');
  try {
    await setDoc(ref, {
      fid: 'email_labels',
      labels: clean,
      updatedAt: serverTimestamp(),
      updatedBy: emailLower
    });
    return clean;
  } catch (err) {
    throw handleFirestoreError(err, OperationType.WRITE, `shops/${shopId}/config/email_labels`);
  }
}

window.SMBSCloud = {
  OperationType,
  init,
  onAuth,
  currentUser,
  signInWithGoogle,
  signOutUser,
  loadUserShops,
  createShop,
  updateInvitedEmails,
  subscribeShop,
  subscribeUsers,
  subscribeShopConfig,
  saveRecoveryKeyConfig,
  saveEmailLabelsConfig,
  createShopUser,
  updateShopUser,
  deleteShopUser,
  commitOperations,
  wipeSubcollections,
  handleFirestoreError,
  isEmbeddedFrame
};
