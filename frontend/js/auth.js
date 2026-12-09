/* ==========================================================================
   PlantCare — auth.js
   Prototype authentication stored in this browser's localStorage.
   Passwords are hashed with PBKDF2 (Web Crypto API) and never stored in
   plain text. This is NOT production-grade security: anyone with access to
   the browser profile can read or delete the stored data.
   ========================================================================== */
(function () {
  'use strict';

  const Utils = window.PlantCareUtils;
  const UI = window.PlantCareUI;
  const Storage = window.PlantCareStorage;

  /* ------------------------------------------------------------------------
     Configuration
     AUTH_PAGES_READY: set to true once login.html and register.html contain
     their forms (Stage 2). While false, index.html opens a clearly labelled
     demo account instead of redirecting to an empty login page.
     ------------------------------------------------------------------------ */
  const CONFIG = {
    AUTH_PAGES_READY: false,
    loginPage: 'login.html',
    registerPage: 'register.html',
    appPage: 'index.html',
    pbkdf2Iterations: 150000
  };

  const DEMO_USER = {
    id: 'user_demo',
    name: 'Demo Gardener',
    email: 'demo@plantcare.local',
    isDemo: true
  };

  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

  function cryptoAvailable() {
    return !!(window.crypto && window.crypto.subtle && typeof window.crypto.subtle.importKey === 'function' &&
              (window.isSecureContext !== false));
  }

  function toHex(buffer) {
    return Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, '0')).join('');
  }

  function randomSalt() {
    const bytes = new Uint8Array(16);
    window.crypto.getRandomValues(bytes);
    return toHex(bytes);
  }

  async function hashPassword(password, salt, iterations) {
    const enc = new TextEncoder();
    const key = await window.crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
    const bits = await window.crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt: enc.encode(salt), iterations: iterations || CONFIG.pbkdf2Iterations, hash: 'SHA-256' },
      key,
      256
    );
    return toHex(bits);
  }

  // Constant-time-ish string comparison
  function safeEqual(a, b) {
    if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
    return diff === 0;
  }

  function publicUser(user) {
    if (!user) return null;
    return {
      id: user.id,
      name: user.name,
      email: user.email,
      location: user.location || '',
      createdAt: user.createdAt,
      isDemo: !!user.isDemo
    };
  }

  /* ---- Validation ---- */
  function validateName(name) {
    const v = String(name || '').trim();
    if (!v) return 'Please enter your name.';
    if (v.length < 2) return 'Name must be at least 2 characters.';
    if (v.length > 60) return 'Name must be 60 characters or fewer.';
    if (!/[A-Za-zÀ-ɏऀ-ॿ]/.test(v)) return 'Name must contain letters.';
    return '';
  }

  function validateEmail(email) {
    const v = String(email || '').trim();
    if (!v) return 'Please enter your email address.';
    if (!EMAIL_RE.test(v) || v.length > 120) return 'Please enter a valid email address.';
    return '';
  }

  function validatePassword(password) {
    const v = String(password || '');
    if (!v) return 'Please choose a password.';
    if (v.length < 8) return 'Password must be at least 8 characters.';
    if (!/[A-Za-z]/.test(v) || !/\d/.test(v)) return 'Use at least one letter and one number.';
    if (v.length > 128) return 'Password is too long.';
    return '';
  }

  /* ---- Core API ---- */
  const Auth = {
    CONFIG,
    validateName,
    validateEmail,
    validatePassword,
    cryptoAvailable,

    currentUser() {
      const session = Storage.getSession();
      if (!session) return null;
      return publicUser(Storage.getUser(session.userId));
    },

    // Returns the signed-in user, or redirects to the login page.
    requireAuth() {
      const user = Auth.currentUser();
      if (user) return user;
      if (Storage.getSession()) Storage.clearSession(); // session pointed at a missing user

      if (!CONFIG.AUTH_PAGES_READY) return Auth.startDemoSession();

      const next = encodeURIComponent(window.location.hash || '');
      window.location.replace(CONFIG.loginPage + (next ? '?next=' + next : ''));
      return null;
    },

    startDemoSession() {
      if (!Storage.getUser(DEMO_USER.id)) {
        Storage.addUser(Object.assign({}, DEMO_USER, {
          passwordHash: null,
          salt: null,
          location: '',
          createdAt: new Date().toISOString()
        }));
      }
      Storage.setSession(DEMO_USER.id);
      Storage.ensureUserData(DEMO_USER.id);
      return publicUser(Storage.getUser(DEMO_USER.id));
    },

    async register(input) {
      const data = input || {};
      const errors = {};
      const nameErr = validateName(data.name);
      const emailErr = validateEmail(data.email);
      const passErr = validatePassword(data.password);
      if (nameErr) errors.name = nameErr;
      if (emailErr) errors.email = emailErr;
      if (passErr) errors.password = passErr;
      if (!data.confirm) errors.confirm = 'Please confirm your password.';
      else if (data.password !== data.confirm) errors.confirm = 'Passwords do not match.';

      const email = String(data.email || '').trim().toLowerCase();
      if (!errors.email && Storage.findUserByEmail(email)) {
        errors.email = 'An account with this email already exists. Try logging in.';
      }
      if (Object.keys(errors).length) return { ok: false, errors };

      if (!cryptoAvailable()) {
        return { ok: false, message: 'Secure password hashing is unavailable. Open PlantCare through Live Server (http://localhost or 127.0.0.1), not by double-clicking the file.' };
      }

      try {
        const salt = randomSalt();
        const passwordHash = await hashPassword(data.password, salt);
        const user = Storage.addUser({
          id: Utils.uid('user'),
          name: String(data.name).trim(),
          email,
          passwordHash,
          salt,
          iterations: CONFIG.pbkdf2Iterations,
          hashAlgo: 'PBKDF2-SHA256',
          location: '',
          createdAt: new Date().toISOString()
        });
        Storage.ensureUserData(user.id);
        Storage.setSession(user.id);
        return { ok: true, user: publicUser(user) };
      } catch (err) {
        if (err && err.code === 'DUPLICATE') return { ok: false, errors: { email: err.message } };
        console.error('[PlantCare] Registration failed', err);
        return { ok: false, message: Storage.describeError(err) };
      }
    },

    async login(input) {
      const data = input || {};
      const errors = {};
      const emailErr = validateEmail(data.email);
      if (emailErr) errors.email = emailErr;
      if (!data.password) errors.password = 'Please enter your password.';
      if (Object.keys(errors).length) return { ok: false, errors };

      const generic = 'Incorrect email or password.';
      const user = Storage.findUserByEmail(data.email);
      if (!user) return { ok: false, message: generic };
      if (!user.passwordHash || !user.salt) {
        return { ok: false, message: 'This account has no password. Please create a new account.' };
      }
      if (!cryptoAvailable()) {
        return { ok: false, message: 'Secure password checking is unavailable. Open PlantCare through Live Server (http://localhost).' };
      }
      try {
        const hash = await hashPassword(data.password, user.salt, user.iterations || CONFIG.pbkdf2Iterations);
        if (!safeEqual(hash, user.passwordHash)) return { ok: false, message: generic };
        Storage.ensureUserData(user.id);
        Storage.setSession(user.id);
        return { ok: true, user: publicUser(user) };
      } catch (err) {
        console.error('[PlantCare] Login failed', err);
        return { ok: false, message: 'Could not sign you in. Please try again.' };
      }
    },

    logout() {
      const user = Auth.currentUser();
      if (!CONFIG.AUTH_PAGES_READY && (!user || user.isDemo)) {
        UI.toast({
          type: 'info',
          title: 'Demo session',
          text: 'Logout becomes available once the login and registration pages are added.'
        });
        return false;
      }
      Storage.clearSession();
      window.location.replace(CONFIG.loginPage);
      return true;
    },

    updateProfile(patch) {
      const user = Auth.currentUser();
      if (!user) return { ok: false, message: 'You are not signed in.' };
      const errors = {};
      const nameErr = validateName(patch.name);
      if (nameErr) errors.name = nameErr;
      const location = String(patch.location || '').trim();
      if (location.length > 60) errors.location = 'Location must be 60 characters or fewer.';
      if (Object.keys(errors).length) return { ok: false, errors };
      try {
        const updated = Storage.updateUser(user.id, { name: String(patch.name).trim(), location });
        return { ok: true, user: publicUser(updated) };
      } catch (err) {
        return { ok: false, message: Storage.describeError(err) };
      }
    },

    /* ----------------------------------------------------------------------
       Login / registration pages (login.html, register.html).
       Runs only when those forms exist. Expected element IDs:
         login.html    → #loginForm, #loginEmail, #loginPassword
         register.html → #registerForm, #registerName, #registerEmail,
                         #registerPassword, #registerConfirm
         both (optional) → #authError for general messages,
                           <small class="field-error" data-error-for="…">
       ---------------------------------------------------------------------- */
    initAuthPage() {
      const loginForm = document.getElementById('loginForm');
      const registerForm = document.getElementById('registerForm');
      if (!loginForm && !registerForm) return;

      if (Auth.currentUser() && !Auth.currentUser().isDemo) {
        window.location.replace(CONFIG.appPage);
        return;
      }

      const showGeneral = (message) => {
        const box = document.getElementById('authError');
        if (box) {
          box.textContent = message || '';
          box.hidden = !message;
        } else if (message) {
          UI.toast({ type: 'error', title: message });
        }
      };

      const setBusy = (form, busy) => {
        const btn = form.querySelector('[type="submit"]');
        if (btn) {
          btn.disabled = busy;
          btn.setAttribute('aria-busy', busy ? 'true' : 'false');
        }
      };

      const redirectAfterAuth = () => {
        const params = new URLSearchParams(window.location.search);
        const next = params.get('next') || '';
        window.location.replace(CONFIG.appPage + (/^#[a-z/_0-9-]*$/i.test(next) ? next : ''));
      };

      if (loginForm && !loginForm.dataset.bound) {
        loginForm.dataset.bound = 'true';
        loginForm.addEventListener('submit', async (event) => {
          event.preventDefault();
          UI.clearFormErrors(loginForm);
          showGeneral('');
          setBusy(loginForm, true);
          const result = await Auth.login({
            email: (document.getElementById('loginEmail') || {}).value,
            password: (document.getElementById('loginPassword') || {}).value
          });
          setBusy(loginForm, false);
          if (result.ok) return redirectAfterAuth();
          if (result.errors) {
            if (result.errors.email) UI.setFieldError('loginEmail', result.errors.email);
            if (result.errors.password) UI.setFieldError('loginPassword', result.errors.password);
            UI.focusFirstError(loginForm);
          }
          if (result.message) showGeneral(result.message);
        });
      }

      if (registerForm && !registerForm.dataset.bound) {
        registerForm.dataset.bound = 'true';
        registerForm.addEventListener('submit', async (event) => {
          event.preventDefault();
          UI.clearFormErrors(registerForm);
          showGeneral('');
          setBusy(registerForm, true);
          const result = await Auth.register({
            name: (document.getElementById('registerName') || {}).value,
            email: (document.getElementById('registerEmail') || {}).value,
            password: (document.getElementById('registerPassword') || {}).value,
            confirm: (document.getElementById('registerConfirm') || {}).value
          });
          setBusy(registerForm, false);
          if (result.ok) return redirectAfterAuth();
          const map = { name: 'registerName', email: 'registerEmail', password: 'registerPassword', confirm: 'registerConfirm' };
          if (result.errors) {
            Object.keys(result.errors).forEach((k) => UI.setFieldError(map[k], result.errors[k]));
            UI.focusFirstError(registerForm);
          }
          if (result.message) showGeneral(result.message);
        });
      }

      UI.icons();
    }
  };

  window.PlantCareAuth = Auth;

  // Auth pages load storage.js + auth.js only; wire them up automatically.
  Auth.initAuthPage();
})();