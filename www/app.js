// UNIVERS v1.0.4 — feed vètikal (pase dwèt monte/desann), pòs videyo/foto/tèks,
// like, kòmantè, follow, pwofil, live kamera/galri ak relè imaj+son.
'use strict';
const APP_VERSION = '1.0.4';
const DEFAULT_SERVER_URL = 'https://univers-server.onrender.com';
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = {
  get(k, d) { try { const v = localStorage.getItem('univers_' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('univers_' + k, JSON.stringify(v)); } catch {} },
  del(k) { try { localStorage.removeItem('univers_' + k); } catch {} }
};
let serverUrl = store.get('server', DEFAULT_SERVER_URL).replace(/\/$/, '');
let token = store.get('token', null);
let me = store.get('me', null);
let ws = null, wsRetry = null;
let feedPosts = [], feedCursor = null, feedLoading = false, soundOn = false, feedTab = 'pour-toi';

function toast(msg, ms = 3200) {
  const t = $('toast'); t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.add('hidden'), ms);
}
async function api(path, opts = {}) {
  let r;
  try {
    r = await fetch(serverUrl + path, {
      method: opts.method || 'GET',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: opts.body ? JSON.stringify(opts.body) : undefined
    });
  } catch {
    // Pa gen entènèt / sèvè a ap reveye : sesyon an rete, pa janm dekonekte.
    const e = new Error('Pa gen koneksyon kounye a. Sesyon ou rete konekte.'); e.offline = true; throw e;
  }
  let data = {}; try { data = await r.json(); } catch {}
  // Dekonekte sèlman si sèvè a konfime token an pa valab ankò (logout/efase kont).
  if (r.status === 401 && token && data.errorCode === 'session_invalid') { logout(false); toast('Sesyon an fini. Konekte ankò.'); }
  if (!r.ok) { const e = new Error(data.error || ('Erè ' + r.status)); e.errorCode = data.errorCode; e.status = r.status; throw e; }
  return data;
}
function avatarHtml(user, cls = '') {
  if (user && user.avatar) return `<img class="avatar ${cls}" src="${user.avatar}" alt="">`;
  const initial = esc(((user && user.name) || 'U').trim().charAt(0).toUpperCase() || 'U');
  return `<div class="avatar ${cls}">${initial}</div>`;
}
// Ekran rete eveye pandan w sou app la
let wakeLock = null;
async function keepAwake() {
  try { if ('wakeLock' in navigator && document.visibilityState === 'visible') wakeLock = await navigator.wakeLock.request('screen'); } catch {}
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { keepAwake(); if (token && (!ws || ws.readyState > 1)) connectWs(); } });

// ---------------- AUTH ----------------
let authMode = 'login'; // login pa defaut, enskripsyon sou tap eksplisit
function setAuthMode(mode) {
  authMode = mode;
  $('auth-name-wrap').classList.toggle('hidden', mode !== 'register');
  $('auth-submit').textContent = mode === 'register' ? 'Kreye kont mwen' : 'Konekte';
  $('auth-toggle').textContent = mode === 'register' ? 'Mwen gen kont deja — Konekte' : 'Mwen poko gen kont — Kreye kont';
}
$('auth-toggle').onclick = () => setAuthMode(authMode === 'register' ? 'login' : 'register');
function showCodeStep() { $('auth-form').classList.add('hidden'); $('auth-code').classList.remove('hidden'); $('auth-code-input').focus(); }
function showAuthForm() { $('auth-code').classList.add('hidden'); $('auth-form').classList.remove('hidden'); }
$('auth-back').onclick = showAuthForm;
async function requestCode(resend) {
  const phone = $('auth-phone').value.trim(), email = $('auth-email').value.trim(), name = $('auth-name').value.trim();
  if (!phone || !email || (authMode === 'register' && !name)) return toast('Ranpli tout chan yo.');
  // Sove eta a : si w soti al pran kòd la nan email, ekran an rete sou kòd la
  store.set('pending_auth', { mode: authMode, phone, email, name });
  try {
    const d = await api(authMode === 'register' ? '/register' : '/login', { method: 'POST', body: { phone, email, name, resendCode: !!resend } });
    toast(d.message || 'Kòd la voye sou email ou. Tcheke Spam tou.');
    showCodeStep();
  } catch (e) { toast(e.message); if (e.errorCode === 'phone_exists' || e.errorCode === 'email_exists' || e.errorCode === 'account_exists') setAuthMode('login'); }
}
$('auth-submit').onclick = () => requestCode(false);
$('auth-resend').onclick = () => requestCode(true);
$('auth-verify').onclick = async () => {
  const pending = store.get('pending_auth', null);
  const phone = (pending && pending.phone) || $('auth-phone').value.trim();
  const code = $('auth-code-input').value.trim();
  if (code.length !== 6) return toast('Ekri kòd 6 chif la.');
  try {
    const d = await api((pending && pending.mode === 'register' ? '/register/verify' : '/login/verify'), { method: 'POST', body: { phone, code } });
    token = d.token; me = d.me;
    store.set('token', token); store.set('me', me); store.set('token_refreshed_at', Date.now()); store.del('pending_auth');
    enterApp();
  } catch (e) { toast(e.message); }
};
async function logout(notify = true, serverToo = true) {
  if (serverToo && token) { try { await api('/logout', { method: 'POST', body: {} }); } catch {} }
  token = null; me = null; store.del('token'); store.del('me'); store.del('token_refreshed_at');
  if (ws) { try { ws.close(); } catch {} ws = null; }
  navHistory = []; if (typeof closeCreateCamera === 'function') closeCreateCamera(); openSheets.slice().forEach(id => setSheet(id, false));
  $('live-screen').classList.add('hidden'); $('live-screen').classList.remove('minimized');
  $('screen-app').classList.add('hidden'); $('screen-auth').classList.remove('hidden');
  setAuthMode('login'); showAuthForm();
  if (notify) toast('Ou dekonekte.');
}

// ---------------- NAVIGASYON (yon sèl ekran alafwa) ----------------
let currentPage = 'feed';
let navHistory = []; // istwa onglè/paj pou bouton retou telefòn nan
let currentProfilePhone = null;
const openSheets = []; // pile sheet ki louvri (dènye a anlè)
function setSheet(id, open) {
  $(id).classList.toggle('hidden', !open);
  const i = openSheets.indexOf(id); if (i >= 0) openSheets.splice(i, 1);
  if (open) openSheets.push(id);
}
function pushNavHistory(entry) {
  const last = navHistory[navHistory.length - 1];
  if (last && last.page === entry.page && last.phone === entry.phone) return;
  navHistory.push(entry);
  if (navHistory.length > 20) navHistory.shift();
}
function showPage(page, fromBack) {
  if (!fromBack && page !== currentPage) pushNavHistory({ page: currentPage, phone: currentProfilePhone });
  currentPage = page;
  for (const id of ['feed', 'discover', 'live-page', 'messages', 'profile']) $(id).classList.add('hidden');
  $('topbar').classList.toggle('hidden', page !== 'feed');
  $('feed-empty').classList.add('hidden');
  document.querySelectorAll('#bottomnav button').forEach(b => b.classList.toggle('active', b.dataset.nav === page));
  if (page === 'feed') { $('feed').classList.remove('hidden'); if (!feedPosts.length) $('feed-empty').classList.remove('hidden'); playVisibleVideo(); }
  else { pauseAllVideos(); $(page === 'live' ? 'live-page' : page).classList.remove('hidden'); }
  if (page === 'discover') loadDiscover();
  if (page === 'live') loadLives();
  if (page === 'profile') { currentProfilePhone = me && me.phone; loadProfile(currentProfilePhone); }
  if (page === 'messages') { const b=$('messages-badge'); b.classList.add('hidden'); }
}
document.querySelectorAll('#bottomnav button').forEach(b => b.onclick = () => {
  if (b.dataset.nav === 'create') openCreate(); else showPage(b.dataset.nav);
});
document.querySelectorAll('[data-feed-tab]').forEach(b => b.onclick = () => {
  feedTab = b.dataset.feedTab;
  document.querySelectorAll('[data-feed-tab]').forEach(x => x.classList.toggle('active', x === b));
  showPage('feed'); loadFeed(true);
});
$('btn-search').onclick = () => { showPage('discover'); setTimeout(() => $('discover-search').focus(), 50); };
$('btn-live-top').onclick = () => showPage('live');
$('messages-amis').onclick = () => showPage('discover');

// ---------------- FEED ----------------
function postHtml(p) {
  const a = p.author || {};
  let media = '';
  if (p.type === 'video') media = `<video src="${p.media}" loop playsinline muted preload="metadata"></video>`;
  else if (p.type === 'photo') media = `<img class="media" src="${p.media}" alt="">`;
  else media = `<div class="text-post">${esc(p.text)}</div>`;
  const followBtn = a.isMe ? '' : `<div class="follow-plus" data-follow="${esc(a.phone)}">${a.isFollowing ? '✓' : '+'}</div>`;
  const liveRing = a.live ? `<span class="live-ring-label">LIVE</span>` : '';
  const music = p.type === 'video' ? (p.text || 'Son orijinal · UNIVERS') : 'UNIVERS';
  return `<article class="post" data-post="${p.id}">
    ${media}<div class="shade"></div><div class="top-shade"></div>
    <div class="meta">
      <div class="author" data-profile="${esc(a.phone)}">${esc(a.name || 'UNIVERS')}</div>
      ${p.type !== 'text' && p.text ? `<div class="caption">${esc(p.text)}</div>` : ''}
      <div class="music-line"><span>♪</span><span class="music-text">${esc(music)}</span></div>
    </div>
    <div class="rail">
      <div class="avatar-wrap ${a.live ? 'is-live' : ''}" data-profile="${esc(a.phone)}">${avatarHtml(a)}${liveRing}${followBtn}</div>
      <button data-like="${p.id}" aria-label="Like"><span class="ic heart ${p.likedByMe ? 'liked' : ''}"><svg viewBox="0 0 24 24"><path d="M12 20.5S3 15.5 3 9.3A4.8 4.8 0 0 1 12 6a4.8 4.8 0 0 1 9 3.3c0 6.2-9 11.2-9 11.2z"/></svg></span><span data-like-count="${p.id}">${p.likes}</span></button>
      <button data-comments="${p.id}" aria-label="Commentaires"><span class="ic"><svg viewBox="0 0 24 24"><path d="M21 12a8 8 0 0 1-8 8H4l2-3a8 8 0 1 1 15-5z"/><circle cx="8.5" cy="12" r="1.1"/><circle cx="12" cy="12" r="1.1"/><circle cx="15.5" cy="12" r="1.1"/></svg></span><span data-comment-count="${p.id}">${p.comments}</span></button>
      <button data-bookmark="${p.id}" aria-label="Enregistrer"><span class="ic bookmark ${p.savedByMe ? 'saved' : ''}"><svg viewBox="0 0 24 24"><path d="M6 3h12v18l-6-4.5L6 21z"/></svg></span><span data-save-count="${p.id}">${p.saves || 0}</span></button>
      <button data-share="${p.id}" aria-label="Partager"><span class="ic share"><svg viewBox="0 0 24 24"><path d="M13 5l7 6-7 6v-4C7 13 4.5 15 3 19c0-7 3.5-11 10-11z"/></svg></span><span class="rail-label">Partager</span></button>
      <div class="music-disc" data-profile="${esc(a.phone)}">${a.avatar ? `<img src="${a.avatar}" alt="">` : `<img src="logo.png" alt="">`}</div>
    </div>
    <div class="progress-line"><span></span></div>
  </article>`;
}
async function loadFeed(reset) {
  if (feedLoading) return; feedLoading = true;
  try {
    const d = await api('/feed?tab=' + encodeURIComponent(feedTab) + (!reset && feedCursor ? '&cursor=' + feedCursor : ''));
    if (reset) { feedPosts = d.posts; $('feed').innerHTML = feedPosts.map(postHtml).join(''); }
    else {
      feedPosts = feedPosts.concat(d.posts);
      $('feed').insertAdjacentHTML('beforeend', d.posts.map(postHtml).join(''));
    }
    feedCursor = d.nextCursor;
    $('feed-empty').classList.toggle('hidden', !(currentPage === 'feed' && !feedPosts.length));
    observePosts(); playVisibleVideo();
  } catch (e) { toast(e.message); }
  feedLoading = false;
}
let postObserver = null;
function observePosts() {
  if (postObserver) postObserver.disconnect();
  postObserver = new IntersectionObserver(entries => {
    for (const en of entries) {
      const v = en.target.querySelector('video');
      if (en.isIntersecting && en.intersectionRatio > 0.6) {
        if (v && currentPage === 'feed') { v.muted = !soundOn; v.play().catch(() => {}); }
        // Chaje plis pòs lè w pre fen an
        const idx = feedPosts.findIndex(p => p.id === Number(en.target.dataset.post));
        if (idx >= feedPosts.length - 3 && feedCursor) loadFeed(false);
      } else if (v) v.pause();
    }
  }, { root: $('feed'), threshold: [0.6] });
  document.querySelectorAll('.post').forEach(el => postObserver.observe(el));
}
function pauseAllVideos() { document.querySelectorAll('.post video').forEach(v => v.pause()); }
function playVisibleVideo() {
  const feed = $('feed');
  document.querySelectorAll('.post').forEach(el => {
    const v = el.querySelector('video'); if (!v) return;
    const r = el.getBoundingClientRect();
    if (r.top > -innerHeight / 2 && r.top < innerHeight / 2) { v.muted = !soundOn; v.play().catch(() => {}); }
    else v.pause();
  });
}
// Aksyon feed (delegasyon : like, kòmantè, pataje, follow, pwofil, son)
$('feed').addEventListener('click', async e => {
  const likeBtn = e.target.closest('[data-like]');
  const commentBtn = e.target.closest('[data-comments]');
  const shareBtn = e.target.closest('[data-share]');
  const bookmarkBtn = e.target.closest('[data-bookmark]');
  const followEl = e.target.closest('[data-follow]');
  const profileEl = e.target.closest('[data-profile]');
  if (likeBtn) {
    const id = Number(likeBtn.dataset.like);
    try {
      const d = await api('/posts/' + id + '/like', { method: 'POST', body: {} });
      likeBtn.querySelector('.ic').classList.toggle('liked', d.liked);
      const c = document.querySelector(`[data-like-count="${id}"]`); if (c) c.textContent = d.likes;
      const p = feedPosts.find(x => x.id === id); if (p) { p.likedByMe = d.liked; p.likes = d.likes; }
    } catch (err) { toast(err.message); }
    return;
  }
  if (bookmarkBtn) {
    const id = Number(bookmarkBtn.dataset.bookmark);
    try {
      const d = await api('/posts/' + id + '/bookmark', { method: 'POST', body: {} });
      bookmarkBtn.querySelector('.ic').classList.toggle('saved', d.saved);
      const c = document.querySelector(`[data-save-count="${id}"]`); if (c) c.textContent = d.saves;
      const p = feedPosts.find(x => x.id === id); if (p) { p.savedByMe = d.saved; p.saves = d.saves; }
      toast(d.saved ? 'Pòs la sove 🔖' : 'Pòs la retire nan sove yo.');
    } catch (err) { toast(err.message); }
    return;
  }
  if (commentBtn) return openComments(Number(commentBtn.dataset.comments));
  if (shareBtn) {
    const text = 'Gade pòs sa a sou UNIVERS ! Telechaje app la epi swiv mwen.';
    if (navigator.share) navigator.share({ title: 'UNIVERS', text }).catch(() => {});
    else { try { await navigator.clipboard.writeText(text); toast('Tèks pataj la kopye.'); } catch { toast(text); } }
    return;
  }
  if (followEl) {
    e.stopPropagation();
    const phone = followEl.dataset.follow;
    const following = followEl.textContent === '✓';
    try {
      await api('/follow/' + encodeURIComponent(phone), { method: following ? 'DELETE' : 'POST', body: {} });
      document.querySelectorAll(`[data-follow="${CSS.escape(phone)}"]`).forEach(el => el.textContent = following ? '+' : '✓');
      toast(following ? 'Ou pa swiv moun nan ankò.' : 'Ou swiv moun nan kounye a ✅');
    } catch (err) { toast(err.message); }
    return;
  }
  if (profileEl) return loadProfile(profileEl.dataset.profile, true);
  // Tape videyo a : son on/off
  const post = e.target.closest('.post');
  if (post) {
    const v = post.querySelector('video');
    if (v) {
      soundOn = !soundOn; v.muted = !soundOn;
      
      if (v.paused) v.play().catch(() => {});
    }
  }
});

// ---------------- KÒMANTÈ ----------------
let commentPostId = null;
async function openComments(postId) {
  commentPostId = postId;
  setSheet('comments-sheet', true);
  $('comments-list').innerHTML = '<p>Ap chaje...</p>';
  try {
    const d = await api('/posts/' + postId + '/comments');
    $('comments-list').innerHTML = d.comments.length ? d.comments.map(commentHtml).join('') : '<p>Poko gen kòmantè. Ekri premye a !</p>';
  } catch (e) { toast(e.message); }
}
function commentHtml(c) {
  return `<div class="comment">${avatarHtml(c.author, 'small')}<div><div class="name">${esc(c.author ? c.author.name : 'UNIVERS')}</div><div class="txt">${esc(c.text)}</div></div></div>`;
}
$('comments-close').onclick = () => setSheet('comments-sheet', false);
async function sendComment() {
  const text = $('comment-input').value.trim(); if (!text || !commentPostId) return;
  try {
    const d = await api('/posts/' + commentPostId + '/comments', { method: 'POST', body: { text } });
    $('comment-input').value = '';
    const list = $('comments-list');
    if (list.querySelector('p')) list.innerHTML = '';
    list.insertAdjacentHTML('beforeend', commentHtml(d.comment));
    list.scrollTop = list.scrollHeight;
    const c = document.querySelector(`[data-comment-count="${commentPostId}"]`);
    if (c) c.textContent = Number(c.textContent || 0) + 1;
  } catch (e) { toast(e.message); }
}
$('comment-send').onclick = sendComment;
$('comment-input').addEventListener('keydown', e => { if (e.key === 'Enter') sendComment(); });

// ---------------- KREYE PÒS / KAMERA (bouton + tankou foto a) ----------------
let createType = 'text', createMedia = null;
function openCreatePreview(type, media, caption) {
  createType = type; createMedia = media || null;
  $('create-preview').innerHTML = !media ? '' : type === 'video'
    ? `<video src="${media}" controls playsinline></video>` : `<img src="${media}" alt="">`;
  $('create-caption').value = caption || '';
  setSheet('create-sheet', true);
  if (type === 'text') setTimeout(() => $('create-caption').focus(), 60);
}
function openCreate() { openCreateCamera(); }
$('create-cancel').onclick = () => setSheet('create-sheet', false);
$('create-text').onclick = () => openCreatePreview('text', null, $('create-caption').value);
$('create-photo').onclick = () => { createType = 'photo'; const f = $('create-file'); f.accept = 'image/*'; f.click(); };
$('create-video').onclick = () => { createType = 'video'; const f = $('create-file'); f.accept = 'video/*'; f.click(); };
function readPostFile(file, forcedType) {
  if (!file) return;
  if (file.size > 8 * 1024 * 1024) return toast('Fichye a twò gwo (maksimòm 8 MB). Chwazi yon videyo pi kout.');
  const type = forcedType || (file.type.startsWith('video') ? 'video' : 'photo');
  const reader = new FileReader();
  reader.onload = () => openCreatePreview(type, reader.result, ccCaptionText());
  reader.readAsDataURL(file);
}
$('create-file').onchange = () => { const file = $('create-file').files[0]; $('create-file').value = ''; readPostFile(file, createType); };
$('create-publish').onclick = async () => {
  const text = $('create-caption').value.trim();
  if (createType === 'text' && !text) return toast('Ekri yon tèks anvan ou poste.');
  if (createType !== 'text' && !createMedia) return toast('Chwazi yon foto oswa videyo anvan.');
  $('create-publish').disabled = true; $('create-publish').textContent = 'Ap poste...';
  try {
    await api('/posts', { method: 'POST', body: { type: createType, text, media: createMedia } });
    setSheet('create-sheet', false);
    toast('Pòs ou a pibliye ✅');
    showPage('feed'); loadFeed(true);
  } catch (e) { toast(e.message); }
  $('create-publish').disabled = false; $('create-publish').textContent = 'Poste';
};

// Ekran kamera plen : X, Ajouter un son, rail dwat, mòd, gwo bouton, LIVE/CAMÉRA/CRÉER.
// [create-camera-logic-start]
const CC_EFFECTS = {
  none: 'none', vivid: 'saturate(1.55) contrast(1.12)',
  warm: 'sepia(.38) saturate(1.35) hue-rotate(-8deg)', mono: 'grayscale(1) contrast(1.08)'
};
function ccDurationSeconds(mode) { return mode === '600' ? 600 : mode === '60' ? 60 : mode === '15' ? 15 : 0; }
function ccVideoBitrate(mode) {
  const seconds = Math.max(15, ccDurationSeconds(mode) || 15);
  // Vize ~7 MB maksimòm pou sèvè a aksepte videyo a, menm pou 10 min.
  return Math.max(28000, Math.min(2500000, Math.floor(7 * 1024 * 1024 * 8 / seconds) - 48000));
}
function ccModeType(mode) { return mode === 'photo' ? 'photo' : mode === 'text' ? 'text' : 'video'; }
// [create-camera-logic-end]
let ccStream = null, ccMode = 'photo', ccFacing = 'user', ccFlash = false;
let ccTimer = 0, ccEffect = 'none', ccQuality = 'HD', ccRecorder = null;
let ccChunks = [], ccRecordStarted = 0, ccRecordInterval = null, ccDrawRaf = null;
let ccSoundFile = null, ccSoundUrl = null, ccBusy = false, ccTextBg = 'linear-gradient(160deg,#312e81,#831843 60%,#0c4a6e)';
function ccCaptionText() {
  const parts = [$('cc-caption').value.trim()];
  if (ccSoundFile && ccMode !== 'photo' && ccMode !== 'text') parts.push('♪ ' + ccSoundFile.name.replace(/\.[^.]+$/, ''));
  return parts.filter(Boolean).join('\n');
}
async function openCreateCamera() {
  pauseAllVideos();
  setSheet('create-camera', true);
  setCcMode(ccMode);
  if (ccMode !== 'text') await startCcPreview();
}
function stopCcStream() {
  if (ccDrawRaf) cancelAnimationFrame(ccDrawRaf); ccDrawRaf = null;
  if (ccStream) ccStream.getTracks().forEach(t => t.stop());
  ccStream = null;
  const v = $('cc-preview'); v.pause(); v.srcObject = null;
}
function closeCreateCamera() {
  if (ccRecorder && ccRecorder.state !== 'inactive') { ccRecorder.onstop = null; try { ccRecorder.stop(); } catch {} }
  ccRecorder = null; clearInterval(ccRecordInterval);
  $('cc-shutter').classList.remove('recording');
  $('cc-record-bar').classList.add('hidden'); $('cc-record-time').classList.add('hidden');
  stopCcStream(); setSheet('create-camera', false);
}
async function startCcPreview() {
  $('cc-denied').classList.add('hidden');
  stopCcStream();
  const dims = ccQuality === '4K' ? { width: { ideal: 2160 }, height: { ideal: 3840 } }
    : ccQuality === 'FHD' ? { width: { ideal: 1080 }, height: { ideal: 1920 } }
    : { width: { ideal: 720 }, height: { ideal: 1280 } };
  try {
    ccStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: ccFacing, ...dims }, audio: true
    });
  } catch (e) {
    try { // kèk telefòn refize mikwo/dimansyon : eseye kamera sèlman
      ccStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: ccFacing }, audio: false });
    } catch { $('cc-denied').classList.remove('hidden'); return false; }
  }
  const v = $('cc-preview');
  v.srcObject = ccStream; v.muted = true;
  v.classList.toggle('front', ccFacing === 'user');
  v.style.filter = CC_EFFECTS[ccEffect];
  await v.play().catch(() => {});
  const track = ccStream.getVideoTracks()[0];
  const st = track && track.getSettings ? track.getSettings() : {};
  $('cc-quality-label').textContent = st.height >= 2000 ? '4K' : st.height >= 1000 ? 'FHD' : 'HD';
  if (ccFlash) applyCcTorch(true);
  return true;
}
async function applyCcTorch(on) {
  const track = ccStream && ccStream.getVideoTracks()[0];
  if (!track || !track.applyConstraints) return false;
  try { await track.applyConstraints({ advanced: [{ torch: !!on }] }); return true; } catch { return false; }
}
function setCcMode(mode) {
  ccMode = mode;
  document.querySelectorAll('[data-cc-mode]').forEach(b => b.classList.toggle('active', b.dataset.ccMode === mode));
  $('cc-text-mode').classList.toggle('hidden', mode !== 'text');
  $('cc-preview').classList.toggle('hidden', mode === 'text');
  if (mode === 'text') { stopCcStream(); setTimeout(() => $('cc-text-input').focus(), 60); }
  else if (!$('create-camera').classList.contains('hidden') && !ccStream) startCcPreview();
}
document.querySelectorAll('[data-cc-mode]').forEach(b => b.onclick = () => {
  if (ccRecorder) return toast('Kanpe anrejistreman an anvan w chanje mòd.');
  setCcMode(b.dataset.ccMode);
});
$('cc-close').onclick = closeCreateCamera;
$('cc-retry').onclick = startCcPreview;
$('cc-flip').onclick = async () => { ccFacing = ccFacing === 'user' ? 'environment' : 'user'; await startCcPreview(); };
$('cc-flash').onclick = async () => {
  ccFlash = !ccFlash; $('cc-flash').classList.toggle('on', ccFlash);
  if (ccFlash && !(await applyCcTorch(true))) toast('Flash la ap limen sou foto a (telefòn sa a pa bay torch kamera a).');
  if (!ccFlash) applyCcTorch(false);
};
$('cc-timer').onclick = () => {
  ccTimer = ccTimer === 0 ? 3 : ccTimer === 3 ? 5 : ccTimer === 5 ? 10 : 0;
  $('cc-timer-label').textContent = ccTimer ? ccTimer + 's' : '';
  $('cc-timer').classList.toggle('on', !!ccTimer);
  toast(ccTimer ? 'Minuteur : ' + ccTimer + ' segonn' : 'Minuteur koupe.');
};
$('cc-grid-btn').onclick = () => { $('cc-grid').classList.toggle('hidden'); $('cc-grid-btn').classList.toggle('on'); };
$('cc-expand').onclick = async () => {
  const v = $('cc-preview'); v.classList.toggle('contain');
  try { if (document.fullscreenElement) await document.exitFullscreen(); else await $('create-camera').requestFullscreen(); } catch {}
};
$('cc-effects-btn').onclick = () => toast('Chwazi yon efè nan sèk yo anba adwat la.');
document.querySelectorAll('[data-cc-effect]').forEach(b => b.onclick = () => {
  ccEffect = b.dataset.ccEffect;
  document.querySelectorAll('[data-cc-effect]').forEach(x => x.classList.toggle('active', x === b));
  $('cc-preview').style.filter = CC_EFFECTS[ccEffect];
});
$('cc-captions-btn').onclick = () => {
  $('cc-caption-wrap').classList.toggle('hidden');
  $('cc-captions-btn').classList.toggle('on');
  if (!$('cc-caption-wrap').classList.contains('hidden')) $('cc-caption').focus();
};
$('cc-add-sound').onclick = () => $('cc-sound-file').click();
$('cc-sound-file').onchange = () => {
  const f = $('cc-sound-file').files[0]; $('cc-sound-file').value = '';
  if (!f) return;
  if (f.size > 12 * 1024 * 1024) return toast('Son an twò gwo (maksimòm 12 MB).');
  ccSoundFile = f;
  if (ccSoundUrl) URL.revokeObjectURL(ccSoundUrl);
  ccSoundUrl = URL.createObjectURL(f);
  $('cc-sound-label').textContent = '♪ ' + f.name;
  toast('Son an ajoute. Li ap melanje nan videyo w anrejistre a.');
};
$('cc-gallery').onclick = () => $('cc-gallery-file').click();
$('cc-denied-gallery').onclick = () => $('cc-gallery-file').click();
$('cc-gallery-file').onchange = () => {
  const f = $('cc-gallery-file').files[0]; $('cc-gallery-file').value = '';
  if (!f) return;
  const caption = ccCaptionText();
  closeCreateCamera();
  readPostFile(f);
  setTimeout(() => { if (caption && !$('create-caption').value) $('create-caption').value = caption; }, 80);
};
$('cc-quality').onclick = async () => {
  ccQuality = ccQuality === 'HD' ? 'FHD' : ccQuality === 'FHD' ? '4K' : 'HD';
  $('cc-quality-label').textContent = ccQuality;
  toast('Kalite kamera : ' + ccQuality + ' (selon kamera telefòn ou a)');
  if (ccMode !== 'text') await startCcPreview();
};
document.querySelectorAll('[data-cc-bg]').forEach(b => b.onclick = () => {
  ccTextBg = b.dataset.ccBg;
  document.querySelectorAll('[data-cc-bg]').forEach(x => x.classList.toggle('active', x === b));
  $('cc-text-mode').style.background = ccTextBg;
});
document.querySelectorAll('[data-cc-tab]').forEach(b => b.onclick = async () => {
  const tab = b.dataset.ccTab;
  if (tab === 'camera') return setCcMode(ccMode === 'text' ? 'photo' : ccMode);
  closeCreateCamera();
  if (tab === 'live') {
    showPage('live');
    if (await livePermissionsGranted()) startLive('camera');
    else { pendingLiveAfterPermission = true; showLivePermissionSheet(false); }
  } else { // CRÉER : modèl tèks / galri
    openCreatePreview('text', null, '');
  }
});
async function ccCountdown() {
  if (!ccTimer) return;
  const box = $('cc-countdown'); box.classList.remove('hidden');
  for (let n = ccTimer; n > 0; n--) {
    box.textContent = n;
    await new Promise(r => setTimeout(r, 1000));
    if ($('create-camera').classList.contains('hidden')) break;
  }
  box.classList.add('hidden');
}
function drawCcFrame(ctx, w, h) {
  const v = $('cc-preview');
  if (!v.videoWidth) return false;
  const scale = Math.max(w / v.videoWidth, h / v.videoHeight);
  const dw = v.videoWidth * scale, dh = v.videoHeight * scale;
  ctx.save();
  ctx.filter = CC_EFFECTS[ccEffect];
  if (ccFacing === 'user') { ctx.translate(w, 0); ctx.scale(-1, 1); }
  ctx.drawImage(v, (w - dw) / 2, (h - dh) / 2, dw, dh);
  ctx.restore();
  const caption = $('cc-caption').value.trim();
  if (caption) {
    ctx.font = '700 ' + Math.round(w * 0.045) + 'px system-ui,sans-serif';
    ctx.textAlign = 'center';
    const tw = Math.min(w - 40, ctx.measureText(caption).width + 36);
    ctx.fillStyle = 'rgba(0,0,0,.55)';
    ctx.beginPath(); ctx.roundRect((w - tw) / 2, h - 150, tw, 58, 16); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.fillText(caption, w / 2, h - 112, w - 70);
  }
  return true;
}
async function captureCcPhoto() {
  if (!ccStream && !(await startCcPreview())) return;
  if (ccFlash) { $('cc-flash-overlay').style.opacity = '1'; setTimeout(() => $('cc-flash-overlay').style.opacity = '0', 180); }
  const canvas = document.createElement('canvas'); canvas.width = 1080; canvas.height = 1920;
  if (!drawCcFrame(canvas.getContext('2d'), 1080, 1920)) return toast('Kamera a poko pare. Reeseye.');
  const media = canvas.toDataURL('image/jpeg', 0.86);
  const caption = ccCaptionText();
  closeCreateCamera();
  openCreatePreview('photo', media, caption);
}
async function startCcRecording() {
  if (!ccStream && !(await startCcPreview())) return;
  if (!window.MediaRecorder) return toast('Telefòn sa a pa ka anrejistre videyo nan app la. Chwazi videyo nan galri a.');
  const canvas = document.createElement('canvas'); canvas.width = 720; canvas.height = 1280;
  const ctx = canvas.getContext('2d');
  const draw = () => { if (ccRecorder && ccRecorder.state !== 'inactive') { drawCcFrame(ctx, 720, 1280); ccDrawRaf = requestAnimationFrame(draw); } };
  const out = canvas.captureStream(30);
  // Son : mikwo + son ajoute a melanje ansanm si genyen
  let audioCtx = null, soundEl = null;
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    audioCtx = new AC();
    const dest = audioCtx.createMediaStreamDestination();
    if (ccStream.getAudioTracks().length) audioCtx.createMediaStreamSource(ccStream).connect(dest);
    if (ccSoundUrl) {
      soundEl = new Audio(ccSoundUrl); soundEl.loop = true;
      audioCtx.createMediaElementSource(soundEl).connect(dest);
      soundEl.play().catch(() => {});
    }
    dest.stream.getAudioTracks().forEach(t => out.addTrack(t));
  } catch { ccStream.getAudioTracks().forEach(t => out.addTrack(t)); }
  const mime = ['video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm']
    .find(m => MediaRecorder.isTypeSupported(m)) || '';
  ccChunks = [];
  ccRecorder = new MediaRecorder(out, { ...(mime ? { mimeType: mime } : {}), videoBitsPerSecond: ccVideoBitrate(ccMode), audioBitsPerSecond: 48000 });
  ccRecorder._audioCtx = audioCtx; ccRecorder._soundEl = soundEl; ccRecorder._mime = mime || 'video/webm';
  ccRecorder.ondataavailable = e => { if (e.data && e.data.size) ccChunks.push(e.data); };
  ccRecorder.onstop = () => {
    clearInterval(ccRecordInterval);
    if (ccDrawRaf) cancelAnimationFrame(ccDrawRaf);
    if (soundEl) soundEl.pause();
    if (audioCtx) audioCtx.close().catch(() => {});
    $('cc-shutter').classList.remove('recording');
    $('cc-record-bar').classList.add('hidden'); $('cc-record-time').classList.add('hidden');
    const blob = new Blob(ccChunks, { type: ccRecorder._mime });
    ccRecorder = null;
    if (blob.size > 8 * 1024 * 1024) return toast('Videyo a twò gwo pou poste (maksimòm 8 MB). Anrejistre pi kout.');
    const reader = new FileReader();
    reader.onload = () => { const caption = ccCaptionText(); closeCreateCamera(); openCreatePreview('video', reader.result, caption); };
    reader.readAsDataURL(blob);
  };
  ccRecorder.start(500);
  draw();
  ccRecordStarted = Date.now();
  $('cc-shutter').classList.add('recording');
  $('cc-record-bar').classList.remove('hidden'); $('cc-record-time').classList.remove('hidden');
  const max = ccDurationSeconds(ccMode);
  ccRecordInterval = setInterval(() => {
    const elapsed = (Date.now() - ccRecordStarted) / 1000;
    $('cc-record-progress').style.width = Math.min(100, elapsed / max * 100) + '%';
    $('cc-record-time').textContent = '● ' + String(Math.floor(elapsed / 60)).padStart(2, '0') + ':' + String(Math.floor(elapsed % 60)).padStart(2, '0');
    if (elapsed >= max) stopCcRecording();
  }, 200);
}
function stopCcRecording() { if (ccRecorder && ccRecorder.state !== 'inactive') ccRecorder.stop(); }
$('cc-shutter').onclick = async () => {
  if (ccBusy) return;
  if (ccRecorder) return stopCcRecording();
  ccBusy = true;
  try {
    await ccCountdown();
    if ($('create-camera').classList.contains('hidden')) return;
    if (ccMode === 'photo') await captureCcPhoto();
    else if (ccMode === 'text') {
      const text = $('cc-text-input').value.trim();
      if (!text) return toast('Ekri tèks ou a anvan.');
      closeCreateCamera(); openCreatePreview('text', null, text);
    } else await startCcRecording();
  } finally { ccBusy = false; }
};


// ---------------- DEKOUVRI / PWOFIL ----------------
async function loadDiscover() {
  const q = $('discover-search').value.trim();
  try {
    const d = await api('/discover' + (q ? '?q=' + encodeURIComponent(q) : ''));
    $('discover-list').innerHTML = d.users.map(u => `
      <div class="user-row" data-user="${esc(u.phone)}">${avatarHtml(u, 'small')}
        <div class="grow"><div class="name">${esc(u.name)} ${u.live ? '🔴' : ''}</div>
        <div class="sub">${u.followers} abòne · ${u.posts} pòs</div></div>
        ${u.isMe ? '' : `<button class="btn ${u.isFollowing ? '' : 'primary'}" data-follow-btn="${esc(u.phone)}">${u.isFollowing ? 'Swiv ✓' : 'Swiv'}</button>`}
      </div>`).join('') || '<p>Pa gen moun.</p>';
  } catch (e) { toast(e.message); }
}
let discoverTimer = null;
$('discover-search').addEventListener('input', () => { clearTimeout(discoverTimer); discoverTimer = setTimeout(loadDiscover, 350); });
$('discover-list').addEventListener('click', async e => {
  const btn = e.target.closest('[data-follow-btn]');
  if (btn) {
    e.stopPropagation();
    const following = btn.textContent.includes('✓');
    try { await api('/follow/' + encodeURIComponent(btn.dataset.followBtn), { method: following ? 'DELETE' : 'POST', body: {} }); loadDiscover(); }
    catch (err) { toast(err.message); }
    return;
  }
  const row = e.target.closest('[data-user]');
  if (row) loadProfile(row.dataset.user, true);
});
async function loadProfile(phone, switchPage, fromBack) {
  if (!phone) return;
  if (switchPage) {
    if (!fromBack && (currentPage !== 'profile' || currentProfilePhone !== phone)) pushNavHistory({ page: currentPage, phone: currentProfilePhone });
    currentPage = 'profile'; currentProfilePhone = phone; pauseAllVideos();
    for (const id of ['feed', 'discover', 'live-page', 'messages']) $(id).classList.add('hidden'); $('topbar').classList.add('hidden');
    $('feed-empty').classList.add('hidden'); $('profile').classList.remove('hidden');
    document.querySelectorAll('#bottomnav button').forEach(b => b.classList.toggle('active', b.dataset.nav === 'profile'));
  }
  $('profile').innerHTML = '<p>Ap chaje...</p>';
  try {
    const d = await api('/users/' + encodeURIComponent(phone) + '/posts');
    const u = d.user;
    $('profile').innerHTML = `
      <div class="profile-head">${avatarHtml(u)}
        <h2>${esc(u.name)}</h2>
        <p>${esc(u.bio || '')}</p>
        <div class="stats">
          <div><b>${u.following}</b><span>Ap swiv</span></div>
          <div><b>${u.followers}</b><span>Abòne</span></div>
          <div><b>${u.posts}</b><span>Pòs</span></div>
        </div>
        ${u.live ? `<button class="btn danger" data-join-live="${u.live.id}">🔴 Antre nan live la</button>` : ''}
        ${u.isMe
          ? `<div class="row"><button class="btn" id="edit-profile">✏️ Modifye pwofil</button><button class="btn" id="profile-settings">⚙️ Paramèt</button></div>
             <div id="edit-box" class="hidden card">
               <label>Non<input id="edit-name" value="${esc(u.name)}"></label>
               <label>Bio<textarea id="edit-bio" rows="2">${esc(u.bio || '')}</textarea></label>
               <button class="btn" id="edit-avatar">🖼️ Chanje foto pwofil</button>
               <input id="edit-avatar-file" type="file" accept="image/*" class="hidden">
               <button class="btn primary big" id="edit-save">Sove</button>
             </div>`
          : `<button class="btn ${u.isFollowing ? '' : 'primary'} big" id="profile-follow">${u.isFollowing ? 'Swiv ✓' : 'Swiv'}</button>`}
      </div>
      <div class="grid">${d.posts.map(p => `
        <div class="cell" data-grid-post="${p.id}">
          ${p.type === 'photo' ? `<img src="${p.media}" alt="">` : p.type === 'video' ? `<video src="${p.media}" muted playsinline preload="metadata"></video>` : `<div class="t">${esc(p.text.slice(0, 80))}</div>`}
        </div>`).join('') || '<p style="grid-column:1/-1;text-align:center">Poko gen pòs.</p>'}
      </div>`;
    const followBtn = $('profile-follow');
    if (followBtn) followBtn.onclick = async () => {
      try { await api('/follow/' + encodeURIComponent(phone), { method: u.isFollowing ? 'DELETE' : 'POST', body: {} }); loadProfile(phone); }
      catch (e) { toast(e.message); }
    };
    const joinBtn = document.querySelector('[data-join-live]');
    if (joinBtn) joinBtn.onclick = () => joinLive(Number(joinBtn.dataset.joinLive), u.name);
    if (u.isMe) {
      $('profile-settings').onclick = openSettings;
      $('edit-profile').onclick = () => $('edit-box').classList.toggle('hidden');
      let newAvatar;
      $('edit-avatar').onclick = () => $('edit-avatar-file').click();
      $('edit-avatar-file').onchange = () => {
        const f = $('edit-avatar-file').files[0]; if (!f) return;
        const img = new Image();
        img.onload = () => {
          const c = document.createElement('canvas'); const s = Math.min(256, img.width);
          c.width = s; c.height = Math.round(img.height * s / img.width);
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          newAvatar = c.toDataURL('image/jpeg', 0.8); toast('Foto a pare. Peze Sove.');
        };
        img.src = URL.createObjectURL(f);
      };
      $('edit-save').onclick = async () => {
        try {
          const r = await api('/profile', { method: 'POST', body: { name: $('edit-name').value, bio: $('edit-bio').value, ...(newAvatar !== undefined ? { avatar: newAvatar } : {}) } });
          me = r.me; store.set('me', me); toast('Pwofil la sove ✅'); loadProfile(phone);
        } catch (e) { toast(e.message); }
      };
    }
    document.querySelectorAll('[data-grid-post]').forEach(cell => cell.onclick = () => {
      showPage('feed');
      const el = document.querySelector(`.post[data-post="${cell.dataset.gridPost}"]`);
      if (el) el.scrollIntoView(); else loadFeed(true);
    });
  } catch (e) { toast(e.message); }
}

// ---------------- LIVE ----------------
let liveState = null; // {id, role:'host'|'viewer', stream, raf, audioCtx, seq}
async function loadLives() {
  try {
    const d = await api('/live/active');
    $('live-list').innerHTML = d.lives.length ? d.lives.map(l => `
      <div class="live-row" data-live="${l.id}">${avatarHtml(l.host, 'small')}
        <div class="grow" style="flex:1"><b>🔴 ${esc(l.host ? l.host.name : 'UNIVERS')}</b>
        <div class="sub" style="color:#a5a5c8;font-size:13px">${esc(l.title || 'Live')} · 👁 ${l.viewers}</div></div>
        <button class="btn danger">Gade</button>
      </div>`).join('') : '<p>Pa gen live kounye a. Kòmanse pa w la !</p>';
    document.querySelectorAll('[data-live]').forEach(el => el.onclick = () => joinLive(Number(el.dataset.live)));
    const banner = $('live-banner');
    if (d.lives.length) { banner.textContent = d.lives.length; banner.classList.remove('hidden'); banner.onclick = () => showPage('live'); }
    else banner.classList.add('hidden');
  } catch (e) { toast(e.message); }
}
// ---- Pèmisyon live : kamera + mikwo, mande klèman anvan live la ----
let pendingLiveAfterPermission = false;
async function livePermissionsGranted() {
  try {
    if (!navigator.permissions || !navigator.permissions.query) return false;
    const [cam, mic] = await Promise.all([
      navigator.permissions.query({ name: 'camera' }),
      navigator.permissions.query({ name: 'microphone' })
    ]);
    return cam.state === 'granted' && mic.state === 'granted';
  } catch { return false; }
}
function showLivePermissionSheet(denied) {
  $('live-permission-denied').classList.toggle('hidden', !denied);
  $('live-permission-allow').textContent = denied ? '🔄 Reeseye bay pèmisyon' : '✅ Bay pèmisyon kamera + mikwo';
  setSheet('live-permission-sheet', true);
}
async function requestLiveStream() {
  // Apèl sa a deklanche bwat pèmisyon Android la (kamera + mikwo).
  return navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 360 } }, audio: true });
}
$('live-permission-cancel').onclick = () => { pendingLiveAfterPermission = false; setSheet('live-permission-sheet', false); };
$('live-permission-allow').onclick = async () => {
  $('live-permission-allow').disabled = true;
  try {
    const stream = await requestLiveStream();
    setSheet('live-permission-sheet', false);
    if (pendingLiveAfterPermission) { pendingLiveAfterPermission = false; startLive('camera', null, stream); }
    else { stream.getTracks().forEach(t => t.stop()); toast('✅ Pèmisyon kamera + mikwo bay. Ou ka fè live kounye a.'); }
  } catch (e) {
    if (e && (e.name === 'NotAllowedError' || e.name === 'SecurityError')) showLivePermissionSheet(true);
    else if (e && (e.name === 'NotFoundError' || e.name === 'OverconstrainedError')) { setSheet('live-permission-sheet', false); toast('Pa jwenn kamera/mikwo sou telefòn sa a.'); }
    else toast('Pa ka louvri kamera a. ' + ((e && e.message) || ''));
  }
  $('live-permission-allow').disabled = false;
};
$('live-start-camera').onclick = async () => {
  if (await livePermissionsGranted()) return startLive('camera');
  pendingLiveAfterPermission = true;
  showLivePermissionSheet(false);
};
$('live-start-gallery').onclick = () => $('live-gallery-file').click();
$('live-gallery-file').onchange = () => { const f = $('live-gallery-file').files[0]; $('live-gallery-file').value = ''; if (f) startLive('gallery', f); };

async function startLive(source, file, grantedStream) {
  try {
    let stream = grantedStream || null;
    const video = $('live-video');
    if (source === 'camera') {
      if (!stream) stream = await requestLiveStream();
      video.srcObject = stream; video.muted = true;
    } else {
      video.src = URL.createObjectURL(file); video.loop = true; video.muted = false;
      await video.play();
      stream = video.captureStream ? video.captureStream() : null;
      if (!stream) return toast('Telefòn sa a pa ka fè live ak videyo galri.');
    }
    const d = await api('/live/start', { method: 'POST', body: { title: $('live-title').value.trim(), source } });
    liveState = { id: d.live.id, role: 'host', stream, seq: 0, source };
    openLiveScreen(me ? me.name : 'Ou', true);
    startRelay(stream, video);
    toast('🔴 Live ou a kòmanse !');
  } catch (e) {
    if (e && (e.name === 'NotAllowedError' || e.name === 'SecurityError')) { pendingLiveAfterPermission = source === 'camera'; showLivePermissionSheet(true); }
    else toast(e.message || 'Pa ka kòmanse live la.');
  }
}
// Relè imaj (JPEG) + son (PCM 16kHz) bay sèvè a — menm modèl ak NEVIATALK 2.15
function startRelay(stream, videoEl) {
  const canvas = document.createElement('canvas'); canvas.width = 640; canvas.height = 360;
  const ctx = canvas.getContext('2d');
  let last = 0;
  const draw = ts => {
    if (!liveState || liveState.role !== 'host') return;
    if (ts - last > 160) { // ~6 imaj/segonn, lejè
      last = ts;
      if (videoEl.readyState >= 2 && videoEl.videoWidth) {
        const vw = videoEl.videoWidth, vh = videoEl.videoHeight, scale = Math.max(640 / vw, 360 / vh);
        ctx.drawImage(videoEl, (640 - vw * scale) / 2, (360 - vh * scale) / 2, vw * scale, vh * scale);
        const data = canvas.toDataURL('image/jpeg', 0.55).split(',')[1];
        sendLive('live-frame', data);
      }
    }
    liveState.raf = requestAnimationFrame(draw);
  };
  liveState.raf = requestAnimationFrame(draw);
  // Son : PCM 16kHz mono, moso 100ms
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    const audioCtx = new AC();
    const src = audioCtx.createMediaStreamSource(stream);
    const proc = audioCtx.createScriptProcessor(4096, 1, 1);
    let buffer = [];
    proc.onaudioprocess = e => {
      if (!liveState || liveState.role !== 'host') return;
      const input = e.inputBuffer.getChannelData(0);
      const ratio = audioCtx.sampleRate / 16000;
      for (let i = 0; i < input.length; i += ratio) buffer.push(input[Math.floor(i)] || 0);
      while (buffer.length >= 1600) {
        const chunk = buffer.splice(0, 1600);
        const pcm = new Int16Array(1600);
        for (let i = 0; i < 1600; i++) pcm[i] = Math.max(-1, Math.min(1, chunk[i])) * 32767;
        let bin = ''; const bytes = new Uint8Array(pcm.buffer);
        for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
        sendLive('live-audio', btoa(bin));
      }
    };
    src.connect(proc); proc.connect(audioCtx.destination);
    liveState.audioCtx = audioCtx; liveState.proc = proc;
  } catch {}
}
function sendLive(kind, data) {
  if (!liveState) return;
  const msg = { kind, liveId: liveState.id, data, seq: ++liveState.seq, sampleRate: 16000 };
  if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg));
  else api(`/live/${liveState.id}/${kind === 'live-frame' ? 'frame' : 'audio'}`, { method: 'POST', body: msg }).catch(() => {});
}
function joinLive(liveId, hostName) {
  liveState = { id: liveId, role: 'viewer', seq: 0 };
  openLiveScreen(hostName || 'Live', false);
  if (ws && ws.readyState === 1) ws.send(JSON.stringify({ kind: 'live-join', liveId }));
  else toast('Koneksyon an ap retabli...');
  initViewerAudio();
}
function openLiveScreen(hostName, isHost) {
  pauseAllVideos();
  $('live-screen').classList.remove('hidden'); $('live-screen').classList.remove('minimized');
  $('live-video').classList.toggle('hidden', !isHost);
  $('live-frame-img').classList.toggle('hidden', isHost);
  if (!isHost) $('live-frame-img').removeAttribute('src');
  $('live-host-name').textContent = hostName || '';
  $('live-viewers').textContent = '👁 0';
  $('live-comments').innerHTML = '';
  $('live-leave').textContent = isHost ? '⛔ FINI LIVE' : '⛔ Kite';
}
async function leaveLive() {
  if (!liveState) return;
  const st = liveState; liveState = null;
  if (st.raf) cancelAnimationFrame(st.raf);
  if (st.stream) st.stream.getTracks().forEach(t => t.stop());
  if (st.audioCtx) { try { st.audioCtx.close(); } catch {} }
  const video = $('live-video'); video.pause(); video.srcObject = null; video.removeAttribute('src');
  if (st.role === 'host') { try { await api('/live/' + st.id + '/end', { method: 'POST', body: {} }); } catch {} }
  else if (ws && ws.readyState === 1) ws.send(JSON.stringify({ kind: 'live-leave', liveId: st.id }));
  $('live-screen').classList.add('hidden'); $('live-screen').classList.remove('minimized');
  loadLives();
}
function minimizeLive() {
  // Retou telefòn nan minimize live la, li pa janm fini l : imaj/son kontinye,
  // fenèt la rete vizib an ti fòma (videyo kache nèt ka kanpe imaj la sou Android).
  $('live-screen').classList.add('minimized');
  toast('🔴 Live la kontinye. Tape ti fenèt la pou w retounen ladan l.');
}
function restoreLive() { $('live-screen').classList.remove('minimized'); }
$('live-screen').addEventListener('click', e => {
  if ($('live-screen').classList.contains('minimized')) { e.stopPropagation(); restoreLive(); }
});
$('live-leave').onclick = leaveLive;
function addLiveComment(c) {
  const box = $('live-comments');
  const div = document.createElement('div');
  div.innerHTML = `<b>${esc(c.author ? c.author.name : 'UNIVERS')}</b> ${esc(c.text)}`;
  box.appendChild(div);
  while (box.children.length > 8) box.removeChild(box.firstChild);
}
function sendLiveComment() {
  const text = $('live-comment-input').value.trim();
  if (!text || !liveState || !ws || ws.readyState !== 1) return;
  ws.send(JSON.stringify({ kind: 'live-comment', liveId: liveState.id, text }));
  $('live-comment-input').value = '';
}
$('live-comment-send').onclick = sendLiveComment;
$('live-comment-input').addEventListener('keydown', e => { if (e.key === 'Enter') sendLiveComment(); });
// Son espektatè : jitter buffer ~0.8s, pa jete moso sou ti reta (leson NEVIATALK 2.15.1/2.15.2)
let viewerAudio = null;
function initViewerAudio() {
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    const ctx = new AC();
    const gain = ctx.createGain(); gain.gain.value = 1.4; gain.connect(ctx.destination);
    viewerAudio = { ctx, gain, nextTime: 0 };
    ctx.resume().catch(() => {});
  } catch { viewerAudio = null; }
}
function playPcmChunk(base64) {
  if (!viewerAudio) initViewerAudio();
  if (!viewerAudio) return;
  const { ctx, gain } = viewerAudio;
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  const bin = atob(base64);
  const pcm = new Int16Array(bin.length / 2);
  for (let i = 0; i < pcm.length; i++) pcm[i] = (bin.charCodeAt(i * 2) | (bin.charCodeAt(i * 2 + 1) << 8)) << 16 >> 16;
  const buf = ctx.createBuffer(1, pcm.length, 16000);
  const ch = buf.getChannelData(0);
  for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i] / 32768;
  const src = ctx.createBufferSource(); src.buffer = buf; src.connect(gain);
  const nowT = ctx.currentTime;
  if (viewerAudio.nextTime < nowT + 0.15 || viewerAudio.nextTime > nowT + 1.6) viewerAudio.nextTime = nowT + 0.8;
  src.start(viewerAudio.nextTime);
  viewerAudio.nextTime += buf.duration;
}

// ---------------- WEBSOCKET ----------------
function connectWs() {
  if (!token) return;
  clearTimeout(wsRetry);
  try { ws = new WebSocket(serverUrl.replace(/^http/, 'ws') + '/ws?token=' + encodeURIComponent(token)); } catch { return; }
  ws.onmessage = ev => {
    let msg; try { msg = JSON.parse(ev.data); } catch { return; }
    if (msg.kind === 'new-post') { toast('🌌 Nouvo pòs ! Rale feed la desann pou w wè l.'); }
    else if (msg.kind === 'live-started') { toast('🔴 ' + (msg.live.host ? msg.live.host.name : 'Yon moun') + ' an live !'); loadLives(); }
    else if (msg.kind === 'live-ended') {
      if (liveState && liveState.role === 'viewer' && liveState.id === msg.liveId) { toast('Live la fini.'); leaveLive(); }
      loadLives();
    }
    else if (msg.kind === 'live-frame' && liveState && liveState.role === 'viewer' && liveState.id === msg.liveId) {
      $('live-frame-img').src = 'data:image/jpeg;base64,' + msg.data;
    }
    else if (msg.kind === 'live-audio' && liveState && liveState.role === 'viewer' && liveState.id === msg.liveId) playPcmChunk(msg.data);
    else if (msg.kind === 'live-viewers' && liveState && liveState.id === msg.liveId) $('live-viewers').textContent = '👁 ' + msg.viewers;
    else if (msg.kind === 'live-relay-start' && liveState && liveState.role === 'host') $('live-viewers').textContent = '👁 ' + (msg.viewers || 0);
    else if (msg.kind === 'live-comment' && liveState && liveState.id === msg.liveId) addLiveComment(msg.comment);
    else if (msg.kind === 'post-like') { const c = document.querySelector(`[data-like-count="${msg.postId}"]`); if (c) c.textContent = msg.likes; }
    else if (msg.kind === 'post-comment') {
      const c = document.querySelector(`[data-comment-count="${msg.postId}"]`); if (c) c.textContent = Number(c.textContent || 0) + 1;
      if (commentPostId === msg.postId && !$('comments-sheet').classList.contains('hidden')) $('comments-list').insertAdjacentHTML('beforeend', commentHtml(msg.comment));
    }
  };
  ws.onclose = () => { if (token) wsRetry = setTimeout(connectWs, 4000); };
  ws.onerror = () => { try { ws.close(); } catch {} };
}

// ---------------- PARAMÈT / AKTYALIZASYON ----------------
function openSettings() {
  $('settings-me').textContent = me ? `👤 ${me.name}` : '';
  $('settings-server').value = serverUrl;
  setSheet('settings-sheet', true);
}
$('btn-settings').onclick = openSettings;
$('settings-close').onclick = () => setSheet('settings-sheet', false);
$('settings-logout').onclick = () => { setSheet('settings-sheet', false); logout(); };
$('settings-live-permission').onclick = async () => {
  setSheet('settings-sheet', false);
  if (await livePermissionsGranted()) return toast('✅ Pèmisyon kamera + mikwo deja bay pou live la.');
  pendingLiveAfterPermission = false; showLivePermissionSheet(false);
};
$('settings-delete-account').onclick = async () => {
  if (!confirm('Efase kont UNIVERS ou a nèt ? Pòs ou yo ap efase tou.')) return;
  try { await api('/account', { method: 'DELETE' }); setSheet('settings-sheet', false); logout(false, false); toast('Kont ou a efase.'); }
  catch (e) { toast(e.message); }
};
$('settings-save-server').onclick = () => {
  serverUrl = $('settings-server').value.trim().replace(/\/$/, '') || DEFAULT_SERVER_URL;
  store.set('server', serverUrl); toast('Sèvè a sove. Fèmen epi relouvri app la.');
};
$('settings-update').onclick = async () => {
  // Placeholder aktyalizasyon : verifye vèsyon sèvè a, louvri lyen APK la si gen nouvo
  try {
    const r = await fetch(serverUrl + '/app-info'); const d = await r.json();
    if (d.latestVersion && d.latestVersion !== APP_VERSION) {
      toast('Nouvo vèsyon ' + d.latestVersion + ' disponib !');
      if (d.apkUrl) window.open(d.apkUrl, '_blank');
    } else toast('Ou gen dènye vèsyon an (v' + APP_VERSION + ') ✅');
  } catch { toast('Pa ka verifye aktyalizasyon an kounye a.'); }
};


// ---------------- BOUTON RETOU TELEFÒN (tankou NEVIATALK) ----------------
// Lòd : live plen ekran -> minimize (pa janm fini live la) ; sheet ki anlè a
// fèmen ; bwat modifye pwofil fèmen ; ekran kòd -> fòmilè ; istwa paj/onglè
// -> paj anvan an, finalman Accueil ; Accueil rasin -> soti nan app la.
// Si live la minimize epi w nan rasin, retou a relouvri live la olye l soti,
// pou live la pa fini pa aksidan : se bouton FINI/Kite a sèlman ki fini l.
// [back-decision-start]
function backDecision(ctx) {
  if (ctx.liveOpen && !ctx.liveMinimized) return 'minimize-live';
  if (ctx.sheets && ctx.sheets.length) return 'close:' + ctx.sheets[ctx.sheets.length - 1];
  if (ctx.editBoxOpen) return 'close-edit';
  if (ctx.authVisible) return ctx.codeStep ? 'auth-form' : 'exit';
  if (ctx.historyLength > 0) return 'history';
  if (ctx.page !== 'feed') return 'tab:feed';
  if (ctx.liveOpen && ctx.liveMinimized) return 'restore-live';
  return 'exit';
}
// [back-decision-end]
function handleHardwareBack() {
  const editBox = $('edit-box');
  const action = backDecision({
    liveOpen: !!liveState && !$('live-screen').classList.contains('hidden'),
    liveMinimized: $('live-screen').classList.contains('minimized'),
    sheets: openSheets.slice(),
    editBoxOpen: !!(editBox && !editBox.classList.contains('hidden')),
    authVisible: !$('screen-auth').classList.contains('hidden'),
    codeStep: !$('auth-code').classList.contains('hidden'),
    historyLength: navHistory.length,
    page: currentPage
  });
  if (action === 'minimize-live') minimizeLive();
  else if (action === 'restore-live') restoreLive();
  else if (action === 'close:create-camera') closeCreateCamera();
  else if (action.startsWith('close:')) setSheet(action.slice(6), false);
  else if (action === 'close-edit') editBox.classList.add('hidden');
  else if (action === 'auth-form') showAuthForm();
  else if (action === 'history') {
    const prev = navHistory.pop();
    if (prev.page === 'profile' && prev.phone) loadProfile(prev.phone, true, true);
    else showPage(prev.page, true);
  }
  else if (action === 'tab:feed') showPage('feed', true);
  return action;
}
(function initBackButton() {
  const cap = window.Capacitor;
  const appPlugin = cap && cap.Plugins && cap.Plugins.App;
  if (appPlugin && appPlugin.addListener) {
    appPlugin.addListener('backButton', () => {
      if (handleHardwareBack() === 'exit') appPlugin.exitApp();
    });
  } else if (window.history && window.history.pushState) {
    // Navigatè (tès web) : menm konpòtman ak bouton retour navigatè a.
    window.history.pushState({ universBack: true }, '');
    window.addEventListener('popstate', () => {
      if (handleHardwareBack() !== 'exit') window.history.pushState({ universBack: true }, '');
    });
  }
})();

// ---------------- DEMARAJ ----------------
async function refreshSessionToken() {
  // Renouvle token an an silans chak 7 jou : sesyon an pa janm ekspire
  // pandan w konekte, sèlman logout / efase kont ki fini l.
  const last = store.get('token_refreshed_at', 0);
  if (!token || Date.now() - last < 7 * 24 * 3600 * 1000) return;
  try {
    const d = await api('/session/refresh', { method: 'POST', body: {} });
    if (d.token) {
      token = d.token; store.set('token', token); store.set('token_refreshed_at', Date.now());
      if (ws) { try { ws.close(); } catch {} }
      connectWs();
    }
  } catch { /* offline : kenbe ansyen token an, li toujou valab */ }
}
function enterApp() {
  $('screen-auth').classList.add('hidden');
  $('screen-app').classList.remove('hidden');
  navHistory = []; keepAwake(); connectWs(); showPage('feed', true); loadFeed(true); loadLives();
  refreshSessionToken();
  api('/me').then(d => { me = d.me; store.set('me', me); }).catch(() => { /* offline : rete konekte ak pwofil sove a */ });
}
(function boot() {
  // Depi w deja konekte, ou antre dirèk nan feed la — pa janm rekonekte,
  // menm san entènèt. Sèlman Dekonekte / efase kont ki fini sesyon an.
  if (token) { store.del('pending_auth'); enterApp(); return; }
  const pending = store.get('pending_auth', null);
  if (pending) {
    setAuthMode(pending.mode || 'login');
    $('auth-phone').value = pending.phone || ''; $('auth-email').value = pending.email || ''; $('auth-name').value = pending.name || '';
    showCodeStep();
  } else setAuthMode('login');
})();
