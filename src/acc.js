// Autodesk Construction Cloud (#42): sign in with Autodesk (OAuth 2.0 with PKCE, no server and no
// client secret) and read hubs, projects, folders and file versions with the Data Management API.
// Files are downloaded straight into the browser from Autodesk's storage.
// Nothing is contacted until the user clicks "Sign in with Autodesk". The token lives in
// sessionStorage (gone when the tab closes), never in localStorage.

export const APS = 'https://developer.api.autodesk.com';
// The APS app of vispecta.com ("Desktop, Mobile, Single-Page App", PKCE; a public ID, no secret). An
// organisation can use its own app instead (Client ID field in the dialog, kept in localStorage).
export const BUILT_IN_CLIENT_ID = 'dS2FSIUqI3FzLPQ4sYSD9Y3A4EUESLCThPxhL1m3yAAiJlv3';
const ID_KEY = 'vispecta.acc.clientId';
const TOKEN_KEY = 'vispecta.acc.token';
const SCOPE = 'data:read';

export const clientId = () => localStorage.getItem(ID_KEY) || BUILT_IN_CLIENT_ID;
export function setClientId(id) {
  if (id.trim()) localStorage.setItem(ID_KEY, id.trim()); else localStorage.removeItem(ID_KEY);
  signOut();
}
/** The callback page next to the app, e.g. https://vispecta.com/acc-callback.html (registered in the APS app). */
export const redirectUri = (base = document.baseURI) => new URL('acc-callback.html', base).href;

const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** A PKCE pair: a random verifier (43 chars) and its S256 challenge. */
export async function pkcePair() {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  return { verifier, challenge };
}

export function authorizeUrl({ id, redirect, challenge, state }) {
  const q = new URLSearchParams({ response_type: 'code', client_id: id, redirect_uri: redirect, scope: SCOPE, code_challenge: challenge, code_challenge_method: 'S256', state });
  return `${APS}/authentication/v2/authorize?${q}`;
}

// ------------------------------------------------------------------ token

let token = null; // { access, refresh, expires } (ms)
try { token = JSON.parse(sessionStorage.getItem(TOKEN_KEY)); } catch { token = null; }

export const signedIn = () => !!token;
export function signOut() { token = null; sessionStorage.removeItem(TOKEN_KEY); }

async function tokenRequest(params) {
  const res = await fetch(`${APS}/authentication/v2/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({ client_id: clientId(), ...params }),
  }).catch((e) => { throw new Error(`${e.message} (token)`); });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || !j.access_token) throw new Error(j.error_description || j.developerMessage || j.error || `HTTP ${res.status}`);
  token = { access: j.access_token, refresh: j.refresh_token || null, expires: Date.now() + (j.expires_in || 3600) * 1000 };
  sessionStorage.setItem(TOKEN_KEY, JSON.stringify(token));
}

/**
 * Sign in in a pop-up, so the models already open stay open. The pop-up comes back to
 * acc-callback.html, which hands the code over on a BroadcastChannel (the opener link can be cut by
 * the sign-in page's Cross-Origin-Opener-Policy). Must be called from a click (pop-up blockers).
 */
export async function signIn() {
  const id = clientId();
  if (!id) throw new Error('no client id');
  const popup = window.open('about:blank', 'vispecta-acc', 'popup,width=520,height=720');
  if (!popup) throw new Error('popup blocked');
  const { verifier, challenge } = await pkcePair();
  const state = b64url(crypto.getRandomValues(new Uint8Array(16)));
  const redirect = redirectUri();
  popup.location.href = authorizeUrl({ id, redirect, challenge, state });
  const msg = await new Promise((resolve, reject) => {
    const ch = new BroadcastChannel('vispecta-acc');
    const done = (v, err) => { ch.close(); clearInterval(timer); if (err) reject(err); else resolve(v); };
    ch.onmessage = (e) => { if (e.data?.state === state) done(e.data); };
    // closed without an answer (only readable while the opener link holds; else we wait for the channel)
    const timer = setInterval(() => { try { if (popup.closed) done(null, new Error('cancelled')); } catch { /* COOP */ } }, 800);
  });
  if (msg.error) throw new Error(msg.error_description || msg.error);
  await tokenRequest({ grant_type: 'authorization_code', code: msg.code, code_verifier: verifier, redirect_uri: redirect });
}

async function accessToken() {
  if (!token) throw new Error('signed out');
  if (Date.now() > token.expires - 60e3) {
    if (!token.refresh) { signOut(); throw new Error('signed out'); }
    try { await tokenRequest({ grant_type: 'refresh_token', refresh_token: token.refresh, scope: SCOPE }); } catch (e) { signOut(); throw e; }
  }
  return token.access;
}

// ------------------------------------------------------------------ Data Management API

async function get(path) {
  const res = await fetch(path.startsWith('http') ? path : `${APS}${path}`, { headers: { Authorization: `Bearer ${await accessToken()}` } });
  if (res.status === 401) signOut();
  if (!res.ok) {
    const j = await res.json().catch(() => ({}));
    const e = new Error(j.errors?.[0]?.detail || j.reason || j.developerMessage || `HTTP ${res.status}`);
    e.status = res.status;
    throw e;
  }
  return res.json();
}

/** All pages of a JSON:API list (follows links.next). */
async function list(path) {
  const data = [], included = [];
  for (let url = path; url;) {
    const j = await get(url);
    data.push(...(j.data || []));
    included.push(...(j.included || []));
    url = j.links?.next?.href || null;
  }
  return { data, included };
}

const name = (d) => d.attributes?.displayName || d.attributes?.name || d.id;
const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true });

export async function hubs() {
  return (await list('/project/v1/hubs')).data.map((d) => ({ id: d.id, name: name(d) })).sort(byName);
}
export async function projects(hubId) {
  return (await list(`/project/v1/hubs/${encodeURIComponent(hubId)}/projects`)).data.map((d) => ({ id: d.id, name: name(d) })).sort(byName);
}
export async function topFolders(hubId, projectId) {
  return (await list(`/project/v1/hubs/${encodeURIComponent(hubId)}/projects/${encodeURIComponent(projectId)}/topFolders`)).data
    .filter((d) => !d.attributes?.hidden).map((d) => ({ id: d.id, name: name(d), folder: true })).sort(byName);
}

/** A version as the dialog uses it. */
export const version = (v) => ({
  id: v.id,
  number: v.attributes?.versionNumber ?? null,
  name: v.attributes?.displayName || v.attributes?.name || '',
  date: v.attributes?.lastModifiedTime || v.attributes?.createTime || '',
  size: v.attributes?.storageSize ?? null,
  storage: v.relationships?.storage?.data?.id || null,
});

/** Sub folders first, then files with their latest version (from `included`). */
export async function folderContents(projectId, folderId) {
  const { data, included } = await list(`/data/v1/projects/${encodeURIComponent(projectId)}/folders/${encodeURIComponent(folderId)}/contents`);
  const tips = new Map(included.filter((d) => d.type === 'versions').map((v) => [v.id, v]));
  const folders = data.filter((d) => d.type === 'folders' && !d.attributes?.hidden).map((d) => ({ id: d.id, name: name(d), folder: true })).sort(byName);
  const items = data.filter((d) => d.type === 'items' && !d.attributes?.hidden).map((d) => {
    const tip = tips.get(d.relationships?.tip?.data?.id);
    return { id: d.id, name: name(d), tip: tip ? version(tip) : null };
  }).sort(byName);
  return [...folders, ...items];
}

export async function versions(projectId, itemId) {
  return (await list(`/data/v1/projects/${encodeURIComponent(projectId)}/items/${encodeURIComponent(itemId)}/versions`)).data.map(version)
    .sort((a, b) => (b.number ?? 0) - (a.number ?? 0));
}

/** "urn:adsk.objects:os.object:wip.dm.prod/abc.ifc" -> { bucket: 'wip.dm.prod', object: 'abc.ifc' } */
export function parseStorage(urn) {
  const m = /^urn:adsk\.objects:os\.object:([^/]+)\/(.+)$/.exec(urn || '');
  return m ? { bucket: m[1], object: m[2] } : null;
}

/** Downloads a version's file into the browser: a signed URL from OSS, then the file from storage. */
export async function download(ver, onProgress = () => {}) {
  const s = parseStorage(ver.storage);
  if (!s) throw new Error('no storage');
  const { url } = await get(`/oss/v2/buckets/${encodeURIComponent(s.bucket)}/objects/${encodeURIComponent(s.object)}/signeds3download`);
  // signed: no Authorization header. The host is named in errors (CORS shows up as "Failed to fetch").
  const host = new URL(url).host;
  const res = await fetch(url).catch((e) => { throw new Error(`${e.message} (${host})`); });
  if (!res.ok) throw new Error(`HTTP ${res.status} (${host})`);
  const total = +res.headers.get('content-length') || ver.size || 0;
  if (!res.body || !total) return new Uint8Array(await res.arrayBuffer());
  const reader = res.body.getReader(), parts = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    got += value.length;
    onProgress(Math.min(1, got / total));
  }
  return new Blob(parts);
}
