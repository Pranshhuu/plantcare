/* ==========================================================================
   PlantCare — history.js
   Chronological care journal built from completed-task logs.
   Logs are written by Storage.completeSchedule() (via scheduler.js), so
   every completed task appears here automatically.
   ========================================================================== */
(function () {
  'use strict';

  const Utils = window.PlantCareUtils;
  const UI = window.PlantCareUI;
  const Storage = window.PlantCareStorage;

  const state = { activity: 'all', plant: 'all', bound: false };

  function groupLabel(dateISO) {
    const diff = Utils.diffDays(dateISO, Utils.todayISO());
    const long = Utils.formatDate(dateISO, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    if (diff === 0) return 'Today · ' + Utils.formatDate(dateISO, { weekday: 'short', day: 'numeric', month: 'short' });
    if (diff === 1) return 'Yesterday · ' + Utils.formatDate(dateISO, { weekday: 'short', day: 'numeric', month: 'short' });
    return long;
  }

  function itemHTML(log, plantsMap) {
    const a = Utils.activity(log.activity);
    const plant = plantsMap.get(log.plantId);
    const statusBadge = log.status === 'late'
      ? UI.statusBadge('today', 'Completed late')
      : UI.statusBadge('completed', 'Completed');
    const lateNote = log.status === 'late' && log.dueDate
      ? '<span>Due ' + Utils.esc(Utils.formatDate(log.dueDate, { day: 'numeric', month: 'short' })) + '</span>'
      : '';
    const title = plant
      ? a.past + ' <a href="#plant/' + Utils.esc(plant.id) + '">' + Utils.esc(log.plantName) + '</a>'
      : a.past + ' ' + Utils.esc(log.plantName);
    return '<div class="timeline-item timeline-item--' + a.key + '">' +
      UI.thumb(plant ? plant.image : '', log.plantName) +
      '<div class="timeline-item__info">' +
        '<p class="timeline-item__title">' + title + '</p>' +
        '<p class="timeline-item__meta">' + UI.activityChip(log.activity) + statusBadge + lateNote +
          (plant ? '' : '<span class="tag tag--muted">Plant removed</span>') + '</p>' +
      '</div>' +
      '<span class="timeline-item__time">' + Utils.esc(Utils.formatTime(log.completedAt)) + '</span>' +
    '</div>';
  }

  const History = {
    // Grouped timeline markup (also used on the plant detail page)
    timelineHTML(logs) {
      const plantsMap = new Map(Storage.listPlants().map((p) => [p.id, p]));
      const groups = [];
      const index = {};
      logs.forEach((log) => {
        const day = Utils.dateOf(log.completedAt);
        if (!index[day]) {
          index[day] = { day, items: [] };
          groups.push(index[day]);
        }
        index[day].items.push(log);
      });
      return groups.map((g) =>
        '<div class="timeline-group">' +
          '<p class="timeline-group__date">' + Utils.esc(groupLabel(g.day)) + '</p>' +
          '<div class="timeline-items">' + g.items.map((l) => itemHTML(l, plantsMap)).join('') + '</div>' +
        '</div>'
      ).join('');
    },

    init() {
      if (state.bound) return;
      state.bound = true;
      const activity = document.getElementById('historyActivity');
      if (activity) {
        activity.addEventListener('change', () => {
          state.activity = activity.value;
          History.render();
        });
      }
      const plant = document.getElementById('historyPlant');
      if (plant) {
        plant.addEventListener('change', () => {
          state.plant = plant.value;
          History.render();
        });
      }
    },

    stats(logs) {
      const all = logs || Storage.listLogs();
      const monthPrefix = Utils.todayISO().slice(0, 7);
      const thisMonth = all.filter((l) => Utils.dateOf(l.completedAt).slice(0, 7) === monthPrefix).length;
      const counts = {};
      all.forEach((l) => { counts[l.plantName] = (counts[l.plantName] || 0) + 1; });
      let top = '—';
      let best = 0;
      Object.keys(counts).forEach((name) => { if (counts[name] > best) { best = counts[name]; top = name; } });
      return { total: all.length, thisMonth, topPlant: top, topCount: best };
    },

    // Recent activity for the dashboard: completed care + newly added plants
    feed(limit) {
      const items = Storage.listLogs().slice(0, 20).map((l) => {
        const a = Utils.activity(l.activity);
        return {
          at: l.completedAt,
          icon: a.icon,
          tone: a.key,
          html: '<strong>' + Utils.esc(a.past) + '</strong> ' + Utils.esc(l.plantName) + (l.status === 'late' ? ' <span class="text-muted">(late)</span>' : '')
        };
      });
      Storage.listPlants().forEach((p) => {
        items.push({
          at: p.createdAt,
          icon: 'sprout',
          tone: 'plant',
          html: '<strong>Added</strong> ' + Utils.esc(p.name) + ' to your collection'
        });
      });
      return items.sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit || 6);
    },

    feedHTML(limit) {
      const items = History.feed(limit);
      if (!items.length) {
        return '<li>' + UI.emptyState({ compact: true, icon: 'activity', title: 'No activity yet', text: 'Completed care and new plants will show up here.' }) + '</li>';
      }
      return items.map((i) =>
        '<li class="feed-item">' +
          '<span class="feed-icon feed-icon--' + i.tone + '">' + UI.icon(i.icon) + '</span>' +
          '<div><p class="feed-text">' + i.html + '</p><p class="feed-time">' + Utils.esc(Utils.timeAgo(i.at)) + '</p></div>' +
        '</li>'
      ).join('');
    },

    populatePlantFilter(logs) {
      const select = document.getElementById('historyPlant');
      if (!select) return;
      const seen = new Map();
      logs.forEach((l) => { if (!seen.has(l.plantId)) seen.set(l.plantId, l.plantName); });
      const options = Array.from(seen.entries()).sort((a, b) => a[1].localeCompare(b[1]));
      if (state.plant !== 'all' && !seen.has(state.plant)) state.plant = 'all';
      select.innerHTML = '<option value="all">All plants</option>' +
        options.map(([id, name]) => '<option value="' + Utils.esc(id) + '">' + Utils.esc(name) + '</option>').join('');
      select.value = state.plant;
    },

    render() {
      const logs = Storage.listLogs();
      const stats = History.stats(logs);
      UI.setText('historyTotal', String(stats.total));
      UI.setText('historyMonth', String(stats.thisMonth));
      UI.setText('historyTopPlant', stats.topPlant);
      const top = document.getElementById('historyTopPlant');
      if (top) top.title = stats.topCount ? stats.topPlant + ' · ' + stats.topCount + ' activities' : '';

      History.populatePlantFilter(logs);
      const activitySelect = document.getElementById('historyActivity');
      if (activitySelect) activitySelect.value = state.activity;

      const timeline = document.getElementById('historyTimeline');
      if (!timeline) return;
      const filtered = logs.filter((l) =>
        (state.activity === 'all' || l.activity === state.activity) &&
        (state.plant === 'all' || l.plantId === state.plant));

      if (!logs.length) {
        timeline.innerHTML = UI.emptyState({
          icon: 'book-open',
          title: 'Your care journal is empty',
          text: 'Complete a reminder and it will be recorded here automatically.',
          action: 'go-reminders',
          actionText: 'View reminders',
          actionIcon: 'bell-ring'
        });
      } else if (!filtered.length) {
        timeline.innerHTML = UI.emptyState({ compact: true, icon: 'filter-x', title: 'No matching activities', text: 'Try a different activity or plant filter.' });
      } else {
        timeline.innerHTML = History.timelineHTML(filtered);
      }
      UI.icons();
    }
  };

  window.PlantCareHistory = History;
})();