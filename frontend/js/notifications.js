/* ==========================================================================
   PlantCare — notifications.js
   In-app notifications (bell dropdown + Notifications page), unread badges,
   and optional browser notifications (Notification API).
   SMS is NOT implemented — it is shown as future scope in the UI.
   ========================================================================== */
(function () {
  'use strict';

  const Utils = window.PlantCareUtils;
  const UI = window.PlantCareUI;
  const Storage = window.PlantCareStorage;

  const TYPE_ICONS = { alert: 'triangle-alert', reminder: 'bell-ring', success: 'circle-check', info: 'sparkles' };
  const PANEL_LIMIT = 8;
  const MAX_BROWSER_ALERTS_PER_SYNC = 3;

  const state = { filter: 'all', bound: false };

  function permission() {
    if (!('Notification' in window)) return 'unsupported';
    if (window.isSecureContext === false) return 'insecure';
    return window.Notification.permission; // 'default' | 'granted' | 'denied'
  }

  function itemHTML(n, compact) {
    return '<li class="notif-item' + (n.read ? '' : ' is-unread') + (compact ? ' notif-item--compact' : '') +
      '" data-notif-id="' + Utils.esc(n.id) + '" role="button" tabindex="0">' +
      '<span class="notif-icon notif-icon--' + n.type + '">' + UI.icon(TYPE_ICONS[n.type] || 'bell') + '</span>' +
      '<div class="notif-item__body">' +
      '<p class="notif-item__title">' + Utils.esc(n.title) + '</p>' +
      (n.text ? '<p class="notif-item__text">' + Utils.esc(n.text) + '</p>' : '') +
      '<p class="notif-item__time">' + Utils.esc(Utils.timeAgo(n.createdAt)) + '</p>' +
      '</div></li>';
  }

  function showBrowserNotification(n) {
    if (permission() !== 'granted') return;
    try {
      const notice = new window.Notification(n.title, { body: n.text || '', tag: n.key || n.id });
      notice.onclick = () => {
        window.focus();
        if (n.link) window.location.hash = n.link;
        notice.close();
      };
    } catch (err) {
      // Some mobile browsers only allow notifications from a service worker.
      console.warn('[PlantCare] Browser notification could not be shown.', err);
    }
  }

  function openItem(id) {
    if (!id) return;
    let n = null;
    try {
      n = Storage.markNotificationRead(id);
    } catch (err) {
      UI.toast({ type: 'error', title: Storage.describeError(err) });
    }
    UI.closeAllPopovers();
    Notifications.render();
    if (n && n.link) window.location.hash = n.link;
  }

  const Notifications = {
    permission,

    init() {
      if (state.bound) return;
      state.bound = true;

      const toggle = document.getElementById('notifToggle');
      const panel = document.getElementById('notifPanel');
      if (toggle && panel) {
        toggle.addEventListener('click', (event) => {
          event.stopPropagation();
          const willOpen = panel.hidden;
          UI.closeAllPopovers();
          panel.hidden = !willOpen;
          toggle.setAttribute('aria-expanded', String(willOpen));
          if (willOpen) Notifications.render();
        });
        panel.addEventListener('click', (event) => event.stopPropagation());
        document.addEventListener('click', () => {
          if (!panel.hidden) {
            panel.hidden = true;
            toggle.setAttribute('aria-expanded', 'false');
          }
        });
      }

      const markAll = () => {
        try {
          Storage.markAllNotificationsRead();
          Notifications.render();
          UI.toast({ title: 'All caught up', text: 'Every notification is marked as read.' });
        } catch (err) {
          UI.toast({ type: 'error', title: Storage.describeError(err) });
        }
      };
      const panelMark = document.getElementById('panelMarkRead');
      if (panelMark) panelMark.addEventListener('click', markAll);
      const pageMark = document.getElementById('markAllReadBtn');
      if (pageMark) pageMark.addEventListener('click', markAll);

      const clearBtn = document.getElementById('clearNotifsBtn');
      if (clearBtn) {
        clearBtn.addEventListener('click', async () => {
          if (!Storage.listNotifications().length) {
            UI.toast({ type: 'info', title: 'Your inbox is already empty' });
            return;
          }
          const ok = await UI.confirm({
            title: 'Clear all notifications?',
            message: 'This empties your notification inbox. Your plants, schedules and care history are not affected.',
            confirmText: 'Clear all'
          });
          if (!ok) return;
          try {
            Storage.clearNotifications();
            Notifications.render();
            UI.toast({ title: 'Notifications cleared' });
          } catch (err) {
            UI.toast({ type: 'error', title: Storage.describeError(err) });
          }
        });
      }

      const tabs = document.getElementById('notifTabs');
      if (tabs) {
        tabs.addEventListener('click', (event) => {
          const tab = event.target.closest('.tab[data-filter]');
          if (!tab) return;
          state.filter = tab.dataset.filter;
          UI.$$('.tab', tabs).forEach((t) => t.classList.toggle('is-active', t === tab));
          Notifications.renderList();
        });
      }

      ['notificationList', 'notifPanelList'].forEach((id) => {
        const list = document.getElementById(id);
        if (!list) return;
        list.addEventListener('click', (event) => {
          const item = event.target.closest('.notif-item[data-notif-id]');
          if (item) openItem(item.dataset.notifId);
        });
        list.addEventListener('keydown', (event) => {
          if (event.key !== 'Enter' && event.key !== ' ') return;
          const item = event.target.closest('.notif-item[data-notif-id]');
          if (!item) return;
          event.preventDefault();
          openItem(item.dataset.notifId);
        });
      });
    },

    // Creates in-app notifications for overdue, due-today and due-tomorrow
    // tasks. Each occurrence has a unique key, so nothing is duplicated.
    sync() {
      let added = [];
      try {
        const plants = new Map(Storage.listPlants().map((p) => [p.id, p]));
        const today = Utils.todayISO();
        const candidates = [];
        Storage.listSchedules().forEach((s) => {
          if (!s.active) return;
          const plant = plants.get(s.plantId);
          if (!plant) return;
          const a = Utils.activity(s.activity);
          const diff = Utils.diffDays(today, s.nextDue);
          if (diff < 0) {
            candidates.push({
              key: 'overdue:' + s.id + ':' + s.nextDue,
              type: 'alert',
              title: a.label + ' overdue: ' + plant.name,
              text: a.verb + ' ' + plant.name + ' — it was due ' + Utils.formatDate(s.nextDue, { day: 'numeric', month: 'short' }) + '.',
              link: '#reminders'
            });
          } else if (diff === 0) {
            candidates.push({
              key: 'today:' + s.id + ':' + s.nextDue,
              type: 'reminder',
              title: a.verb + ' ' + plant.name + ' today',
              text: a.label + ' is due today' + (plant.location ? ' · ' + plant.location : '') + '.',
              link: '#reminders'
            });
          } else if (diff === 1) {
            candidates.push({
              key: 'upcoming:' + s.id + ':' + s.nextDue,
              type: 'reminder',
              title: a.label + ' tomorrow: ' + plant.name,
              text: 'Coming up tomorrow — ' + a.verb.toLowerCase() + ' ' + plant.name + '.',
              link: '#reminders'
            });
          }
        });
        if (candidates.length) added = Storage.addNotifications(candidates);
      } catch (err) {
        console.warn('[PlantCare] Notification sync failed', err);
        return [];
      }

      if (added.length && permission() === 'granted') {
        const important = added.filter((n) => n.type === 'alert' || n.type === 'reminder');
        important.slice(0, MAX_BROWSER_ALERTS_PER_SYNC).forEach(showBrowserNotification);
        if (important.length > MAX_BROWSER_ALERTS_PER_SYNC) {
          showBrowserNotification({
            id: 'summary',
            key: 'summary-' + Utils.todayISO(),
            title: 'PlantCare',
            text: (important.length - MAX_BROWSER_ALERTS_PER_SYNC) + ' more care reminders are waiting.',
            link: '#reminders'
          });
        }
      }
      return added;
    },

    // Used for one-off events (e.g. completed tasks are shown as toasts instead)
    push(item) {
      try {
        const added = Storage.addNotifications([item]);
        Notifications.render();
        added.forEach((n) => { if (n.type === 'alert' || n.type === 'reminder') showBrowserNotification(n); });
        return added[0] || null;
      } catch (err) {
        console.warn('[PlantCare] Could not add notification', err);
        return null;
      }
    },

    async requestPermission() {
      const current = permission();
      if (current === 'unsupported') {
        UI.toast({ type: 'warning', title: 'Not supported', text: 'This browser does not support notifications. In-app alerts still work.' });
        return current;
      }
      if (current === 'insecure') {
        UI.toast({ type: 'warning', title: 'Use Live Server', text: 'Browser notifications need http://localhost. In-app alerts still work.' });
        return current;
      }
      if (current === 'denied') {
        UI.toast({ type: 'warning', title: 'Notifications are blocked', text: 'Allow them in your browser\'s site settings (the icon left of the address bar), then reload.' });
        Notifications.renderPermission();
        return current;
      }
      if (current === 'granted') {
        showBrowserNotification({ id: 'test', key: 'test-' + Date.now(), title: 'PlantCare alerts are on', text: 'You will be alerted about due and overdue care while PlantCare is open.', link: '#reminders' });
        UI.toast({ type: 'info', title: 'Browser alerts are already on', text: 'A test notification was sent.' });
        return current;
      }
      let result = 'default';
      try {
        result = await window.Notification.requestPermission();
      } catch (err) {
        // Older Safari uses the callback form
        result = await new Promise((resolve) => window.Notification.requestPermission(resolve));
      }
      Notifications.renderPermission();
      if (result === 'granted') {
        UI.toast({ title: 'Browser alerts enabled', text: 'You will be notified about due and overdue care.' });
        showBrowserNotification({ id: 'welcome', key: 'welcome-' + Date.now(), title: 'PlantCare alerts are on', text: 'We will let you know when your plants need care.', link: '#reminders' });
        Notifications.sync();
        Notifications.render();
      } else if (result === 'denied') {
        UI.toast({ type: 'warning', title: 'Notifications blocked', text: 'You can still see every reminder inside PlantCare.' });
      }
      return result;
    },

    unreadCount() {
      try {
        return Storage.listNotifications().filter((n) => !n.read).length;
      } catch (err) {
        return 0;
      }
    },

    renderPermission() {
      const p = permission();
      const config = {
        unsupported: { tag: 'Unavailable', tagClass: 'tag--muted', text: 'This browser does not support system notifications. In-app alerts still work.' },
        insecure: { tag: 'Unavailable', tagClass: 'tag--muted', text: 'Browser notifications need a secure origin. Run PlantCare with Live Server (http://localhost).' },
        default: { tag: 'Off', tagClass: 'tag--muted', text: 'Get a system alert from your browser while PlantCare is open.' },
        granted: { tag: 'On', tagClass: 'tag--success', text: 'Browser alerts are on. You will be notified while PlantCare is open in a tab.' },
        denied: { tag: 'Blocked', tagClass: 'tag--danger', text: 'Notifications are blocked for this site. Allow them in your browser\'s site settings to turn them on.' }
      }[p] || { tag: 'Off', tagClass: 'tag--muted', text: '' };

      const tag = document.getElementById('browserNotifTag');
      if (tag) {
        tag.textContent = config.tag;
        tag.className = 'tag ' + config.tagClass;
      }
      UI.setText('browserNotifStatus', config.text);
      UI.setText('profileNotifStatus', p === 'granted' ? 'Enabled' : p === 'denied' ? 'Blocked in browser settings' :
        (p === 'unsupported' || p === 'insecure') ? 'Unavailable in this browser' : 'Not enabled');
    },

    renderBadges() {
      const unread = Notifications.unreadCount();
      const badge = document.getElementById('navNotifBadge');
      if (badge) {
        badge.textContent = unread > 99 ? '99+' : String(unread);
        badge.hidden = unread === 0;
      }
      const dot = document.getElementById('notifDot');
      if (dot) dot.hidden = unread === 0;
      const toggle = document.getElementById('notifToggle');
      if (toggle) toggle.setAttribute('aria-label', unread ? 'Notifications (' + unread + ' unread)' : 'Notifications');
    },

    renderPanel() {
      const list = document.getElementById('notifPanelList');
      if (!list) return;
      const items = Storage.listNotifications().slice(0, PANEL_LIMIT);
      list.innerHTML = items.length
        ? items.map((n) => itemHTML(n, true)).join('')
        : '<li>' + UI.emptyState({ compact: true, icon: 'bell-off', title: 'No notifications', text: 'Care reminders will appear here.' }) + '</li>';
    },

    renderList() {
      const list = document.getElementById('notificationList');
      if (!list) return;
      const all = Storage.listNotifications();
      const filtered = all.filter((n) => {
        if (state.filter === 'unread') return !n.read;
        if (state.filter === 'alert') return n.type === 'alert';
        if (state.filter === 'reminder') return n.type === 'reminder';
        return true;
      });
      if (filtered.length) {
        list.innerHTML = filtered.map((n) => itemHTML(n, false)).join('');
      } else {
        const messages = {
          all: ['Your inbox is empty', 'Reminders for due and overdue care will appear here.'],
          unread: ['You are all caught up', 'There are no unread notifications.'],
          alert: ['Nothing overdue', 'Overdue care alerts will appear here.'],
          reminder: ['No upcoming reminders', 'Reminders for today and tomorrow will appear here.']
        }[state.filter] || ['Nothing here', ''];
        list.innerHTML = '<li>' + UI.emptyState({ icon: 'bell-off', title: messages[0], text: messages[1] }) + '</li>';
      }
      UI.icons();
    },

    render() {
      try {
        Notifications.renderBadges();
        Notifications.renderPanel();
        Notifications.renderList();
        Notifications.renderPermission();
        UI.icons();
      } catch (err) {
        console.error('[PlantCare] Notifications render failed', err);
      }
    }
  };

  window.PlantCareNotifications = Notifications;
})();