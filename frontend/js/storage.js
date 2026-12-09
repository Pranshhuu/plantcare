/* ==========================================================================
   PlantCare — storage.js
   Foundation layer. Loaded first, so it also hosts the shared helpers that
   every other module uses:
     • window.PlantCareUtils   – pure helpers (ids, dates, escaping, events)
     • window.PlantCareUI      – shared UI primitives (toast, modal, confirm…)
     • window.PlantCareStorage – the ONLY code that touches localStorage,
                                 plus debounced backend sync of plants and
                                 schedules (POST /api/sync)
   ========================================================================== */
(function () {
  'use strict';

  /* ------------------------------------------------------------------------
     1. Utilities
     ------------------------------------------------------------------------ */
  const ACTIVITIES = {
    water:     { key: 'water',     label: 'Watering',    verb: 'Water',     past: 'Watered',    icon: 'droplets' },
    fertilize: { key: 'fertilize', label: 'Fertilizing', verb: 'Fertilize', past: 'Fertilized', icon: 'flask-conical' },
    prune:     { key: 'prune',     label: 'Pruning',     verb: 'Prune',     past: 'Pruned',     icon: 'scissors' }
  };

  const CATEGORIES = ['Indoor', 'Outdoor', 'Succulent', 'Flowering', 'Tropical', 'Herb', 'Vegetable'];

  // Local photo library (files live in frontend/assets/images/)
  const PRESET_IMAGES = [
    { id: 'monstera',        name: 'Monstera',        src: 'assets/images/monstera.jpg' },
    { id: 'snake-plant',     name: 'Snake plant',     src: 'assets/images/snake-plant.jpg' },
    { id: 'fiddle-leaf-fig', name: 'Fiddle leaf fig', src: 'assets/images/fiddle-leaf-fig.jpg' },
    { id: 'pothos',          name: 'Pothos',          src: 'assets/images/pothos.jpg' },
    { id: 'peace-lily',      name: 'Peace lily',      src: 'assets/images/peace-lily.jpg' },
    { id: 'aloe-vera',       name: 'Aloe vera',       src: 'assets/images/aloe-vera.jpg' }
  ];

  const listeners = {};
  const pad = (n) => String(n).padStart(2, '0');

  const Utils = {
    ACTIVITIES,
    CATEGORIES,
    PRESET_IMAGES,

    uid(prefix) {
      let rand = '';
      if (window.crypto && typeof window.crypto.getRandomValues === 'function') {
        const bytes = new Uint8Array(8);
        window.crypto.getRandomValues(bytes);
        rand = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
      } else {
        rand = Math.random().toString(16).slice(2, 18);
      }
      return (prefix || 'id') + '_' + Date.now().toString(36) + rand.slice(0, 10);
    },

    esc(value) {
      return String(value === undefined || value === null ? '' : value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    },

    activity(key) {
      return ACTIVITIES[key] || ACTIVITIES.water;
    },

    isActivity(key) {
      return Object.prototype.hasOwnProperty.call(ACTIVITIES, key);
    },

    /* ---- Dates (all calendar dates are local "YYYY-MM-DD" strings) ---- */
    toISODate(date) {
      return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate());
    },

    todayISO() {
      return Utils.toISODate(new Date());
    },

    isValidISODate(value) {
      if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
      const d = Utils.parseISODate(value);
      return !!d && Utils.toISODate(d) === value;
    },

    parseISODate(value) {
      if (typeof value !== 'string') return null;
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
      if (!m) return null;
      const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
      return isNaN(d.getTime()) ? null : d;
    },

    addDays(iso, days) {
      const d = Utils.parseISODate(iso) || new Date();
      d.setDate(d.getDate() + Number(days || 0));
      return Utils.toISODate(d);
    },

    // Whole days from a → b (positive when b is later)
    diffDays(a, b) {
      const da = Utils.parseISODate(a);
      const db = Utils.parseISODate(b);
      if (!da || !db) return 0;
      return Math.round((Date.UTC(db.getFullYear(), db.getMonth(), db.getDate()) -
                         Date.UTC(da.getFullYear(), da.getMonth(), da.getDate())) / 86400000);
    },

    // ISO timestamp → local calendar date
    dateOf(timestamp) {
      const d = new Date(timestamp);
      return isNaN(d.getTime()) ? '' : Utils.toISODate(d);
    },

    formatDate(iso, options) {
      const d = Utils.parseISODate(iso);
      if (!d) return '—';
      return d.toLocaleDateString(undefined, options || { day: 'numeric', month: 'short', year: 'numeric' });
    },

    formatTime(timestamp) {
      const d = new Date(timestamp);
      if (isNaN(d.getTime())) return '';
      return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    },

    relativeDue(iso) {
      const diff = Utils.diffDays(Utils.todayISO(), iso);
      if (diff === 0) return 'Today';
      if (diff === 1) return 'Tomorrow';
      if (diff === -1) return '1 day overdue';
      if (diff < 0) return Math.abs(diff) + ' days overdue';
      if (diff < 7) return 'In ' + diff + ' days';
      return Utils.formatDate(iso, { day: 'numeric', month: 'short' });
    },

    shortDue(iso) {
      const diff = Utils.diffDays(Utils.todayISO(), iso);
      if (diff === 0) return 'Today';
      if (diff === 1) return 'Tomorrow';
      if (diff < 0) return Math.abs(diff) + 'd late';
      return 'in ' + diff + 'd';
    },

    timeAgo(timestamp) {
      const t = new Date(timestamp).getTime();
      if (isNaN(t)) return '';
      const secs = Math.max(0, Math.round((Date.now() - t) / 1000));
      if (secs < 60) return 'Just now';
      const mins = Math.round(secs / 60);
      if (mins < 60) return mins + ' min ago';
      const hrs = Math.round(mins / 60);
      if (hrs < 24) return hrs + (hrs === 1 ? ' hour ago' : ' hours ago');
      const days = Utils.diffDays(Utils.dateOf(timestamp), Utils.todayISO());
      if (days <= 1) return 'Yesterday';
      if (days < 7) return days + ' days ago';
      return Utils.formatDate(Utils.dateOf(timestamp));
    },

    /* ---- Schedule status (shared by every module) ---- */
    scheduleStatus(schedule) {
      if (!schedule || schedule.active === false) return 'completed';
      const diff = Utils.diffDays(Utils.todayISO(), schedule.nextDue);
      if (diff < 0) return 'overdue';
      if (diff === 0) return 'today';
      return 'upcoming';
    },

    statusLabel(status) {
      return { overdue: 'Overdue', today: 'Due today', upcoming: 'Upcoming', completed: 'Completed' }[status] || 'Upcoming';
    },

    initials(name) {
      const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
      if (!parts.length) return '—';
      return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
    },

    firstName(name) {
      return String(name || '').trim().split(/\s+/)[0] || 'Gardener';
    },

    // Only allow local library paths and inline image data — never arbitrary URLs.
    safeImage(src) {
      if (typeof src !== 'string') return '';
      if (/^data:image\/(png|jpe?g|webp|gif);base64,[a-z0-9+/=]+$/i.test(src)) return src;
      if (/^assets\/images\/[a-z0-9._-]+\.(jpe?g|png|webp)$/i.test(src)) return src;
      return '';
    },

    debounce(fn, wait) {
      let t = null;
      return function () {
        const args = arguments;
        clearTimeout(t);
        t = setTimeout(() => fn.apply(null, args), wait);
      };
    },

    /* ---- Tiny event bus (lets modules talk without importing each other) ---- */
    on(event, handler) {
      (listeners[event] = listeners[event] || []).push(handler);
    },

    emit(event, payload) {
      (listeners[event] || []).slice().forEach((handler) => {
        try { handler(payload); } catch (err) { console.error('[PlantCare] listener error for', event, err); }
      });
    }
  };

  /* ------------------------------------------------------------------------
     2. Shared UI primitives
     ------------------------------------------------------------------------ */
  let iconFrame = null;
  let confirmResolver = null;

  const UI = {
    $(selector, root) { return (root || document).querySelector(selector); },
    $$(selector, root) { return Array.from((root || document).querySelectorAll(selector)); },

    // Render Lucide icons once per frame, whatever the number of calls.
    icons() {
      if (iconFrame) return;
      const run = () => {
        iconFrame = null;
        if (window.lucide && typeof window.lucide.createIcons === 'function') {
          try { window.lucide.createIcons(); } catch (err) { console.warn('[PlantCare] Lucide failed', err); }
        }
      };
      iconFrame = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(run) : setTimeout(run, 0);
    },

    icon(name) {
      return '<i data-lucide="' + Utils.esc(name) + '"></i>';
    },

    setText(id, value) {
      const el = document.getElementById(id);
      if (el) el.textContent = value;
    },

    toast(options) {
      const opts = typeof options === 'string' ? { title: options } : (options || {});
      const container = document.getElementById('toastContainer');
      if (!container) { console.log('[PlantCare]', opts.title, opts.text || ''); return; }
      const type = opts.type || 'success';
      const iconName = { success: 'circle-check', error: 'circle-x', warning: 'triangle-alert', info: 'info' }[type] || 'info';
      const toast = document.createElement('div');
      toast.className = 'toast toast--' + type;
      toast.setAttribute('role', type === 'error' ? 'alert' : 'status');
      toast.innerHTML =
        '<span class="toast__icon">' + UI.icon(iconName) + '</span>' +
        '<div class="toast__body"><p class="toast__title">' + Utils.esc(opts.title || '') + '</p>' +
        (opts.text ? '<p class="toast__text">' + Utils.esc(opts.text) + '</p>' : '') + '</div>' +
        '<button class="toast__close" type="button" aria-label="Dismiss">' + UI.icon('x') + '</button>';
      const remove = () => {
        if (!toast.isConnected) return;
        toast.classList.add('is-leaving');
        setTimeout(() => toast.remove(), 300);
      };
      toast.querySelector('.toast__close').addEventListener('click', remove);
      container.appendChild(toast);
      while (container.children.length > 4) container.firstElementChild.remove();
      UI.icons();
      setTimeout(remove, opts.duration || (type === 'error' ? 6000 : 4000));
    },

    /* ---- Modals ---- */
    openModal(id) {
      const modal = document.getElementById(id);
      if (!modal) return;
      UI.closeAllPopovers();
      modal.classList.add('is-open');
      modal.setAttribute('aria-hidden', 'false');
      document.body.classList.add('modal-open');
      UI.icons();
      setTimeout(() => {
        const focusable = modal.querySelector('input:not([type="hidden"]):not([disabled]):not(.file-input-hidden), select, textarea, #confirmOk');
        if (focusable) focusable.focus({ preventScroll: true });
      }, 60);
    },

    closeModal(id) {
      const modal = typeof id === 'string' ? document.getElementById(id) : id;
      if (!modal || !modal.classList.contains('is-open')) return;
      modal.classList.remove('is-open');
      modal.setAttribute('aria-hidden', 'true');
      if (modal.id === 'confirmModal' && confirmResolver) {
        const resolve = confirmResolver;
        confirmResolver = null;
        resolve(false);
      }
      if (!document.querySelector('.modal.is-open')) document.body.classList.remove('modal-open');
    },

    topModal() {
      const open = UI.$$('.modal.is-open');
      return open.length ? open[open.length - 1] : null;
    },

    confirm(options) {
      const opts = options || {};
      UI.setText('confirmTitle', opts.title || 'Are you sure?');
      UI.setText('confirmMessage', opts.message || 'This action cannot be undone.');
      const okBtn = document.getElementById('confirmOk');
      if (!okBtn) return Promise.resolve(window.confirm(opts.message || 'Are you sure?'));
      okBtn.textContent = opts.confirmText || 'Delete';
      okBtn.className = 'btn ' + (opts.tone === 'primary' ? 'btn--primary' : 'btn--danger');
      if (confirmResolver) confirmResolver(false);
      return new Promise((resolve) => {
        confirmResolver = resolve;
        UI.openModal('confirmModal');
      });
    },

    // Called by app.js when #confirmOk is clicked
    resolveConfirm() {
      const resolve = confirmResolver;
      confirmResolver = null;
      UI.closeModal('confirmModal');
      if (resolve) resolve(true);
    },

    closeAllPopovers() {
      const panel = document.getElementById('notifPanel');
      if (panel) panel.hidden = true;
      const toggle = document.getElementById('notifToggle');
      if (toggle) toggle.setAttribute('aria-expanded', 'false');
      const results = document.getElementById('searchResults');
      if (results) results.hidden = true;
    },

    /* ---- Forms ---- */
    setFieldError(fieldId, message) {
      const errorEl = document.querySelector('[data-error-for="' + fieldId + '"]');
      if (errorEl) errorEl.textContent = message || '';
      const input = document.getElementById(fieldId);
      const field = input ? input.closest('.field') : (errorEl ? errorEl.closest('.field') : null);
      if (field) field.classList.toggle('has-error', !!message);
    },

    clearFormErrors(form) {
      if (!form) return;
      UI.$$('.field-error', form).forEach((el) => { el.textContent = ''; });
      UI.$$('.field.has-error', form).forEach((el) => el.classList.remove('has-error'));
    },

    focusFirstError(form) {
      const field = form && form.querySelector('.field.has-error input, .field.has-error select, .field.has-error textarea');
      if (field) field.focus();
    },

    /* ---- Reusable markup ---- */
    emptyState(opts) {
      const o = opts || {};
      const action = o.actionText
        ? '<button class="btn btn--primary btn--sm" type="button" data-action="' + Utils.esc(o.action || '') + '"' +
          (o.actionAttrs || '') + '>' + UI.icon(o.actionIcon || 'plus') + Utils.esc(o.actionText) + '</button>'
        : '';
      return '<div class="empty-state' + (o.compact ? ' empty-state--compact' : '') + '">' +
        '<div class="empty-state__art">' + UI.icon(o.icon || 'sprout') + '</div>' +
        '<h4 class="empty-state__title">' + Utils.esc(o.title || 'Nothing here yet') + '</h4>' +
        (o.text ? '<p class="empty-state__text">' + Utils.esc(o.text) + '</p>' : '') +
        action + '</div>';
    },

    // Thumbnail <img> with automatic fallback (see handleImageError)
    thumb(src, alt, extraClass) {
      const safe = Utils.safeImage(src);
      const cls = 'thumb' + (extraClass ? ' ' + extraClass : '');
      if (!safe) return '<span class="' + cls + ' thumb-fallback">' + UI.icon('leaf') + '</span>';
      return '<img class="' + cls + '" src="' + Utils.esc(safe) + '" alt="' + Utils.esc(alt || '') + '" loading="lazy" data-fallback="thumb" />';
    },

    // Full-bleed media image for cards and the detail page
    media(src, alt) {
      const safe = Utils.safeImage(src);
      if (!safe) return '<div class="media-fallback">' + UI.icon('leaf') + '</div>';
      return '<img src="' + Utils.esc(safe) + '" alt="' + Utils.esc(alt || '') + '" loading="lazy" data-fallback="media" />';
    },

    activityChip(activityKey) {
      const a = Utils.activity(activityKey);
      return '<span class="activity-chip activity-chip--' + a.key + '">' + UI.icon(a.icon) + a.label + '</span>';
    },

    statusBadge(status, label) {
      return '<span class="status-badge status-badge--' + Utils.esc(status) + '">' + Utils.esc(label || Utils.statusLabel(status)) + '</span>';
    },

    // Replaces a broken image with the botanical fallback (one global handler)
    handleImageError(event) {
      const img = event.target;
      if (!img || img.tagName !== 'IMG' || !img.dataset || !img.dataset.fallback) return;
      const kind = img.dataset.fallback;
      const replacement = document.createElement(kind === 'media' ? 'div' : 'span');
      if (kind === 'media') {
        replacement.className = 'media-fallback';
      } else {
        replacement.className = (img.className || 'thumb') + ' thumb-fallback';
      }
      replacement.innerHTML = UI.icon('leaf');
      img.replaceWith(replacement);
      UI.icons();
    }
  };

  /* ------------------------------------------------------------------------
     3. Storage
     ------------------------------------------------------------------------ */
  const PREFIX = 'plantcare.v1.';
  const KEYS = {
    users: PREFIX + 'users',
    session: PREFIX + 'session',
    data: (userId) => PREFIX + 'data.' + userId,
    backup: (key) => PREFIX + 'backup.' + key.replace(PREFIX, '') + '.' + Date.now()
  };

  class StorageError extends Error {
    constructor(code, message) {
      super(message);
      this.name = 'StorageError';
      this.code = code;
    }
  }

  let available = null;
  let currentUserId = null;
  const memoryFallback = {};
  const recoveries = [];

  function storageAvailable() {
    if (available !== null) return available;
    try {
      const probe = PREFIX + '__probe__';
      window.localStorage.setItem(probe, '1');
      window.localStorage.removeItem(probe);
      available = true;
    } catch (err) {
      available = false;
      console.warn('[PlantCare] localStorage unavailable — data will not persist this session.', err);
    }
    return available;
  }

  function rawGet(key) {
    if (!storageAvailable()) return Object.prototype.hasOwnProperty.call(memoryFallback, key) ? memoryFallback[key] : null;
    try { return window.localStorage.getItem(key); } catch (err) { return null; }
  }

  function rawSet(key, value) {
    if (!storageAvailable()) { memoryFallback[key] = value; return; }
    try {
      window.localStorage.setItem(key, value);
    } catch (err) {
      const isQuota = err && (err.name === 'QuotaExceededError' || err.code === 22 || err.code === 1014 ||
                              err.name === 'NS_ERROR_DOM_QUOTA_REACHED');
      throw new StorageError(isQuota ? 'QUOTA' : 'WRITE',
        isQuota ? 'Browser storage is full. Remove some plant photos or use library images.'
                : 'Could not save to browser storage.');
    }
  }

  function rawRemove(key) {
    if (!storageAvailable()) { delete memoryFallback[key]; return; }
    try { window.localStorage.removeItem(key); } catch (err) { /* ignore */ }
  }

  // Parse JSON safely. Corrupt values are backed up (never silently discarded).
  function readJSON(key, fallback) {
    const raw = rawGet(key);
    if (raw === null || raw === undefined || raw === '') return fallback;
    try {
      return JSON.parse(raw);
    } catch (err) {
      // Back up once, then replace the unreadable value so it is not re-processed on every read.
      try {
        rawSet(KEYS.backup(key), raw);
        rawSet(key, JSON.stringify(fallback));
      } catch (e) { /* backup best-effort */ }
      recoveries.push(key);
      console.warn('[PlantCare] Corrupted data in "' + key + '" was backed up and reset.');
      return fallback;
    }
  }

  function writeJSON(key, value) {
    rawSet(key, JSON.stringify(value));
  }

  /* ---- Record normalisation (defensive against hand-edited or old data) ---- */
  const str = (v, max) => (typeof v === 'string' ? v : (v === undefined || v === null ? '' : String(v))).slice(0, max || 1000);
  const ts = (v) => (v && !isNaN(new Date(v).getTime()) ? new Date(v).toISOString() : new Date().toISOString());

  function normalizePlant(p) {
    if (!p || typeof p !== 'object' || !p.id || !p.name) return null;
    return {
      id: str(p.id, 80),
      name: str(p.name, 50),
      category: CATEGORIES.includes(p.category) ? p.category : 'Indoor',
      location: str(p.location, 50),
      plantedOn: Utils.isValidISODate(p.plantedOn) ? p.plantedOn : Utils.todayISO(),
      notes: str(p.notes, 400),
      image: Utils.safeImage(p.image),
      createdAt: ts(p.createdAt),
      updatedAt: ts(p.updatedAt || p.createdAt)
    };
  }

  function normalizeSchedule(s) {
    if (!s || typeof s !== 'object' || !s.id || !s.plantId || !Utils.isActivity(s.activity)) return null;
    const interval = Math.round(Number(s.intervalDays));
    return {
      id: str(s.id, 80),
      plantId: str(s.plantId, 80),
      activity: s.activity,
      intervalDays: interval >= 1 && interval <= 365 ? interval : 7,
      nextDue: Utils.isValidISODate(s.nextDue) ? s.nextDue : Utils.todayISO(),
      recurring: s.recurring !== false,
      notes: str(s.notes, 200),
      active: s.active !== false,
      lastCompleted: s.lastCompleted ? ts(s.lastCompleted) : null,
      completedAt: s.completedAt ? ts(s.completedAt) : null,
      createdAt: ts(s.createdAt),
      updatedAt: ts(s.updatedAt || s.createdAt)
    };
  }

  function normalizeLog(l) {
    if (!l || typeof l !== 'object' || !l.id || !Utils.isActivity(l.activity)) return null;
    return {
      id: str(l.id, 80),
      scheduleId: str(l.scheduleId, 80),
      plantId: str(l.plantId, 80),
      plantName: str(l.plantName || 'Unknown plant', 50),
      activity: l.activity,
      dueDate: Utils.isValidISODate(l.dueDate) ? l.dueDate : Utils.dateOf(l.completedAt),
      completedAt: ts(l.completedAt),
      status: l.status === 'late' ? 'late' : 'completed',
      note: str(l.note, 200)
    };
  }

  function normalizeNotification(n) {
    if (!n || typeof n !== 'object' || !n.id || !n.title) return null;
    return {
      id: str(n.id, 80),
      key: str(n.key, 200),
      type: ['alert', 'reminder', 'success', 'info'].includes(n.type) ? n.type : 'info',
      title: str(n.title, 120),
      text: str(n.text, 300),
      link: typeof n.link === 'string' && n.link.startsWith('#') ? n.link : '',
      read: !!n.read,
      createdAt: ts(n.createdAt)
    };
  }

  function emptyData() {
    return { version: 1, plants: [], schedules: [], logs: [], notifications: [], meta: { seeded: false } };
  }

  function normalizeData(raw) {
    const data = emptyData();
    if (!raw || typeof raw !== 'object') return data;
    const list = (arr, fn) => (Array.isArray(arr) ? arr.map(fn).filter(Boolean) : []);
    data.plants = list(raw.plants, normalizePlant);
    data.schedules = list(raw.schedules, normalizeSchedule);
    data.logs = list(raw.logs, normalizeLog);
    data.notifications = list(raw.notifications, normalizeNotification);
    data.meta = raw.meta && typeof raw.meta === 'object' ? Object.assign({ seeded: false }, raw.meta) : { seeded: false };
    return data;
  }

  function requireUser() {
    if (!currentUserId) throw new StorageError('NO_USER', 'No user is signed in.');
    return currentUserId;
  }

  function loadData() {
    return normalizeData(readJSON(KEYS.data(requireUser()), null));
  }

  // All writes go through mutate(): read → change → write in one step.
  // If plants or schedules changed, a backend sync is scheduled afterwards.
  function mutate(changeFn) {
    const data = loadData();
    const before = syncSignature(data);
    const result = changeFn(data);
    writeJSON(KEYS.data(currentUserId), data);
    if (syncSignature(data) !== before) markSyncDirty();
    return result;
  }

  /* ---- Demo data (dates are relative to today so the demo always looks live) ---- */
  function buildDemoData() {
    const today = Utils.todayISO();
    const now = Date.now();
    const daysAgoISO = (n, hour) => {
      const d = new Date(now);
      d.setDate(d.getDate() - n);
      d.setHours(hour || 9, 15, 0, 0);
      return d.toISOString();
    };
    const plantSeeds = [
      { key: 'monstera', name: 'Monstera Deliciosa', category: 'Tropical', location: 'Living room window', age: 240,
        notes: 'Bright, indirect light. Wipe the leaves monthly and rotate every two weeks.' },
      { key: 'snake-plant', name: 'Snake Plant', category: 'Indoor', location: 'Bedroom corner', age: 400,
        notes: 'Very drought tolerant — let the soil dry out completely between waterings.' },
      { key: 'fiddle-leaf-fig', name: 'Fiddle Leaf Fig', category: 'Indoor', location: 'Study, east window', age: 150,
        notes: 'Dislikes being moved. Keep away from cold drafts.' },
      { key: 'pothos', name: 'Golden Pothos', category: 'Tropical', location: 'Kitchen shelf', age: 90,
        notes: 'Trailing vines — pinch back to keep it bushy.' },
      { key: 'peace-lily', name: 'Peace Lily', category: 'Flowering', location: 'Hallway', age: 200,
        notes: 'Droops dramatically when thirsty and perks up within hours of watering.' },
      { key: 'aloe-vera', name: 'Aloe Vera', category: 'Succulent', location: 'Balcony ledge', age: 320,
        notes: 'Full sun. Water deeply but rarely.' }
    ];
    const plants = plantSeeds.map((p, i) => ({
      id: Utils.uid('plant'),
      name: p.name,
      category: p.category,
      location: p.location,
      plantedOn: Utils.addDays(today, -p.age),
      notes: p.notes,
      image: 'assets/images/' + p.key + '.jpg',
      createdAt: daysAgoISO(30 - i * 3),
      updatedAt: daysAgoISO(30 - i * 3)
    }));

    // [plantIndex, activity, interval, offset of nextDue from today]
    const scheduleSeeds = [
      [0, 'water', 7, 0], [0, 'fertilize', 30, 6], [0, 'prune', 60, 21],
      [1, 'water', 14, 3], [1, 'fertilize', 60, -2],
      [2, 'water', 7, -1], [2, 'fertilize', 30, 12],
      [3, 'water', 5, 0], [3, 'prune', 30, 2],
      [4, 'water', 4, 1], [4, 'fertilize', 21, 9],
      [5, 'water', 14, 5]
    ];
    const schedules = scheduleSeeds.map(([pi, activity, interval, offset]) => ({
      id: Utils.uid('sched'),
      plantId: plants[pi].id,
      activity,
      intervalDays: interval,
      nextDue: Utils.addDays(today, offset),
      recurring: true,
      notes: '',
      active: true,
      lastCompleted: null,
      completedAt: null,
      createdAt: plants[pi].createdAt,
      updatedAt: plants[pi].createdAt
    }));

    // A week of history so the chart and timeline have something to show
    const logSeeds = [
      [3, 'water', 0, 1, 8], [4, 'water', 0, 1, 18], [0, 'water', 0, 2, 9], [5, 'water', 0, 2, 17],
      [2, 'fertilize', 0, 3, 10], [1, 'water', 1, 3, 19], [3, 'prune', 0, 4, 11], [4, 'water', 0, 5, 9],
      [0, 'fertilize', 0, 5, 16], [2, 'water', 2, 6, 8], [3, 'water', 0, 6, 18], [5, 'water', 0, 9, 12],
      [4, 'fertilize', 0, 12, 10], [0, 'prune', 0, 20, 15]
    ];
    const logs = logSeeds.map(([pi, activity, lateBy, daysAgo, hour]) => {
      const completedAt = daysAgoISO(daysAgo, hour);
      const sched = schedules.find((s) => s.plantId === plants[pi].id && s.activity === activity);
      return {
        id: Utils.uid('log'),
        scheduleId: sched ? sched.id : '',
        plantId: plants[pi].id,
        plantName: plants[pi].name,
        activity,
        dueDate: Utils.addDays(Utils.dateOf(completedAt), -lateBy),
        completedAt,
        status: lateBy > 0 ? 'late' : 'completed',
        note: ''
      };
    }).sort((a, b) => b.completedAt.localeCompare(a.completedAt));

    const notifications = [{
      id: Utils.uid('notif'),
      key: 'welcome',
      type: 'info',
      title: 'Welcome to PlantCare',
      text: 'Sample plants and schedules were added so you can explore. Reset or delete them anytime.',
      link: '#plants',
      read: false,
      createdAt: new Date().toISOString()
    }];

    return { version: 1, plants, schedules, logs, notifications, meta: { seeded: true, seededAt: new Date().toISOString() } };
  }

  /* ------------------------------------------------------------------------
     4. Backend sync (plants + schedules → POST /api/sync)
     localStorage stays the primary store. The backend receives a full
     snapshot of the signed-in user's plants and schedules, which replaces
     what it stored before — so deletions disappear from the backend too.
     Payload matches the backend contract exactly (server.js keeps only
     these fields): plants → { id, name }; schedules → { id, plantId,
     activity, nextDue, recurring, intervalDays, active }.
     Never sent: userId, users, passwords, emails, sessions, care history,
     notifications, notes, locations, photos.
     ------------------------------------------------------------------------ */
  const SYNC_CONFIG = {
    enabled: true,
    endpoint: 'http://localhost:5050/api/sync',
    debounceMs: 1500,          // group rapid changes into one request
    timeoutMs: 10000,          // abort requests that hang
    retryDelaysMs: [5000, 15000, 30000, 60000, 120000], // then stop until the next change / online / syncNow()
    keepaliveMaxBytes: 60000   // browsers cap keepalive request bodies at 64 KB
  };
  const SYNC_STATE_KEY = PREFIX + 'sync.state';
  // Per-tab marker: the forced initial sync runs once per tab, not on every page load.
  // (Live Server reloads the page whenever the backend writes plantcare.json inside
  // the watched project folder; forcing a sync on every load turned that into an
  // endless reload → sync → reload loop.)
  const INITIAL_SYNC_SESSION_KEY = PREFIX + 'sync.initialDone.';

  const sync = {
    status: 'idle',            // idle | scheduled | syncing | error | offline | disabled
    timer: null,
    retryTimer: null,
    inFlight: null,
    dirty: false,
    attempts: 0,
    nextRetryAt: null,
    lastSuccessAt: null,
    lastErrorAt: null,
    lastError: null,
    lastPayloadSummary: null,
    requestCount: 0,
    listenersBound: false,
    loggedFailureStreak: false,
    forceNext: false,          // initial sync: send even if this browser thinks the backend is current
    controller: null           // AbortController of the in-flight request (cancelled when sync is disabled)
  };

  function sessionFlag(key, value) {
    try {
      if (!window.sessionStorage) return null;
      if (value === undefined) return window.sessionStorage.getItem(key);
      window.sessionStorage.setItem(key, value);
    } catch (err) { /* sessionStorage blocked → fall back to change-based sync only */ }
    return null;
  }

  function syncLog(level, message, extra) {
    const fn = console[level] || console.log;
    if (extra !== undefined) fn.call(console, '[PlantCare sync] ' + message, extra);
    else fn.call(console, '[PlantCare sync] ' + message);
  }

  // FNV-1a 32-bit hash: cheap change detection for the snapshot
  function hashString(str) {
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h.toString(16).padStart(8, '0');
  }

  function toSyncPlant(p) {
    return { id: p.id, name: p.name };
  }

  function toSyncSchedule(s) {
    return {
      id: s.id,
      plantId: s.plantId,
      activity: s.activity,
      nextDue: s.nextDue,
      recurring: s.recurring,
      intervalDays: s.intervalDays,
      active: s.active
    };
  }

  // Only the agreed contract: { plants, schedules }
  function buildSyncPayload(data) {
    const plantIds = new Set(data.plants.map((p) => p.id));
    return {
      plants: data.plants.map(toSyncPlant),
      schedules: data.schedules.filter((s) => plantIds.has(s.plantId)).map(toSyncSchedule)
    };
  }

  function syncSignature(data) {
    return hashString(JSON.stringify(buildSyncPayload(data)));
  }

  function readSyncState() {
    const s = readJSON(SYNC_STATE_KEY, null);
    return s && typeof s === 'object' ? s : {};
  }

  function writeSyncState(state) {
    try { writeJSON(SYNC_STATE_KEY, state); } catch (err) { /* never block on bookkeeping */ }
  }

  function syncAvailable() {
    return SYNC_CONFIG.enabled && !!SYNC_CONFIG.endpoint && typeof window.fetch === 'function';
  }

  function currentSnapshot() {
    if (!currentUserId) return null;
    const payload = buildSyncPayload(loadData());
    const json = JSON.stringify(payload);
    return {
      userId: currentUserId,
      json,
      hash: hashString(json),
      plants: payload.plants.length,
      schedules: payload.schedules.length,
      bytes: json.length
    };
  }

  // True when the backend does not yet hold this user's latest snapshot
  function snapshotIsUnsynced(snap) {
    if (!snap) return false;
    const saved = readSyncState();
    return saved.userId !== snap.userId || saved.hash !== snap.hash || saved.endpoint !== SYNC_CONFIG.endpoint;
  }

  function setSyncStatus(status) {
    sync.status = status;
    try { Utils.emit('sync:status', Storage.syncStatus()); } catch (err) { /* ignore */ }
  }

  function clearSyncTimers() {
    clearTimeout(sync.timer);
    clearTimeout(sync.retryTimer);
    sync.timer = null;
    sync.retryTimer = null;
    sync.nextRetryAt = null;
  }

  function scheduleSync(delayMs) {
    if (!syncAvailable()) { setSyncStatus('disabled'); return; }
    clearTimeout(sync.timer);
    sync.timer = setTimeout(() => {
      sync.timer = null;
      runSync('auto').catch(() => {});
    }, typeof delayMs === 'number' ? delayMs : SYNC_CONFIG.debounceMs);
    if (!sync.inFlight) setSyncStatus('scheduled');
  }

  // Called after every local write that may affect plants or schedules.
  // Wrapped so sync problems can never interrupt a localStorage operation.
  function markSyncDirty() {
    try {
      if (!syncAvailable() || !currentUserId) return;
      sync.dirty = true;
      if (sync.inFlight) return; // a follow-up sync runs when the current one finishes
      clearTimeout(sync.retryTimer);
      sync.retryTimer = null;
      sync.nextRetryAt = null;
      sync.attempts = 0;         // a new change starts a fresh retry cycle
      scheduleSync();
    } catch (err) {
      syncLog('warn', 'Could not schedule sync.', err);
    }
  }

  function isRetryable(result) {
    if (result.kind === 'network' || result.kind === 'timeout') return true;
    return result.status === 408 || result.status === 429 || result.status >= 500;
  }

  async function sendSnapshot(snap) {
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    sync.controller = controller;
    let timedOut = false;
    const timeout = controller ? setTimeout(() => { timedOut = true; controller.abort(); }, SYNC_CONFIG.timeoutMs) : null;
    try {
      const response = await window.fetch(SYNC_CONFIG.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: snap.json,
        signal: controller ? controller.signal : undefined
      });
      let body = null;
      try { body = await response.json(); } catch (err) { body = null; }
      if (response.ok) return { ok: true, status: response.status, body };
      const serverMessage = body && (body.error || body.message) ? (body.error || body.message) : response.statusText;
      return { ok: false, kind: 'http', status: response.status, message: 'HTTP ' + response.status + (serverMessage ? ' — ' + serverMessage : '') };
    } catch (err) {
      if (err && err.name === 'AbortError') {
        if (!timedOut) return { ok: false, kind: 'cancelled', message: 'Sync cancelled' };
        return { ok: false, kind: 'timeout', message: 'Request timed out after ' + Math.round(SYNC_CONFIG.timeoutMs / 1000) + 's' };
      }
      return { ok: false, kind: 'network', message: 'Backend unreachable at ' + SYNC_CONFIG.endpoint + ' (server not running, wrong port, or CORS not enabled)' };
    } finally {
      if (timeout) clearTimeout(timeout);
      if (sync.controller === controller) sync.controller = null;
    }
  }

  async function runSync(trigger) {
    if (!syncAvailable()) {
      setSyncStatus('disabled');
      return { ok: false, skipped: true, reason: 'disabled' };
    }
    if (sync.inFlight) {
      // Never overlap requests: wait for the current one, then decide again.
      sync.dirty = true;
      await sync.inFlight.catch(() => {});
      if (trigger !== 'manual') return { ok: true, skipped: true, reason: 'merged-into-follow-up' };
    }
    clearSyncTimers();

    let snap = null;
    try {
      snap = currentSnapshot();
    } catch (err) {
      syncLog('warn', 'Could not read local data for sync.', err);
      setSyncStatus('error');
      return { ok: false, skipped: true, reason: 'read-failed' };
    }
    if (!snap) {
      setSyncStatus('idle');
      return { ok: false, skipped: true, reason: 'no-user' };
    }
    const force = trigger === 'manual' || sync.forceNext;
    if (!force && !snapshotIsUnsynced(snap)) {
      sync.dirty = false;
      setSyncStatus('idle');
      return { ok: true, skipped: true, reason: 'up-to-date' };
    }

    sync.dirty = false;
    sync.requestCount += 1;
    sync.lastPayloadSummary = { plants: snap.plants, schedules: snap.schedules, bytes: snap.bytes };
    setSyncStatus('syncing');

    const request = sendSnapshot(snap);
    sync.inFlight = request;
    let result;
    try {
      result = await request;
    } finally {
      sync.inFlight = null;
    }

    if (result.ok) {
      writeSyncState({ userId: snap.userId, hash: snap.hash, endpoint: SYNC_CONFIG.endpoint, syncedAt: new Date().toISOString() });
      sync.forceNext = false;
      sync.attempts = 0;
      sync.lastSuccessAt = new Date().toISOString();
      sync.lastError = null;
      sync.loggedFailureStreak = false;
      syncLog('info', 'Synced ' + snap.plants + (snap.plants === 1 ? ' plant' : ' plants') + ' and ' +
        snap.schedules + (snap.schedules === 1 ? ' schedule' : ' schedules') + ' (' + (snap.bytes / 1024).toFixed(1) + ' KB).');
      setSyncStatus('idle');
    } else if (result.kind === 'cancelled') {
      syncLog('info', 'Sync cancelled (sync was disabled).');
      setSyncStatus(syncAvailable() ? 'idle' : 'disabled');
      return Object.assign({ trigger }, result);
    } else {
      sync.attempts += 1;
      sync.lastErrorAt = new Date().toISOString();
      sync.lastError = result.message;
      const delays = SYNC_CONFIG.retryDelaysMs;
      const retry = isRetryable(result) && sync.attempts <= delays.length && syncAvailable();
      if (isRetryable(result) && !retry) {
        syncLog('warn', 'Giving up after ' + sync.attempts + ' attempts (' + result.message + '). ' +
          'Local data is safe; sync resumes on the next change, when the browser comes back online, or via PlantCareStorage.syncNow().');
        setSyncStatus('error');
      } else if (retry) {
        const delay = delays[sync.attempts - 1];
        sync.nextRetryAt = new Date(Date.now() + delay).toISOString();
        clearTimeout(sync.retryTimer);
        sync.retryTimer = setTimeout(() => {
          sync.retryTimer = null;
          runSync('retry').catch(() => {});
        }, delay);
        if (!sync.loggedFailureStreak) {
          syncLog('warn', result.message + '. Your data is safe in this browser; retrying automatically.');
          sync.loggedFailureStreak = true;
        } else {
          syncLog('warn', 'Still failing (attempt ' + sync.attempts + '). Next retry in ' + Math.round(delay / 1000) + 's.');
        }
        setSyncStatus(navigator.onLine === false ? 'offline' : 'error');
      } else {
        const hint = result.status === 413
          ? ' The payload is too large for the server; raise the Express JSON limit (express.json({ limit: "1mb" })).'
          : ' Not retrying until the next change or syncNow().';
        syncLog('error', 'Sync rejected: ' + result.message + '.' + hint);
        setSyncStatus('error');
      }
    }

    // Changes made while the request was in flight → one follow-up sync
    if (result.ok && syncAvailable() && (sync.dirty || snapshotIsUnsynced(safeSnapshot()))) scheduleSync();
    return Object.assign({ trigger }, result, { plants: snap.plants, schedules: snap.schedules });
  }

  function safeSnapshot() {
    try { return currentSnapshot(); } catch (err) { return null; }
  }

  // Best-effort delivery when the tab closes before the debounce fires
  function flushWithKeepalive() {
    try {
      if (!syncAvailable() || sync.inFlight) return;
      const snap = safeSnapshot();
      if (!snapshotIsUnsynced(snap) || snap.bytes > SYNC_CONFIG.keepaliveMaxBytes) return;
      clearSyncTimers();
      window.fetch(SYNC_CONFIG.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: snap.json,
        keepalive: true
      }).catch(() => {});
      // Not marked as synced: the next page load verifies and re-sends if needed.
    } catch (err) { /* page is closing; nothing else to do */ }
  }

  // Initial sync for the signed-in user. Debounced, so it runs after
  // ensureUserData() has written any first-time demo data.
  function requestInitialSync() {
    try {
      if (!syncAvailable() || !currentUserId) return;
      const key = INITIAL_SYNC_SESSION_KEY + currentUserId;
      if (sessionFlag(key)) {
        // Already done in this tab: only sync if local data differs from what was sent.
        if (snapshotIsUnsynced(safeSnapshot())) markSyncDirty();
        return;
      }
      sessionFlag(key, new Date().toISOString());
      sync.forceNext = true;
      sync.dirty = true;
      if (sync.inFlight) return; // the follow-up after the current request covers it
      clearTimeout(sync.retryTimer);
      sync.retryTimer = null;
      sync.nextRetryAt = null;
      scheduleSync();
    } catch (err) {
      syncLog('warn', 'Could not schedule the initial sync.', err);
    }
  }

  function bindSyncListeners() {
    if (sync.listenersBound || typeof window.addEventListener !== 'function') return;
    sync.listenersBound = true;
    window.addEventListener('online', () => {
      if (syncAvailable() && (sync.forceNext || snapshotIsUnsynced(safeSnapshot()))) {
        syncLog('info', 'Back online — syncing now.');
        sync.attempts = 0;
        runSync('online').catch(() => {});
      }
    });
    window.addEventListener('pagehide', flushWithKeepalive);
  }

  /* ---- Public API ---- */
  const Storage = {
    KEYS,
    StorageError,

    init() {
      storageAvailable();
      bindSyncListeners();
      return Storage;
    },

    isPersistent() { return storageAvailable(); },

    consumeRecoveries() { return recoveries.splice(0, recoveries.length); },

    describeError(err) {
      if (err && err.name === 'StorageError') return err.message;
      return 'Something went wrong while saving. Please try again.';
    },

    /* Users & session */
    getUsers() {
      const users = readJSON(KEYS.users, []);
      return Array.isArray(users) ? users.filter((u) => u && u.id && u.email) : [];
    },

    saveUsers(users) { writeJSON(KEYS.users, users); },

    findUserByEmail(email) {
      const needle = String(email || '').trim().toLowerCase();
      return Storage.getUsers().find((u) => String(u.email).toLowerCase() === needle) || null;
    },

    getUser(id) { return Storage.getUsers().find((u) => u.id === id) || null; },

    addUser(user) {
      const users = Storage.getUsers();
      if (users.some((u) => String(u.email).toLowerCase() === String(user.email).toLowerCase())) {
        throw new StorageError('DUPLICATE', 'An account with this email already exists.');
      }
      users.push(user);
      Storage.saveUsers(users);
      return user;
    },

    updateUser(id, patch) {
      const users = Storage.getUsers();
      const idx = users.findIndex((u) => u.id === id);
      if (idx === -1) throw new StorageError('NOT_FOUND', 'Account not found.');
      const allowed = {};
      ['name', 'location', 'notificationsPromptedAt'].forEach((k) => {
        if (Object.prototype.hasOwnProperty.call(patch, k)) allowed[k] = patch[k];
      });
      users[idx] = Object.assign({}, users[idx], allowed, { updatedAt: new Date().toISOString() });
      Storage.saveUsers(users);
      return users[idx];
    },

    getSession() {
      const s = readJSON(KEYS.session, null);
      return s && typeof s === 'object' && s.userId ? s : null;
    },

    setSession(userId) { writeJSON(KEYS.session, { userId, createdAt: new Date().toISOString() }); },

    clearSession() {
      flushWithKeepalive(); // deliver pending changes before the user context is cleared
      clearSyncTimers();
      sync.dirty = false;
      rawRemove(KEYS.session);
      currentUserId = null;
    },

    /* Current user scope */
    setCurrentUser(userId) {
      const changed = (userId || null) !== currentUserId;
      currentUserId = userId || null;
      // On startup or account switch: one initial sync of this user's data.
      if (changed && currentUserId) requestInitialSync();
    },
    getCurrentUserId() { return currentUserId; },

    hasData(userId) { return rawGet(KEYS.data(userId)) !== null; },

    // Seeds demo data only if the user has never had any data. Never overwrites.
    ensureUserData(userId, options) {
      const opts = options || {};
      if (Storage.hasData(userId)) return false;
      writeJSON(KEYS.data(userId), opts.seed === false ? emptyData() : buildDemoData());
      if (userId === currentUserId) markSyncDirty(); // also covered by the initial sync
      return true;
    },

    // Replaces plants and schedules → always synced to the backend.
    resetDemoData() {
      writeJSON(KEYS.data(requireUser()), buildDemoData());
      markSyncDirty();
    },

    getMeta() { return loadData().meta; },
    setMeta(patch) { return mutate((d) => { d.meta = Object.assign({}, d.meta, patch); return d.meta; }); },

    /* Plants */
    listPlants() { return loadData().plants; },
    getPlant(id) { return loadData().plants.find((p) => p.id === id) || null; },

    addPlant(plant, initialSchedules) {
      return mutate((d) => {
        const now = new Date().toISOString();
        const record = normalizePlant(Object.assign({ id: Utils.uid('plant'), createdAt: now, updatedAt: now }, plant));
        if (!record) throw new StorageError('INVALID', 'Plant details are incomplete.');
        d.plants.push(record);
        (initialSchedules || []).forEach((s) => {
          const sched = normalizeSchedule(Object.assign({ id: Utils.uid('sched'), createdAt: now, updatedAt: now, active: true }, s, { plantId: record.id }));
          if (sched) d.schedules.push(sched);
        });
        return record;
      });
    },

    updatePlant(id, patch) {
      return mutate((d) => {
        const idx = d.plants.findIndex((p) => p.id === id);
        if (idx === -1) throw new StorageError('NOT_FOUND', 'This plant no longer exists.');
        const updated = normalizePlant(Object.assign({}, d.plants[idx], patch, { id, updatedAt: new Date().toISOString() }));
        d.plants[idx] = updated;
        // Keep the name snapshot in history in sync for logs of this plant
        d.logs.forEach((l) => { if (l.plantId === id) l.plantName = updated.name; });
        return updated;
      });
    },

    // Removes the plant and its schedules. History is kept (with the plant name).
    deletePlant(id) {
      return mutate((d) => {
        const plant = d.plants.find((p) => p.id === id);
        if (!plant) throw new StorageError('NOT_FOUND', 'This plant no longer exists.');
        const removedSchedules = d.schedules.filter((s) => s.plantId === id).length;
        d.plants = d.plants.filter((p) => p.id !== id);
        d.schedules = d.schedules.filter((s) => s.plantId !== id);
        return { plant, removedSchedules };
      });
    },

    /* Schedules */
    listSchedules() { return loadData().schedules; },
    getSchedule(id) { return loadData().schedules.find((s) => s.id === id) || null; },
    schedulesForPlant(plantId) { return loadData().schedules.filter((s) => s.plantId === plantId); },

    addSchedule(schedule) {
      return mutate((d) => {
        if (!d.plants.some((p) => p.id === schedule.plantId)) throw new StorageError('NOT_FOUND', 'Select an existing plant.');
        const now = new Date().toISOString();
        const record = normalizeSchedule(Object.assign({ id: Utils.uid('sched'), createdAt: now, updatedAt: now, active: true }, schedule));
        if (!record) throw new StorageError('INVALID', 'Schedule details are incomplete.');
        d.schedules.push(record);
        return record;
      });
    },

    updateSchedule(id, patch) {
      return mutate((d) => {
        const idx = d.schedules.findIndex((s) => s.id === id);
        if (idx === -1) throw new StorageError('NOT_FOUND', 'This schedule no longer exists.');
        const updated = normalizeSchedule(Object.assign({}, d.schedules[idx], patch, { id, updatedAt: new Date().toISOString() }));
        if (!updated) throw new StorageError('INVALID', 'Schedule details are invalid.');
        d.schedules[idx] = updated;
        return updated;
      });
    },

    deleteSchedule(id) {
      return mutate((d) => {
        const sched = d.schedules.find((s) => s.id === id);
        if (!sched) throw new StorageError('NOT_FOUND', 'This schedule no longer exists.');
        d.schedules = d.schedules.filter((s) => s.id !== id);
        return sched;
      });
    },

    /* Completion: schedule update + history log in ONE atomic write */
    completeSchedule(id, computeNext) {
      return mutate((d) => {
        const idx = d.schedules.findIndex((s) => s.id === id);
        if (idx === -1) throw new StorageError('NOT_FOUND', 'This task no longer exists.');
        const sched = d.schedules[idx];
        if (!sched.active) throw new StorageError('DUPLICATE', 'This task is already completed.');
        if (d.logs.some((l) => l.scheduleId === id && l.dueDate === sched.nextDue)) {
          throw new StorageError('DUPLICATE', 'This task was already completed.');
        }
        const plant = d.plants.find((p) => p.id === sched.plantId);
        const now = new Date().toISOString();
        const today = Utils.todayISO();
        const log = {
          id: Utils.uid('log'),
          scheduleId: id,
          plantId: sched.plantId,
          plantName: plant ? plant.name : 'Unknown plant',
          activity: sched.activity,
          dueDate: sched.nextDue,
          completedAt: now,
          status: Utils.diffDays(sched.nextDue, today) > 0 ? 'late' : 'completed',
          note: ''
        };
        d.logs.unshift(log);
        const next = Object.assign({}, sched, { lastCompleted: now, updatedAt: now }, computeNext(sched, today));
        d.schedules[idx] = normalizeSchedule(next);
        // Reminders about this occurrence are no longer relevant
        d.notifications.forEach((n) => { if (n.key && n.key.indexOf(':' + id + ':') !== -1) n.read = true; });
        return { log, schedule: d.schedules[idx] };
      });
    },

    /* Logs */
    listLogs() {
      return loadData().logs.slice().sort((a, b) => b.completedAt.localeCompare(a.completedAt));
    },

    /* Notifications */
    listNotifications() {
      return loadData().notifications.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },

    // Adds notifications whose key is not already stored. Returns the new ones.
    addNotifications(items) {
      return mutate((d) => {
        const known = new Set(d.notifications.map((n) => n.key).filter(Boolean).concat(d.meta.dismissedKeys || []));
        const added = [];
        items.forEach((item) => {
          if (item.key && known.has(item.key)) return;
          const record = normalizeNotification(Object.assign({ id: Utils.uid('notif'), createdAt: new Date().toISOString(), read: false }, item));
          if (!record) return;
          d.notifications.push(record);
          if (record.key) known.add(record.key);
          added.push(record);
        });
        // Keep the inbox bounded (oldest read ones go first)
        if (d.notifications.length > 150) {
          d.notifications.sort((a, b) => (a.read === b.read ? b.createdAt.localeCompare(a.createdAt) : a.read ? 1 : -1));
          d.notifications = d.notifications.slice(0, 150);
        }
        return added;
      });
    },

    markNotificationRead(id) {
      return mutate((d) => {
        const n = d.notifications.find((x) => x.id === id);
        if (n) n.read = true;
        return n || null;
      });
    },

    markAllNotificationsRead() {
      return mutate((d) => { d.notifications.forEach((n) => { n.read = true; }); return true; });
    },

    // Clears the inbox but remembers keys so the same alerts are not re-created.
    clearNotifications() {
      return mutate((d) => {
        const keys = d.notifications.map((n) => n.key).filter(Boolean);
        d.meta.dismissedKeys = Array.from(new Set((d.meta.dismissedKeys || []).concat(keys))).slice(-500);
        d.notifications = [];
        return true;
      });
    },

    // Rough size of the current user's data in bytes (for diagnostics)
    usageBytes() {
      const raw = currentUserId ? rawGet(KEYS.data(currentUserId)) : '';
      return raw ? raw.length * 2 : 0;
    },

    /* Backend sync */
    // Sends the current snapshot immediately (even if unchanged). Resolves with the result.
    syncNow() {
      sync.attempts = 0;
      return runSync('manual').catch((err) => {
        syncLog('warn', 'Manual sync failed.', err);
        return { ok: false, message: String(err && err.message ? err.message : err) };
      });
    },

    syncStatus() {
      let pending = false;
      try { pending = !!sync.timer || sync.dirty || snapshotIsUnsynced(safeSnapshot()); } catch (err) { pending = false; }
      const saved = readSyncState();
      return {
        enabled: syncAvailable(),
        endpoint: SYNC_CONFIG.endpoint,
        status: syncAvailable() ? sync.status : 'disabled',
        pending,
        inFlight: !!sync.inFlight,
        attempts: sync.attempts,
        nextRetryAt: sync.nextRetryAt,
        lastSuccessAt: sync.lastSuccessAt || saved.syncedAt || null,
        lastErrorAt: sync.lastErrorAt,
        lastError: sync.lastError,
        lastPayload: sync.lastPayloadSummary,
        requestsThisSession: sync.requestCount
      };
    },

    // Exactly what would be sent to the backend right now (for debugging)
    getSyncPayload() {
      return currentUserId ? buildSyncPayload(loadData()) : null;
    },

    // Runtime overrides, e.g. PlantCareStorage.configureSync({ enabled: false })
    configureSync(options) {
      const opts = options || {};
      if (typeof opts.enabled === 'boolean') SYNC_CONFIG.enabled = opts.enabled;
      if (typeof opts.endpoint === 'string' && opts.endpoint) SYNC_CONFIG.endpoint = opts.endpoint;
      if (typeof opts.debounceMs === 'number' && opts.debounceMs >= 0) SYNC_CONFIG.debounceMs = opts.debounceMs;
      if (!SYNC_CONFIG.enabled) {
        // Stop everything: pending debounce, retry timer, and the in-flight request.
        clearSyncTimers();
        sync.dirty = false;
        sync.forceNext = false;
        if (sync.controller) { try { sync.controller.abort(); } catch (err) { /* ignore */ } }
        setSyncStatus('disabled');
        syncLog('info', 'Sync disabled for this page. Local data is unaffected.');
      } else if (snapshotIsUnsynced(safeSnapshot())) {
        markSyncDirty();
      }
      return Storage.syncStatus();
    }
  };

  window.PlantCareUtils = Utils;
  window.PlantCareUI = UI;
  window.PlantCareStorage = Storage;

  // online / pagehide listeners are active as soon as storage.js loads.
  bindSyncListeners();
})();