// UniStore front-end core: API client, session, router, role guard, header, login popup, chatbot.
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const inr = (n) => '₹' + Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const dt = (t) => (t ? new Date(t).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
const dd = (t) => (t ? new Date(t).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }) : '');
const nice = (s) => String(s || '').replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
const app = () => $('#app');

const S = {
  token: localStorage.getItem('us_token'), user: JSON.parse(localStorage.getItem('us_user') || 'null'),
  pincode: localStorage.getItem('us_pin') || '', cartCount: 0, cats: [], page: {}, config: {},
};

// visitor id (this browser) and session id (this visit, ends after 30 min idle) – sent with every call for the store's logs
const VISIT = (() => {
  const rid = () => Math.random().toString(36).slice(2) + Date.now().toString(36);
  let v = localStorage.getItem('us_vid'); if (!v) { v = rid(); localStorage.setItem('us_vid', v); }
  let s = sessionStorage.getItem('us_sid'), last = +sessionStorage.getItem('us_sid_at') || 0;
  if (!s || Date.now() - last > 30 * 60e3) { s = rid(); sessionStorage.setItem('us_sid', s); }
  return { v, get s() { sessionStorage.setItem('us_sid_at', Date.now()); return s; } };
})();
const trackQ = [];
function track(type, f = {}) {
  if (localStorage.getItem('us_consent') === 'essential') return; // visitor chose essential storage only
  trackQ.push({ type, path: location.hash.slice(1) || '/', ...f });
  clearTimeout(track.t); track.t = setTimeout(flushTrack, 1500);
}
function flushTrack() {
  if (!trackQ.length) return;
  const body = JSON.stringify({ events: trackQ.splice(0, 30) });
  const headers = { 'content-type': 'application/json', 'x-session-id': VISIT.s, 'x-visitor-id': VISIT.v, ...(S.token ? { authorization: 'Bearer ' + S.token } : {}) };
  fetch('/api/track', { method: 'POST', headers, body, keepalive: true }).catch(() => {});
}
addEventListener('pagehide', flushTrack);
async function api(method, path, body) {
  const r = await fetch('/api' + path, { method, headers: { 'content-type': 'application/json', 'x-session-id': VISIT.s, 'x-visitor-id': VISIT.v, ...(S.token ? { authorization: 'Bearer ' + S.token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && j.login) { setSession(null); throw Object.assign(new Error(j.error), { login: true }); }
  if (!r.ok) throw Object.assign(new Error(j.error || 'Something went wrong'), { status: r.status, data: j });
  return j;
}
const GET = (p) => api('GET', p), POST = (p, b) => api('POST', p, b || {}), PATCH = (p, b) => api('PATCH', p, b), DEL = (p) => api('DELETE', p), PUT = (p, b) => api('PUT', p, b || {});

function toast(msg, kind = '') {
  $$('.toast').forEach((x) => x.remove());
  const t = document.createElement('div'); t.className = 'toast ' + kind; t.textContent = msg; document.body.appendChild(t);
  setTimeout(() => t.remove(), 3500);
}
function setSession(s) {
  if (s) { S.token = s.token; S.user = s.user; localStorage.setItem('us_token', s.token); localStorage.setItem('us_user', JSON.stringify(s.user)); }
  else { S.token = null; S.user = null; localStorage.removeItem('us_token'); localStorage.removeItem('us_user'); }
  header();
}
function modal(html, wide) {
  const m = document.createElement('div'); m.className = 'modal';
  m.innerHTML = `<div class="box ${wide ? 'wide' : ''}"><button class="x" aria-label="Close">×</button>${html}</div>`;
  m.addEventListener('click', (e) => { if (e.target === m || e.target.classList.contains('x')) m.remove(); });
  document.body.appendChild(m); return m;
}
// run an action that needs a logged-in customer; if not logged in, show login popup and resume after login (same page)
async function needLogin(action) {
  if (S.user && S.user.role === 'customer') return action();
  if (S.user) return toast('Please use a customer account to shop', 'bad');
  openLogin(action);
}

// ---------------- login / register popup ----------------
// Pattern from large stores: one popup, photo + benefits on the left, a single short form on the right,
// Google first, phone OTP as the default, password as an alternative, separate views for sign-up and sellers.
const GOOGLE_SVG = `<svg width="18" height="18" viewBox="0 0 48 48"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9 3.6l6.7-6.7C35.6 2.5 30.2 0 24 0 14.6 0 6.6 5.4 2.6 13.3l7.8 6C12.3 13.6 17.6 9.5 24 9.5z"/><path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 6.9l7.4 5.7c4.3-4 6.9-9.9 6.9-17.1z"/><path fill="#FBBC05" d="M10.4 28.7c-.5-1.4-.8-3-.8-4.7s.3-3.3.8-4.7l-7.8-6C.9 16.6 0 20.2 0 24s.9 7.4 2.6 10.7l7.8-6z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.4-5.7c-2.1 1.4-4.8 2.3-8.5 2.3-6.4 0-11.7-4.1-13.6-9.8l-7.8 6C6.6 42.6 14.6 48 24 48z"/></svg>`;
const phoneField = (id = 'ph', label = 'Mobile number') => `<label for="${id}">${label}</label><div class="phin"><span>+91</span><input id="${id}" maxlength="10" inputmode="numeric" autocomplete="tel-national" placeholder="10-digit number"></div>`;
const pwField = (id = 'pw', label = 'Password', auto = 'current-password') => `<label for="${id}">${label}</label><div class="pwin"><input id="${id}" type="password" autocomplete="${auto}"><button type="button" class="eye" aria-label="Show password">Show</button></div>`;
// wire numeric-only phone inputs, show/hide password and the busy state of a submit button
// Code boxes (class "otpin") in every popup:
//  • number-pad keys work even with Num Lock off (they arrive as arrows/Home/End; e.code still says Numpad1…)
//  • pasting the whole WhatsApp message keeps just the 6-digit code
//  • only digits, at most 6; when all 6 are in, the popup's Verify button is pressed for you
// any script's digits (Devanagari १२३, Arabic ٤٥, full-width １２ …) become 0-9; everything else is dropped
const asciiDigits = (v) => String(v || '').replace(/\p{Nd}/gu, (d) => { const c = d.codePointAt(0); for (const z of [0x30, 0x660, 0x6f0, 0x7c0, 0x966, 0x9e6, 0xa66, 0xae6, 0xb66, 0xbe6, 0xc66, 0xce6, 0xd66, 0xe50, 0xff10]) if (c >= z && c <= z + 9) return String(c - z); return ''; }).replace(/\D/g, '');
function otpComplete(i) {
  if (i.value.length !== 6 || i.dataset.sent === i.value) return;
  i.dataset.sent = i.value;
  const box = i.closest('.modal') || document;
  const nm = $('#nameRow:not(.hide) #nm', box);
  if (nm && !nm.value.trim()) { nm.focus(); return; } // new customer: name first, then Verify
  const btn = $('#ver', box) || ($('#go', box) && /verify/i.test($('#go', box).textContent) ? $('#go', box) : null);
  if (btn && !btn.disabled) setTimeout(() => btn.click(), 120);
}
document.addEventListener('keydown', (e) => {
  const i = e.target;
  if (!i.classList || !i.classList.contains('otpin') || e.ctrlKey || e.metaKey || e.altKey) return;
  const m = /^Numpad(\d)$/.exec(e.code || '');
  if (m && !/^\d$/.test(e.key)) { // Num Lock off
    e.preventDefault();
    const a = i.selectionStart ?? i.value.length, b = i.selectionEnd ?? a;
    i.value = (i.value.slice(0, a) + m[1] + i.value.slice(b)).replace(/\D/g, '').slice(0, 6);
    i.setSelectionRange(Math.min(a + 1, i.value.length), Math.min(a + 1, i.value.length));
    i.dispatchEvent(new Event('input', { bubbles: true }));
  }
});
document.addEventListener('paste', (e) => {
  const i = e.target;
  if (!i.classList || !i.classList.contains('otpin')) return;
  const text = (e.clipboardData || window.clipboardData).getData('text') || '';
  const t2 = text.replace(/\p{Nd}/gu, (d) => asciiDigits(d) || d);
  const code = (t2.match(/\b\d{6}\b/) || [asciiDigits(t2).slice(0, 6)])[0];
  e.preventDefault(); i.value = code; i.dispatchEvent(new Event('input', { bubbles: true }));
});
document.addEventListener('input', (e) => {
  const i = e.target;
  if (!i.classList || !i.classList.contains('otpin')) return;
  const v = asciiDigits(i.value).slice(0, 6);
  if (v !== i.value) i.value = v;
  otpComplete(i);
});
function formKit(root) {
  $$('.phin input, input[inputmode="numeric"]', root).forEach((i) => i.addEventListener('input', () => { const v = asciiDigits(i.value); if (v !== i.value) i.value = v; }));
  $$('.pwin .eye', root).forEach((b) => (b.onclick = () => { const i = b.previousElementSibling; const show = i.type === 'password'; i.type = show ? 'text' : 'password'; b.textContent = show ? 'Hide' : 'Show'; }));
}
async function busy(btn, fn, errBox) {
  const label = btn.innerHTML; btn.disabled = true; btn.innerHTML = 'Please wait…'; if (errBox) errBox.textContent = '';
  try { return await fn(); } catch (e) { if (errBox) errBox.textContent = e.message; else toast(e.message, 'bad'); } finally { if (btn.isConnected) { btn.disabled = false; btn.innerHTML = label; } }
}

function openLogin(after, mode = 'otp') {
  track('login_open', { data: { mode } });
  $$('.modal.authm').forEach((x) => x.remove());
  const m = modal(`<div class="auth">
    <aside class="auth-side"><img src="/img/banner/fashion.webp" alt=""><div>
      <div class="logo"><span class="mk">U</span>Uni<span>Store</span></div>
      <h2 id="aSideT">Everything you need, delivered.</h2>
      <ul><li>${ic('whatsapp', 18)} Order updates on WhatsApp</li><li>${ic('heart', 18)} Wishlist &amp; price-drop alerts</li><li>${ic('return', 18)} Easy returns, free pickup</li><li>${ic('tag', 18)} 10% off your first order</li></ul></div></aside>
    <section class="auth-main"><div id="abody"></div></section></div>`, true);
  m.classList.add('authm');
  const body = $('#abody', m);
  const done = async (s) => {
    setSession(s); m.remove(); toast(`Welcome, ${s.user.name.split(' ')[0]}!`, 'ok');
    if (s.user.role !== 'customer') { location.hash = s.user.home === '/' ? '#/' : '#' + s.user.home; return; }
    refreshCart();
    if (after) { try { await after(); } catch (e) { toast(e.message, 'bad'); } } else route();
  };
  const terms = `<p class="terms">By continuing, you agree to UniStore's <a href="#/help">Terms of Use</a> and <a href="#/help">Privacy Policy</a>.</p>`;
  const googleRow = `<div class="gbtn" id="gbtn"></div><div class="or">or</div>`;
  const views = {
    // log in: Google, then phone OTP (default) or password
    otp() { login('otp'); }, pw() { login('pw'); },
    reg() { register(false); }, seller() { register(true); },
  };
  function login(way) {
    body.innerHTML = `<h2>Log in or sign up</h2><p class="mu sm">${after ? 'Log in to continue. You will stay on this page.' : 'Use your Google account or mobile number.'}</p>
      ${googleRow}
      <div class="seg"><button data-w="otp" class="${way === 'otp' ? 'on' : ''}">Mobile OTP</button><button data-w="pw" class="${way === 'pw' ? 'on' : ''}">Password</button></div>
      <div id="lform"></div><div class="ferr" id="err" role="alert"></div>
      ${terms}
      <div class="alt">New to UniStore? <a href="#" data-v="reg">Create an account</a><span class="dot">·</span><a href="#" data-v="seller">Sell on UniStore</a></div>`;
    $$('.seg button', body).forEach((b) => (b.onclick = () => login(b.dataset.w)));
    const f = $('#lform', body), err = $('#err', body);
    if (way === 'otp') {
      f.innerHTML = `<div id="s1">${phoneField()}<button class="btn-p w100 mt" id="go">Send code on WhatsApp</button></div>
        <div id="s2" class="hide"><p class="sm">Enter the 6-digit code sent on WhatsApp to <b id="toPh"></b> <a href="#" id="chg">Change</a></p>
          <input id="code" class="otpin" inputmode="numeric" autocomplete="one-time-code" placeholder="••••••">
          <div id="nameRow" class="hide"><label for="nm">Your full name</label><input id="nm" autocomplete="name"></div>
          <p class="xs mu" id="devCode"></p>
          <button class="btn-p w100 mt" id="ver">Verify &amp; continue</button>
          <p class="sm mu c mt" id="rs"></p></div>`;
      let timer;
      const send = () => busy($('#go', f), async () => {
        const ph = $('#ph', f).value;
        if (!/^[6-9]\d{9}$/.test(ph)) throw new Error('Enter a valid 10-digit mobile number');
        const r = await POST('/auth/otp/request', { phone: ph });
        $('#s1', f).classList.add('hide'); $('#s2', f).classList.remove('hide'); $('#toPh', f).textContent = '+91 ' + ph;
        $('#nameRow', f).classList.toggle('hide', !!r.existing);
        $('#devCode', f).textContent = r.devCode ? `Test mode (WhatsApp not connected): your code is ${r.devCode}` : '';
        $('#code', f).focus();
        let left = 30; clearInterval(timer);
        const tick = () => { const el = $('#rs', f); if (!el) return clearInterval(timer); el.innerHTML = left > 0 ? `Resend code in 0:${String(left).padStart(2, '0')}` : `Didn't get it? <a href="#" id="again">Resend code</a>`; if (left-- <= 0) { clearInterval(timer); $('#again', f).onclick = (e) => { e.preventDefault(); $('#s2', f).classList.add('hide'); $('#s1', f).classList.remove('hide'); send(); }; } };
        tick(); timer = setInterval(tick, 1000);
      }, err);
      $('#go', f).onclick = send; $('#ph', f).onkeydown = (e) => { if (e.key === 'Enter') send(); };
      $('#chg', f).onclick = (e) => { e.preventDefault(); clearInterval(timer); $('#s2', f).classList.add('hide'); $('#s1', f).classList.remove('hide'); $('#ph', f).focus(); };
      const verify = () => busy($('#ver', f), async () => {
        $('#code', f).value = asciiDigits($('#code', f).value).slice(0, 6);
        if (!/^\d{6}$/.test($('#code', f).value)) throw new Error('Enter the 6-digit code from WhatsApp');
        if (!$('#nameRow', f).classList.contains('hide') && !$('#nm', f).value.trim()) throw new Error('Please enter your name');
        clearInterval(timer);
        await done(await POST('/auth/otp/verify', { phone: $('#ph', f).value, code: $('#code', f).value, name: $('#nm', f).value }));
      }, err);
      $('#ver', f).onclick = verify; $('#code', f).onkeydown = (e) => { if (e.key === 'Enter') verify(); };
      setTimeout(() => $('#ph', f) && $('#ph', f).focus(), 50);
    } else {
      f.innerHTML = `<label for="id">Email or mobile number</label><input id="id" autocomplete="username">${pwField()}
        <div class="row xs" style="margin-top:6px"><span class="sp"></span><a href="#" id="fgt">Forgot password? Log in with OTP</a></div>
        <button class="btn-p w100 mt" id="go">Log in</button>
        <details class="demo"><summary>Demo accounts</summary>customer@unistore.test / Customer@123<br>seller1@unistore.test / Seller@123<br>delivery1@unistore.test / Delivery@123<br>support@unistore.test / Support@123<br>admin@unistore.test / Admin@123</details>`;
      const go = () => busy($('#go', f), async () => {
        if (!$('#id', f).value.trim() || !$('#pw', f).value) throw new Error('Enter your email or mobile and password');
        await done(await POST('/auth/login', { id: $('#id', f).value.trim(), password: $('#pw', f).value }));
      }, err);
      $('#go', f).onclick = go; $('#pw', f).onkeydown = (e) => { if (e.key === 'Enter') go(); };
      $('#fgt', f).onclick = (e) => { e.preventDefault(); login('otp'); };
      setTimeout(() => $('#id', f) && $('#id', f).focus(), 50);
    }
    formKit(f); wireLinks(); renderGoogle();
  }
  function register(seller) {
    $('#aSideT', m).textContent = seller ? 'Sell to customers across India.' : 'Create your UniStore account.';
    body.innerHTML = `<a href="#" class="back sm" data-v="otp">${ic('chevL', 16)} Back to log in</a>
      <h2>${seller ? 'Register as a seller' : 'Create your account'}</h2>
      <p class="mu sm">${seller ? 'Seller accounts are approved by our team after a quick KYC check.' : 'It takes less than a minute.'}</p>
      ${seller ? '' : googleRow}
      <label for="nm">Full name</label><input id="nm" autocomplete="name">
      ${phoneField('ph', 'Mobile number (for WhatsApp updates)')}
      <label for="em">Email</label><input id="em" type="email" autocomplete="email" placeholder="you@example.com">
      ${pwField('pw', 'Create password', 'new-password')}<div class="xs mu" id="pwh">At least 8 characters</div>
      ${seller ? '<div class="grid g2"><div><label for="st">Store name</label><input id="st"></div><div><label for="gst">GSTIN (optional)</label><input id="gst" placeholder="27ABCDE1234F1Z5" style="text-transform:uppercase"></div></div>' : ''}
      <div class="ferr" id="err" role="alert"></div>
      <button class="btn-p w100 mt" id="go">${seller ? 'Submit for approval' : 'Create account'}</button>
      ${terms}
      <div class="alt">${seller ? 'Want to shop instead? <a href="#" data-v="reg">Create a customer account</a>' : 'Already have an account? <a href="#" data-v="otp">Log in</a><span class="dot">·</span><a href="#" data-v="seller">Sell on UniStore</a>'}</div>`;
    const err = $('#err', body);
    $('#pw', body).addEventListener('input', (e) => { const n = e.target.value.length; $('#pwh', body).textContent = n >= 8 ? 'Looks good' : `At least 8 characters (${8 - n} more)`; $('#pwh', body).className = 'xs ' + (n >= 8 ? 'ok' : 'mu'); });
    const go = () => busy($('#go', body), async () => {
      const v = (id) => ($('#' + id, body) ? $('#' + id, body).value.trim() : '');
      if (!v('nm')) throw new Error('Please enter your full name');
      if (!/^[6-9]\d{9}$/.test(v('ph'))) throw new Error('Enter a valid 10-digit mobile number');
      if (v('em') && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v('em'))) throw new Error('Enter a valid email address');
      if ($('#pw', body).value.length < 8) throw new Error('Password must be at least 8 characters');
      if (seller && !v('st')) throw new Error('Please enter your store name');
      await done(await POST('/auth/register', { name: v('nm'), phone: v('ph'), email: v('em'), password: $('#pw', body).value, asSeller: seller, storeName: seller ? v('st') : undefined, gstin: seller ? v('gst').toUpperCase() : undefined }));
    }, err);
    $('#go', body).onclick = go;
    formKit(body); wireLinks(); if (!seller) renderGoogle();
    setTimeout(() => $('#nm', body) && $('#nm', body).focus(), 50);
  }
  function wireLinks() { $$('[data-v]', body).forEach((a) => (a.onclick = (e) => { e.preventDefault(); $('#aSideT', m).textContent = 'Everything you need, delivered.'; views[a.dataset.v](); })); }
  // Sign in with Google (popup); Google accounts then add a WhatsApp number
  function renderGoogle() {
    const gb = $('#gbtn', m); if (!gb) return;
    const googleDone = async (resp) => {
      try {
        const s = await POST('/auth/google', { credential: resp.credential });
        if (s.needPhone) { setSession(s); m.remove(); return linkPhone((ns) => done(ns || s)); }
        done(s);
      } catch (e) { const er = $('#err', m); if (er) er.textContent = e.message; else toast(e.message, 'bad'); }
    };
    const ready = () => S.config.googleClientId && window.google && google.accounts && google.accounts.id;
    const real = () => {
      google.accounts.id.initialize({ client_id: S.config.googleClientId, callback: googleDone, ux_mode: 'popup' });
      gb.innerHTML = '';
      google.accounts.id.renderButton(gb, { theme: 'outline', size: 'large', text: 'continue_with', shape: 'rectangular', width: Math.min(360, gb.clientWidth || 360), logo_alignment: 'center' });
    };
    if (ready()) return real();
    // Google's script loads in the background: show a stand-in button and swap in the real one when it arrives
    const say = (t) => { const er = $('#err', m); if (er) er.textContent = t; else toast(t, 'bad'); };
    gb.innerHTML = `<button class="w100 gfake" id="gfake">${GOOGLE_SVG} Continue with Google</button>`;
    let tries = 0, gaveUp = false;
    const wait = setInterval(() => {
      if (!gb.isConnected) return clearInterval(wait);
      if (ready()) { clearInterval(wait); const er = $('#err', m); if (er && /Google/.test(er.textContent)) er.textContent = ''; return real(); }
      if (++tries > 40) { clearInterval(wait); gaveUp = true; }
    }, 250);
    $('#gfake', m).onclick = () => {
      if (!S.config.googleClientId && gaveUp) return say('Google sign-in is not set up yet. Please use your mobile number.');
      if (!gaveUp) return say('Google sign-in is still loading. Please try again in a moment.');
      // try loading Google's script once more
      const sc = document.createElement('script'); sc.src = 'https://accounts.google.com/gsi/client'; sc.async = true;
      sc.onload = () => { if (gb.isConnected && ready()) { say(''); real(); } };
      sc.onerror = () => say('Could not reach Google. Check your connection or any ad/privacy blocker, or log in with your mobile number.');
      document.head.appendChild(sc); say('Connecting to Google…');
    };
  }
  views[mode] ? views[mode]() : views.otp();
}
// Google accounts have no phone: ask for the WhatsApp number (verified by OTP) so order updates can be sent
function linkPhone(after) {
  const m = modal(`<h2>Add your WhatsApp number</h2><p class="sm mu">We send order updates, the delivery code and offers only on WhatsApp.</p>
    <div id="s1">${phoneField()}</div>
    <div id="st2" class="hide"><p class="sm">Code sent on WhatsApp to <b id="toPh"></b> · <a href="#" id="chg">Change</a></p>
      <input id="cd" class="otpin" inputmode="numeric" autocomplete="one-time-code" placeholder="••••••">
      <p class="xs mu" id="valid"></p><p class="sm" id="rs"></p><p class="xs mu" id="dv"></p></div>
    <div class="ferr" id="err" role="alert"></div>
    <button class="btn-p w100 mt" id="go">Send code on WhatsApp</button><button class="w100 mt" id="skip">Skip for now</button>`);
  formKit(m);
  let sent = false, timer = null, expiresAt = 0, resendAt = 0;
  const err = $('#err', m);
  const mmss = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  const tick = () => {
    if (!m.isConnected) return clearInterval(timer);
    const now = Date.now(), left = Math.max(0, Math.round((expiresAt - now) / 1000)), wait = Math.max(0, Math.round((resendAt - now) / 1000));
    $('#valid', m).innerHTML = left > 0 ? `Code valid for ${mmss(left)}` : '<span class="bad">This code has expired. Get a new one below.</span>';
    $('#rs', m).innerHTML = wait > 0 ? `Resend code in ${mmss(wait)}` : `Didn't get it? <a href="#" id="again">Resend code</a>`;
    if ($('#again', m)) $('#again', m).onclick = (e) => { e.preventDefault(); request(true); };
  };
  const request = (again) => busy(again ? $('#go', m) : $('#go', m), async () => {
    if (!/^[6-9]\d{9}$/.test($('#ph', m).value)) throw new Error('Enter a valid 10-digit mobile number');
    const r = await POST('/auth/otp/request', { phone: $('#ph', m).value });
    sent = true; expiresAt = Date.now() + (r.expiresIn || 600) * 1000; resendAt = Date.now() + 30e3;
    $('#s1', m).classList.add('hide'); $('#st2', m).classList.remove('hide'); $('#toPh', m).textContent = '+91 ' + $('#ph', m).value;
    $('#dv', m).textContent = r.devCode ? 'Test mode code: ' + r.devCode : '';
    $('#cd', m).value = ''; $('#cd', m).focus();
    if (again) toast('New code sent on WhatsApp', 'ok');
    clearInterval(timer); tick(); timer = setInterval(tick, 1000);
    setTimeout(() => { $('#go', m).textContent = 'Verify'; });
  }, err);
  $('#skip', m).onclick = () => { clearInterval(timer); m.remove(); after && after(); };
  $('#chg', m).onclick = (e) => { e.preventDefault(); sent = false; clearInterval(timer); err.textContent = ''; $('#st2', m).classList.add('hide'); $('#s1', m).classList.remove('hide'); $('#go', m).textContent = 'Send code on WhatsApp'; $('#ph', m).focus(); };
  $('#go', m).onclick = () => {
    if (!sent) return request(false);
    busy($('#go', m), async () => {
      if (!/^\d{6}$/.test($('#cd', m).value.trim())) throw new Error('Enter the 6-digit code from WhatsApp');
      if (Date.now() > expiresAt) throw new Error('This code has expired. Tap "Resend code" to get a new one.');
      const s = await POST('/auth/phone/verify', { phone: $('#ph', m).value, code: $('#cd', m).value.trim() });
      clearInterval(timer); setSession(s); m.remove(); toast('WhatsApp number added', 'ok'); after && after(s);
    }, err);
  };
}
function logout() { setSession(null); S.cartCount = 0; location.hash = '#/'; toast('Logged out'); }

// ---------------- header ----------------
function header() {
  const u = S.user;
  $('#pinTxt').textContent = S.pincode || 'Set pincode';
  $('#hdrRight').innerHTML = (u ? `<button class="hlink" id="acct">${ic('user', 22)}<b>${esc(u.name.split(' ')[0])}</b></button>`
    : `<button class="hlink" onclick="openLogin()">${ic('user', 22)}<b>Sign in</b></button>`) +
    (!u || u.role === 'customer' ? `<a class="hlink hide-m" href="#/orders">${ic('box', 22)}<b>Orders</b></a><a class="hlink" href="#/wishlist" title="Wishlist">${ic('heart', 22)}<b>Wishlist</b></a>
      <a class="hlink cartlink" href="#/cart" title="Cart">${ic('bag', 22)}<b>Bag</b><i id="cartCount">${S.cartCount}</i></a>` : '');
  const a = $('#acct');
  if (a) a.onclick = () => {
    const m = modal(`<h3>${esc(u.name)}</h3><p class="mu sm">${esc(u.email || u.phone)} · ${nice(u.role)}</p><div class="col">` +
      (u.role === 'customer' ? `<a class="btn" href="#/account">My account</a><a class="btn" href="#/orders">My orders</a><a class="btn" href="#/wishlist">Wishlist</a><a class="btn" href="#/account?tab=support">Support tickets</a>`
        : `<a class="btn" href="#${u.home}">Open ${nice(u.role)} panel</a>`) + `<button class="btn-r" id="lo">Log out</button></div>`);
    $$('a', m).forEach((x) => x.addEventListener('click', () => m.remove()));
    $('#lo', m).onclick = () => { m.remove(); logout(); };
  };
}
async function refreshCart() {
  if (!S.user || S.user.role !== 'customer') return;
  try { const c = await GET('/cart'); S.cartCount = c.lines.reduce((s, l) => s + l.qty, 0); const el = $('#cartCount'); if (el) el.textContent = S.cartCount; } catch {}
}
$('#pinBtn').onclick = () => {
  const m = modal(`<h3>Choose your delivery pincode</h3><p class="mu sm">We deliver to every PIN code in India. Delivery dates and cash on delivery depend on your pincode.</p>
    <input id="pin" maxlength="6" value="${esc(S.pincode)}" placeholder="e.g. 400001"><div id="pinRes" class="mt"></div><button class="btn-p w100 mt" id="ok">Apply</button>`);
  $('#ok', m).onclick = async () => {
    const pin = $('#pin', m).value.trim();
    const r = await GET('/pincode/' + pin);
    if (!r.ok) { $('#pinRes', m).innerHTML = `<div class="note bad">${esc(r.text)}</div>`; return; }
    S.pincode = pin; localStorage.setItem('us_pin', pin); header(); m.remove(); toast(`Delivering to ${r.place} ${pin} · ${r.text}`, 'ok'); route();
  };
};

// ---------------- search box with suggestions ----------------
let sugTimer;
$('#q').addEventListener('input', () => {
  clearTimeout(sugTimer);
  sugTimer = setTimeout(async () => {
    const q = $('#q').value.trim(), box = $('#sugg');
    if (q.length < 2) return box.classList.add('hide');
    const s = await GET('/suggest?q=' + encodeURIComponent(q));
    box.innerHTML = s.map((x) => `<a href="${x.link}">${esc(x.label)} ${x.sub ? `<span class="mu sm">in ${esc(x.sub)}</span>` : ''}</a>`).join('') + `<a href="#/search?q=${encodeURIComponent(q)}">${ic('search', 16)} Search for "<b>${esc(q)}</b>"</a>`;
    box.classList.remove('hide');
  }, 180);
});
$('#q').addEventListener('blur', () => setTimeout(() => $('#sugg').classList.add('hide'), 200));
$('#searchForm').onsubmit = (e) => { e.preventDefault(); const q = $('#q').value.trim(); if (q) location.hash = '#/search?q=' + encodeURIComponent(q); $('#sugg').classList.add('hide'); };

// ---------------- router with role guard ----------------
const routes = []; // [regex, handler, roleOrNull]
const on = (re, fn, role) => routes.push([re, fn, role]);
const ROLE_PREFIX = { seller: 'seller', delivery: 'delivery', support: 'support', admin: 'admin' };

async function route() {
  const h = location.hash.slice(1) || '/';
  const [path, qs] = h.split('?');
  const params = Object.fromEntries(new URLSearchParams(qs || ''));
  const prefix = path.split('/')[1];
  const u = S.user;
  // each role may open only its own pages
  if (ROLE_PREFIX[prefix]) {
    if (!u) { app().innerHTML = `<div class="card c"><h2>Please log in</h2><button class="btn-p" onclick="openLogin()">Log in</button></div>`; return openLogin(null, 'pw'); }
    if (u.role !== prefix && !(prefix === 'support' && u.role === 'admin')) { toast('Access denied: that page is not for your role', 'bad'); location.hash = '#' + (u.home === '/' ? '/' : u.home); return; }
  } else if (u && u.role !== 'customer' && !/^\/(policy\/\w+|about|contact|help|track)$/.test(path)) { location.hash = '#' + u.home; return; } // store info pages are open to every role
  S.page = { type: 'other' };
  window.scrollTo(0, 0);
  track('page_view', { referrer: route.prev || document.referrer || null }); route.prev = location.href;
  for (const [re, fn] of routes) {
    const m = path.match(re);
    if (m) { app().innerHTML = '<p class="mu">Loading…</p>'; try { await fn(m, params); } catch (e) { if (e.login) openLogin(() => route()); app().innerHTML = `<div class="card"><h2>Oops</h2><p>${esc(e.message)}</p><a href="#/">Go home</a></div>`; } chatContext(); return; }
  }
  app().innerHTML = '<div class="card"><h2>Page not found</h2><a href="#/">Go home</a></div>';
}
window.addEventListener('hashchange', route);

// ---------------- chatbot (knows the page you are on, remembers the chat across pages) ----------------
const chat = { open: false, session: sessionStorage.getItem('us_chat_s') || ('c' + Math.random().toString(36).slice(2)), log: [] };
sessionStorage.setItem('us_chat_s', chat.session);
try { chat.log = JSON.parse(sessionStorage.getItem('us_chat_log') || '[]'); } catch { chat.log = []; }
const chatSave = () => sessionStorage.setItem('us_chat_log', JSON.stringify(chat.log.slice(-40)));
function pageChips() {
  const p = S.page;
  return p.type === 'product' ? ['Sizes / colours in stock?', `Delivery to ${S.pincode || 'my pincode'}?`, 'Add it to bag', 'What do reviews say?', 'Compare with similar']
    : p.type === 'order' ? ['Where is my order?', 'Cancel this order', 'Return an item', 'Download invoice']
    : p.type === 'cart' || p.type === 'checkout' ? ['Best coupon for my bag', 'How much for free delivery?', 'Is COD available?']
    : ['Track my order', 'Show offers', 'Headphones under 4000', 'Return an item', 'Talk to a person'];
}
function chatChips(list) {
  $('#chatChips').innerHTML = (list || pageChips()).slice(0, 5).map((c) => `<button type="button">${esc(c)}</button>`).join('');
  $$('#chatChips button').forEach((b) => (b.onclick = () => chatSend(b.textContent)));
}
function chatContext() {
  const p = S.page;
  $('#chatCtx').textContent = p.type === 'product' ? `Asking about: ${p.title}` : p.type === 'cart' ? 'Asking about: your bag' : p.type === 'order' ? `Asking about: order #${p.id}` : p.type === 'search' ? `Searching: ${p.q || ''}` : 'Ask me anything';
  chatChips();
}
// *bold* and line breaks, everything else escaped
const chatFmt = (t) => esc(t).replace(/\*([^*\n]+)\*/g, '<b>$1</b>').replace(/\n/g, '<br>');
async function chatDo(a, silent) {
  try {
    if (a.type === 'add_to_cart') return needLogin(() => addToCart(a.variantId, 1, !!a.buyNow));
    if (a.type === 'open') { location.hash = a.link; if (innerWidth < 700) { chat.open = false; $('#chat').classList.add('hide'); } return; }
    if (a.type === 'login') return openLogin();
    if (a.type === 'wishlist') return needLogin(async () => { const r = await POST('/wishlist/' + a.productId); toast(r.wish ? 'Saved to wishlist' : 'Removed from wishlist', 'ok'); });
    if (a.type === 'notify_me') return needLogin(async () => { const r = await POST('/notify-me/' + a.variantId); toast(r.message, 'ok'); });
    if (a.type === 'cancel_order') {
      if (!confirm(`Cancel order #${a.orderId}? This can't be undone.`)) return;
      await POST(`/orders/${a.orderId}/cancel`, { reason: 'Cancelled from chat' });
      chatMsg(`Order #${a.orderId} is cancelled. You'll get a WhatsApp confirmation${silent ? '' : ''}; any amount paid is refunded automatically.`, 'b');
      if (location.hash.startsWith('#/orders')) route();
    }
  } catch (e) { chatMsg(e.message, 'b'); }
}
function chatMsg(text, who, r = {}, replay = false) {
  const d = document.createElement('div'); d.className = 'm ' + who;
  d.innerHTML = who === 'b' ? chatFmt(text) : esc(text);
  if (r.cards && r.cards.length) {
    const row = document.createElement('div'); row.className = 'ccards';
    for (const c of r.cards) {
      const el = document.createElement('div'); el.className = 'ccard';
      el.innerHTML = `<a href="#/p/${esc(c.slug)}">${c.image ? `<img src="${esc(c.image)}" alt="" loading="lazy">` : ''}<span class="ct">${esc(c.title)}</span></a>
        <span class="cp"><b>${inr(c.price)}</b>${c.mrp > c.price ? ` <s>${inr(c.mrp)}</s> <em>${c.off}% off</em>` : ''}</span>
        <span class="cr">${c.rating ? `${c.rating}★ (${c.ratings})` : 'New'}${c.inStock ? (c.fewLeft ? ` · only ${c.fewLeft} left` : '') : ' · out of stock'}</span>`;
      const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'btn-s';
      if (c.inStock && c.variantId) { btn.textContent = 'Add to bag'; btn.onclick = () => chatDo({ type: 'add_to_cart', variantId: c.variantId }); }
      else { btn.textContent = c.inStock ? 'Choose size' : 'View'; btn.onclick = () => chatDo({ type: 'open', link: '#/p/' + c.slug }); }
      el.appendChild(btn); row.appendChild(el);
    }
    d.appendChild(row);
  }
  for (const a of r.actions || []) {
    if (a.auto || a.type === 'ticket') continue;
    const b = document.createElement('button'); b.type = 'button'; b.className = 'btn-s mt cact' + (a.type === 'cancel_order' ? ' danger' : '');
    b.textContent = a.label || (a.type === 'add_to_cart' ? 'Add to bag' : 'Open'); b.onclick = () => chatDo(a);
    d.appendChild(b);
  }
  $('#chatMsgs').appendChild(d); $('#chatMsgs').scrollTop = 1e9;
  if (!replay) { chat.log.push({ text, who, r: { cards: r.cards, actions: (r.actions || []).filter((a) => !a.auto) } }); chatSave(); }
}
async function chatSend(text) {
  text = String(text || '').trim();
  if (!text) return;
  chatMsg(text, 'u'); track('chat_message', { query: text.slice(0, 200) });
  const typing = document.createElement('div'); typing.className = 'm b typing'; typing.innerHTML = '<i></i><i></i><i></i>';
  $('#chatMsgs').appendChild(typing); $('#chatMsgs').scrollTop = 1e9;
  try {
    const page = { ...S.page, pincode: S.pincode };
    const msg = S.pincode && !/\b\d{6}\b/.test(text) && /deliver|reach|arrive|pincode|kab/i.test(text) ? text + ' ' + S.pincode : text;
    const r = await POST('/chat', { message: msg, page, session: chat.session });
    typing.remove();
    chatMsg(r.text, 'b', r);
    for (const a of r.actions || []) if (a.auto) chatDo(a, true);
    chatChips(r.chips);
  } catch (e) { typing.remove(); chatMsg(e.message, 'b'); }
}
function chatToggle(open) {
  chat.open = open === undefined ? !chat.open : open;
  $('#chat').classList.toggle('hide', !chat.open);
  if (!chat.open) return;
  track('chat_open');
  if (!$('#chatMsgs').children.length) {
    if (chat.log.length) chat.log.forEach((m) => chatMsg(m.text, m.who, m.r || {}, true));
    else chatMsg(`Hi${S.user ? ' ' + S.user.name.split(' ')[0] : ''}! 👋 I can find products, compare them, check delivery, add to your bag, and track, cancel or return orders. Ask in English or Hinglish.`, 'b');
  }
  chatContext(); $('#chatIn').focus();
}
$('#chatBtn').onclick = () => chatToggle();
$('#chatClose') && ($('#chatClose').onclick = () => chatToggle(false));
$('#chatClear') && ($('#chatClear').onclick = () => { chat.log = []; chatSave(); $('#chatMsgs').innerHTML = ''; chatToggle(true); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && chat.open) chatToggle(false); });
$('#chatForm').onsubmit = (e) => { e.preventDefault(); const v = $('#chatIn').value; $('#chatIn').value = ''; chatSend(v); };

// ---------------- shared bits ----------------
function stars(r) { return `<span class="stars">${Number(r || 0).toFixed(1)} ${ic('star', 11)}</span>`; }
function pcard(c) {
  const eta = c.type === 'digital' ? 'Instant delivery by email' : c.type === 'service' ? 'Slots from tomorrow' : `Delivery by ${dd(Date.now() + 3 * 864e5)}`;
  return `<a class="pcard ${c.inStock ? '' : 'oos'}" href="#/p/${c.slug}">
    <div class="imgw"><button class="wish" title="Add to wishlist" aria-label="Add to wishlist" onclick="event.preventDefault();event.stopPropagation();needLogin(async()=>{const r=await POST('/wishlist/${c.id}');toast(r.wish?'Saved to wishlist':'Removed from wishlist');this.classList.toggle('on',r.wish);this.innerHTML=ic(r.wish?'heartFill':'heart',18)})">${ic('heart', 18)}</button>
    ${!c.inStock ? '<span class="tag oos">Out of stock</span>' : c.flash ? '<span class="tag flash">Deal of the day</span>' : c.sold >= 380 ? '<span class="tag best">Bestseller</span>' : ''}
    <img src="${esc(c.image)}" alt="${esc(c.title)}" loading="lazy"></div><div class="in"><span class="br">${esc(c.brand)}</span><span class="t">${esc(c.title)}</span>
    ${c.ratings ? `<span>${stars(c.rating)} <span class="xs mu">(${Number(c.ratings).toLocaleString('en-IN')})</span></span>` : ''}
    <span><span class="price">${inr(c.price)}</span>${c.off ? `<span class="mrp">${inr(c.mrp)}</span><span class="off">${c.off}% off</span>` : ''}</span>
    ${c.fewLeft ? `<span class="few">Only ${c.fewLeft} left in stock</span>` : c.inStock ? `<span class="eta">${ic('truck', 14)} ${eta}</span>` : ''}</div></a>`;
}
async function addToCart(variantId, qty = 1, buyNow = false) {
  const r = await POST('/cart', { variantId, qty });
  S.cartCount = r.count; const el = $('#cartCount'); if (el) el.textContent = r.count;
  toast(r.note ? `Added to bag. ${r.note}` : 'Added to bag', 'ok');
  if (buyNow) location.hash = '#/checkout';
}

(async function boot() {
  header();
  try { S.config = await GET('/config'); } catch {}
  S.cats = await GET('/categories');
  $('#catNav').innerHTML = S.cats.map((c) => `<a href="#/c/${c.slug}">${esc(c.name)}</a>`).join('');
  if (typeof renderFooter === 'function') renderFooter(); // footer "Shop" column needs the categories
  const free = S.config.freeDeliveryAbove || 499;
  $('#announce').innerHTML = `<span>${ic('truck', 15)} <b>Free delivery</b> above ₹${free}</span><span>${ic('return', 15)} Easy returns &amp; free pickup</span><span>${ic('whatsapp', 15)} Order updates on WhatsApp</span><span>${ic('tag', 15)} New here? Use <b>WELCOME10</b></span>`;
  if (S.token) { try { const me = await GET('/auth/me'); S.user = me.user; localStorage.setItem('us_user', JSON.stringify(me.user)); header(); } catch {} }
  refreshCart();
  route();
})();
