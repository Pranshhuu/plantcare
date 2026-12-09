/* ==========================================================================
   PlantCare — app.js
   Application controller: boot sequence, hash routing, global event
   delegation, sidebar, search, profile and periodic reminder checks.
   ========================================================================== */
(function () {
  'use strict';

  const Utils = window.PlantCareUtils;
  const UI = window.PlantCareUI;
  const Storage = window.PlantCareStorage;
  const Auth = window.PlantCareAuth;
  const Notifications = window.PlantCareNotifications;
  const Plants = window.PlantCarePlants;
  const Scheduler = window.PlantCareScheduler;
  const Reminders = window.PlantCareReminders;
  const History = window.PlantCareHistory;
  const Dashboard = window.PlantCareDashboard;

  const ROUTES = {
    dashboard:     { eyebrow: 'Overview', title: 'Dashboard' },
    plants:        { eyebrow: 'Collection', title: 'My Plants' },
    plant:         { eyebrow: 'Collection', title: 'Plant details', nav: 'plants' },
    scheduler:     { eyebrow: 'Care', title: 'Care Scheduler' },
    reminders:     { eyebrow: 'Care', title: 'Reminders' },
    history:       { eyebrow: 'Care', title: 'Care History' },
    notifications: { eyebrow: 'Account', title: 'Notifications' },
    profile:       { eyebrow: 'Account', title: 'Profile' }
  };

  const CARE_TIPS = [
    'Most houseplants prefer to dry slightly between waterings — check the top inch of soil first.',
    'Water in the morning so leaves dry before evening and fungal problems stay away.',
    'Rotate pots a quarter turn each week for even, upright growth.',
    'Yellow lower leaves often mean too much water, not too little.',
    'Feed during the growing season; most plants rest from late autumn to winter.',
    'Dust on leaves blocks light — wipe large leaves with a damp cloth monthly.',
    'Group humidity-loving plants together to create a small microclimate.',
    'Prune just above a leaf node to encourage bushier growth.',
    'Room-temperature water is gentler on roots than cold tap water.',
    'Drainage holes matter more than the pot’s material.'
  ];

  const state = {
    user: null,
    route: { name: 'dashboard', param: '' },
    today: '',
    booted: false,
    searchIndex: -1,
    lastErrorToast: 0
  };

  /* ------------------------------------------------------------------------
     Routing
     ------------------------------------------------------------------------ */
  function parseHash() {
    const raw = decodeURIComponent((window.location.hash || '').replace(/^#\/?/, ''));
    const [name, ...rest] = raw.split('/');
    if (!ROUTES[name]) return { name: 'dashboard', param: '' };
    if (name === 'plant' && !rest.length) return { name: 'plants', param: '' };
    return { name, param: rest.join('/') };
  }

  function renderPage(route) {
    switch (route.name) {
      case 'dashboard': Dashboard.render(state.user); break;
      case 'plants': Plants.renderGrid(); break;
      case 'plant': {
        const plant = Plants.renderDetail(route.param);
        UI.setText('pageTitle', plant ? plant.name : 'Plant not found');
        document.title = (plant ? plant.name : 'Plant not found') + ' — PlantCare';
        break;
      }
      case 'scheduler': Scheduler.renderTable(); break;
      case 'reminders': Reminders.render(); break;
      case 'history': History.render(); break;
      case 'notifications': Notifications.render(); break;
      case 'profile': renderProfile(); break;
      default: Dashboard.render(state.user);
    }
  }

  function showRoute(route) {
    state.route = route;
    const meta = ROUTES[route.name];
    const navKey = meta.nav || route.name;

    UI.$$('.page[data-page]').forEach((page) => {
      const active = page.dataset.page === route.name;
      page.classList.toggle('is-active', active);
      page.setAttribute('aria-hidden', active ? 'false' : 'true');
    });
    UI.$$('.nav-link[data-nav]').forEach((link) => {
      const active = link.dataset.nav === navKey;
      link.classList.toggle('is-active', active);
      if (active) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });

    UI.setText('pageEyebrow', meta.eyebrow);
    UI.setText('pageTitle', meta.title);
    document.title = meta.title + ' — PlantCare';

    closeSidebar();
    UI.closeAllPopovers();
    try { window.scrollTo({ top: 0, behavior: 'auto' }); } catch (err) { /* older browsers */ }

    try {
      renderPage(route);
    } catch (err) {
      handleError(err, 'Could not display this page.');
    }
    if (route.name === 'dashboard') setTimeout(() => Dashboard.resizeChart(), 50);
    UI.icons();
  }

  /* ------------------------------------------------------------------------
     Rendering
     ------------------------------------------------------------------------ */
  function renderUser() {
    const user = state.user;
    if (!user) return;
    const initials = Utils.initials(user.name);
    UI.setText('sidebarAvatar', initials);
    UI.setText('sidebarUserName', user.name);
    UI.setText('sidebarUserEmail', user.isDemo ? 'Demo session' : user.email);
    const topAvatar = document.getElementById('topbarAvatar');
    if (topAvatar) {
      topAvatar.textContent = initials;
      topAvatar.title = user.name;
    }
  }

  function renderProfile() {
    const user = state.user;
    if (!user) return;
    UI.setText('profileAvatar', Utils.initials(user.name));
    UI.setText('profileName', user.name);
    UI.setText('profileEmail', user.isDemo ? user.email + ' (demo)' : user.email);
    const since = new Date(user.createdAt);
    UI.setText('profileSince', isNaN(since.getTime())
      ? 'Member'
      : 'Member since ' + since.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }));
    const set = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
    set('profileNameInput', user.name);
    set('profileEmailInput', user.email);
    set('profileLocationInput', user.location || '');
    const form = document.getElementById('profileForm');
    UI.clearFormErrors(form);
    Dashboard.renderGlobals();
    Notifications.renderPermission();
  }

  // Everything outside the current page: badges, counts, user chrome
  function renderChrome() {
    renderUser();
    Dashboard.renderGlobals();
    Reminders.renderBadge();
    Notifications.render();
  }

  function renderAll() {
    try {
      renderChrome();
      renderPage(state.route);
      UI.icons();
    } catch (err) {
      handleError(err, 'Part of the page could not be updated.');
    }
  }

  function renderCareTip() {
    const start = new Date(new Date().getFullYear(), 0, 0);
    const dayOfYear = Math.floor((Date.now() - start.getTime()) / 86400000);
    UI.setText('careTip', CARE_TIPS[dayOfYear % CARE_TIPS.length]);
  }

  /* ------------------------------------------------------------------------
     Sidebar
     ------------------------------------------------------------------------ */
  function openSidebar() {
    document.body.classList.add('sidebar-open');
    const toggle = document.getElementById('menuToggle');
    if (toggle) toggle.setAttribute('aria-expanded', 'true');
  }

  function closeSidebar() {
    document.body.classList.remove('sidebar-open');
    const toggle = document.getElementById('menuToggle');
    if (toggle) toggle.setAttribute('aria-expanded', 'false');
  }

  /* ------------------------------------------------------------------------
     Global search (topbar)
     ------------------------------------------------------------------------ */
  function searchResultsEl() { return document.getElementById('searchResults'); }

  function renderSearch(query) {
    const box = searchResultsEl();
    if (!box) return;
    const q = query.trim().toLowerCase();
    state.searchIndex = -1;
    if (!q) { box.hidden = true; box.innerHTML = ''; return; }
    const matches = Storage.listPlants()
      .filter((p) => p.name.toLowerCase().includes(q) || p.location.toLowerCase().includes(q) || p.category.toLowerCase().includes(q))
      .sort((a, b) => (a.name.toLowerCase().startsWith(q) ? 0 : 1) - (b.name.toLowerCase().startsWith(q) ? 0 : 1) || a.name.localeCompare(b.name))
      .slice(0, 6);
    box.innerHTML = matches.length
      ? matches.map((p) =>
          '<button class="search-result" type="button" data-plant-id="' + Utils.esc(p.id) + '">' +
            UI.thumb(p.image, p.name) +
            '<div><p class="search-result__name">' + Utils.esc(p.name) + '</p>' +
            '<p class="search-result__meta">' + Utils.esc(p.category + (p.location ? ' · ' + p.location : '')) + '</p></div>' +
          '</button>').join('')
      : '<p class="search-empty">No plants match “' + Utils.esc(query.trim()) + '”</p>';
    box.hidden = false;
    UI.icons();
  }

  function openSearchResult(plantId) {
    const input = document.getElementById('globalSearch');
    if (input) { input.value = ''; input.blur(); }
    const box = searchResultsEl();
    if (box) { box.hidden = true; box.innerHTML = ''; }
    window.location.hash = '#plant/' + plantId;
  }

  function moveSearchFocus(delta) {
    const items = UI.$$('.search-result', searchResultsEl() || document.createElement('div'));
    if (!items.length) return;
    state.searchIndex = (state.searchIndex + delta + items.length) % items.length;
    items.forEach((el, i) => el.classList.toggle('is-focused', i === state.searchIndex));
    items[state.searchIndex].scrollIntoView({ block: 'nearest' });
  }

  /* ------------------------------------------------------------------------
     Actions (event delegation)
     ------------------------------------------------------------------------ */
  function handleAction(el, event) {
    const action = el.dataset.action;
    const plantId = el.dataset.plantId;
    const scheduleId = el.dataset.scheduleId;
    switch (action) {
      case 'add-plant': Plants.openForm(); break;
      case 'add-schedule': Scheduler.openForm(null, { plantId, activity: el.dataset.activity }); break;
      case 'enable-notifications': Notifications.requestPermission(); break;
      case 'view-plant': if (plantId) window.location.hash = '#plant/' + plantId; break;
      case 'edit-plant': if (plantId) Plants.openForm(plantId); break;
      case 'delete-plant': if (plantId) Plants.deletePlant(plantId); break;
      case 'complete-task': if (scheduleId) Reminders.complete(scheduleId, el); break;
      case 'snooze-task': if (scheduleId) Reminders.snooze(scheduleId); break;
      case 'edit-schedule': if (scheduleId) Scheduler.openForm(scheduleId); break;
      case 'delete-schedule': if (scheduleId) Scheduler.deleteSchedule(scheduleId); break;
      case 'go-reminders': window.location.hash = '#reminders'; break;
      default: return;
    }
    if (event) event.preventDefault();
  }

  function bindEvents() {
    // Clicks: modal closers, confirm button, data-action elements, search results
    document.addEventListener('click', (event) => {
      const closer = event.target.closest('[data-close]');
      if (closer) {
        UI.closeModal(closer.closest('.modal'));
        return;
      }
      if (event.target.closest('#confirmOk')) {
        UI.resolveConfirm();
        return;
      }
      const result = event.target.closest('.search-result[data-plant-id]');
      if (result) {
        openSearchResult(result.dataset.plantId);
        return;
      }
      if (!event.target.closest('.topbar__search')) {
        const box = searchResultsEl();
        if (box) box.hidden = true;
      }
      const actionEl = event.target.closest('[data-action]');
      if (actionEl && !actionEl.disabled) {
        try {
          handleAction(actionEl, event);
        } catch (err) {
          handleError(err, 'That action could not be completed.');
        }
      }
    });

    // Keyboard
    document.addEventListener('keydown', (event) => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName) || event.target.isContentEditable;

      if (event.key === 'Escape') {
        const modal = UI.topModal();
        if (modal) { UI.closeModal(modal); return; }
        const panel = document.getElementById('notifPanel');
        const results = searchResultsEl();
        if ((panel && !panel.hidden) || (results && !results.hidden)) { UI.closeAllPopovers(); return; }
        if (document.body.classList.contains('sidebar-open')) closeSidebar();
        return;
      }

      if (event.key === '/' && !typing && !UI.topModal()) {
        const search = document.getElementById('globalSearch');
        if (search && search.offsetParent !== null) {
          event.preventDefault();
          search.focus();
        }
        return;
      }

      if ((event.key === 'Enter' || event.key === ' ') && !typing) {
        const card = event.target.closest('[data-action="view-plant"]');
        if (card && event.target === card) {
          event.preventDefault();
          handleAction(card);
        }
      }
    });

    // Sidebar
    const menu = document.getElementById('menuToggle');
    if (menu) menu.addEventListener('click', openSidebar);
    const close = document.getElementById('sidebarClose');
    if (close) close.addEventListener('click', closeSidebar);
    const overlay = document.getElementById('sidebarOverlay');
    if (overlay) overlay.addEventListener('click', closeSidebar);

    // Topbar shadow on scroll
    const topbar = document.getElementById('topbar');
    if (topbar) {
      const onScroll = () => topbar.classList.toggle('is-scrolled', window.scrollY > 4);
      window.addEventListener('scroll', onScroll, { passive: true });
      onScroll();
    }

    // Global search
    const search = document.getElementById('globalSearch');
    if (search) {
      search.addEventListener('input', Utils.debounce(() => renderSearch(search.value), 120));
      search.addEventListener('focus', () => { if (search.value.trim()) renderSearch(search.value); });
      search.addEventListener('keydown', (event) => {
        if (event.key === 'ArrowDown') { event.preventDefault(); moveSearchFocus(1); }
        else if (event.key === 'ArrowUp') { event.preventDefault(); moveSearchFocus(-1); }
        else if (event.key === 'Enter') {
          event.preventDefault();
          const items = UI.$$('.search-result', searchResultsEl() || document.createElement('div'));
          const pick = items[state.searchIndex] || items[0];
          if (pick) openSearchResult(pick.dataset.plantId);
        } else if (event.key === 'Escape') {
          search.value = '';
          renderSearch('');
          search.blur();
        }
      });
    }

    // Profile form
    const profileForm = document.getElementById('profileForm');
    if (profileForm) {
      profileForm.addEventListener('submit', (event) => {
        event.preventDefault();
        UI.clearFormErrors(profileForm);
        const result = Auth.updateProfile({
          name: (document.getElementById('profileNameInput') || {}).value,
          location: (document.getElementById('profileLocationInput') || {}).value
        });
        if (!result.ok) {
          if (result.errors && result.errors.name) UI.setFieldError('profileNameInput', result.errors.name);
          if (result.errors && result.errors.location) UI.toast({ type: 'error', title: result.errors.location });
          if (result.message) UI.toast({ type: 'error', title: 'Could not save profile', text: result.message });
          UI.focusFirstError(profileForm);
          return;
        }
        state.user = result.user;
        renderUser();
        renderProfile();
        if (state.route.name === 'dashboard') Dashboard.renderGreeting(state.user, Reminders.classify(), 0);
        UI.toast({ title: 'Profile saved', text: 'Your details have been updated.' });
      });
    }

    // Logout
    ['logoutBtn', 'profileLogoutBtn'].forEach((id) => {
      const btn = document.getElementById(id);
      if (btn) btn.addEventListener('click', () => Auth.logout());
    });

    // Reset demo data
    const reset = document.getElementById('resetDemoBtn');
    if (reset) {
      reset.addEventListener('click', async () => {
        const ok = await UI.confirm({
          title: 'Reset to demo data?',
          message: 'All of your plants, schedules, care history and notifications will be replaced with the sample collection. This cannot be undone.',
          confirmText: 'Reset data'
        });
        if (!ok) return;
        try {
          Storage.resetDemoData();
          UI.toast({ title: 'Demo data restored', text: 'Six sample plants with schedules are ready to explore.' });
          Utils.emit('data:changed', { source: 'reset' });
        } catch (err) {
          UI.toast({ type: 'error', title: 'Could not reset data', text: Storage.describeError(err) });
        }
      });
    }

    // Routing
    window.addEventListener('hashchange', () => showRoute(parseHash()));

    // Images that fail to load are swapped for the botanical fallback
    document.addEventListener('error', UI.handleImageError, true);

    // Data changes from any module → one consistent refresh
    Utils.on('data:changed', () => {
      Notifications.sync();
      renderAll();
    });

    // Re-check reminders every minute and when the tab becomes visible again
    setInterval(checkClock, 60 * 1000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) checkClock(); });

    // Another tab changed the data → refresh this one
    window.addEventListener('storage', (event) => {
      if (!event.key || !event.key.startsWith('plantcare.v1.')) return;
      const session = Storage.getSession();
      if (!session || !state.user || session.userId !== state.user.id) {
        window.location.reload();
        return;
      }
      const fresh = Auth.currentUser();
      if (fresh) state.user = fresh;
      renderAll();
    });
  }

  function checkClock() {
    const today = Utils.todayISO();
    const added = Notifications.sync();
    if (today !== state.today) {
      state.today = today;
      renderAll();
    } else if (added.length) {
      renderChrome();
      if (state.route.name === 'notifications') Notifications.render();
    }
  }

  /* ------------------------------------------------------------------------
     Errors
     ------------------------------------------------------------------------ */
  function handleError(err, message) {
    console.error('[PlantCare]', err);
    const now = Date.now();
    if (now - state.lastErrorToast < 4000) return;
    state.lastErrorToast = now;
    UI.toast({ type: 'error', title: message || 'Something went wrong', text: 'Please try again. Details are in the browser console.' });
  }

  function fatal(err) {
    console.error('[PlantCare] Startup failed', err);
    const content = document.getElementById('content');
    if (!content) return;
    content.innerHTML = '<div class="card" style="margin-top:32px">' + UI.emptyState({
      icon: 'triangle-alert',
      title: 'PlantCare could not start',
      text: (err && err.message ? err.message + ' ' : '') + 'Open the browser console for details, then reload the page.'
    }) + '</div>';
    UI.icons();
  }

  /* ------------------------------------------------------------------------
     Boot
     ------------------------------------------------------------------------ */
  function boot() {
    if (state.booted) return;
    const modules = { Utils, UI, Storage, Auth, Notifications, Plants, Scheduler, Reminders, History, Dashboard };
    const missing = Object.keys(modules).filter((k) => !modules[k]);
    if (missing.length) {
      fatal(new Error('Missing module(s): ' + missing.join(', ') + '. Check that every file in js/ is saved and loaded.'));
      return;
    }

    try {
      Storage.init();
      const user = Auth.requireAuth();
      if (!user) return; // redirected to the login page
      state.user = user;
      state.today = Utils.todayISO();
      Storage.setCurrentUser(user.id);
      Storage.ensureUserData(user.id);

      Notifications.init();
      Plants.init();
      Scheduler.init();
      History.init();
      bindEvents();
      state.booted = true;

      window.addEventListener('error', (event) => {
        if (event && event.error) handleError(event.error);
      });
      window.addEventListener('unhandledrejection', (event) => handleError(event.reason));

      renderCareTip();
      Notifications.sync();
      renderChrome();
      showRoute(parseHash());

      if (!Storage.isPersistent()) {
        UI.toast({ type: 'warning', title: 'Storage unavailable', text: 'Your browser is blocking local storage (private mode?). Changes will be lost when you close this tab.', duration: 8000 });
      }
      const recovered = Storage.consumeRecoveries();
      if (recovered.length) {
        UI.toast({ type: 'warning', title: 'Some saved data was unreadable', text: 'A backup copy was kept in localStorage and the app continued with a clean state.', duration: 8000 });
      }
      UI.icons();
    } catch (err) {
      fatal(err);
    }
  }

  window.PlantCareApp = {
    boot,
    navigate(hash) { window.location.hash = hash; },
    refresh: renderAll,
    get user() { return state.user; }
  };

  // Scripts are loaded with `defer`, so the DOM is already parsed here.
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();