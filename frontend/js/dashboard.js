/* ==========================================================================
   PlantCare — dashboard.js
   Every number on the dashboard is computed from stored data on each render.
   ========================================================================== */
(function () {
  'use strict';

  const Utils = window.PlantCareUtils;
  const UI = window.PlantCareUI;
  const Storage = window.PlantCareStorage;
  const Plants = window.PlantCarePlants;
  const Reminders = window.PlantCareReminders;
  const History = window.PlantCareHistory;

  const RING_CIRCUMFERENCE = 326.73; // 2πr for r = 52 (matches style.css)
  let chart = null;

  function cssVar(name, fallback) {
    try {
      const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
      return value || fallback;
    } catch (err) {
      return fallback;
    }
  }

  function greeting() {
    const h = new Date().getHours();
    if (h < 5) return 'Good evening';
    if (h < 12) return 'Good morning';
    if (h < 17) return 'Good afternoon';
    return 'Good evening';
  }

  function plural(n, one, many) {
    return n + ' ' + (n === 1 ? one : many);
  }

  function lastSevenDays() {
    const today = Utils.todayISO();
    const days = [];
    for (let i = 6; i >= 0; i--) days.push(Utils.addDays(today, -i));
    return days;
  }

  function taskItemHTML(item) {
    const s = item.schedule;
    const p = item.plant;
    const a = Utils.activity(s.activity);
    const idAttr = ' data-schedule-id="' + Utils.esc(s.id) + '"';
    return '<li class="task-item"' + idAttr + '>' +
      '<button class="task-check" type="button" data-action="complete-task"' + idAttr + ' aria-label="Mark ' + Utils.esc(a.verb + ' ' + p.name) + ' as done" title="Mark as done">' + UI.icon('check') + '</button>' +
      '<a href="#plant/' + Utils.esc(p.id) + '" aria-label="View ' + Utils.esc(p.name) + '">' + UI.thumb(p.image, p.name) + '</a>' +
      '<div class="task-info">' +
        '<p class="task-title">' + Utils.esc(a.verb + ' ' + p.name) + '</p>' +
        '<p class="task-meta">' + UI.activityChip(s.activity) +
          (item.status === 'overdue' ? UI.statusBadge('overdue', Utils.relativeDue(s.nextDue)) : '') +
          (p.location ? '<span>' + Utils.esc(p.location) + '</span>' : '') +
        '</p>' +
      '</div>' +
    '</li>';
  }

  function doneItemHTML(log, plantsMap) {
    const a = Utils.activity(log.activity);
    const plant = plantsMap.get(log.plantId);
    return '<li class="task-item is-done">' +
      '<span class="task-check" aria-label="Completed">' + UI.icon('check') + '</span>' +
      UI.thumb(plant ? plant.image : '', log.plantName) +
      '<div class="task-info">' +
        '<p class="task-title">' + Utils.esc(a.verb + ' ' + log.plantName) + '</p>' +
        '<p class="task-meta">' + UI.activityChip(log.activity) + '<span>Done at ' + Utils.esc(Utils.formatTime(log.completedAt)) + '</span></p>' +
      '</div>' +
    '</li>';
  }

  function upcomingRowHTML(item) {
    const s = item.schedule;
    const p = item.plant;
    const d = Utils.parseISODate(s.nextDue);
    const month = d ? d.toLocaleDateString(undefined, { month: 'short' }) : '';
    return '<li class="reminder-row">' +
      '<div class="date-badge"><p class="date-badge__month">' + Utils.esc(month) + '</p><p class="date-badge__day">' + (d ? d.getDate() : '') + '</p></div>' +
      '<div class="reminder-row__info">' +
        '<p class="reminder-row__title">' + Utils.esc(Utils.activity(s.activity).verb + ' ' + p.name) + '</p>' +
        '<p class="reminder-row__meta">' + UI.activityChip(s.activity) + '<span>' + Utils.esc(Utils.relativeDue(s.nextDue)) + '</span></p>' +
      '</div>' +
      '<a class="icon-btn icon-btn--sm" href="#plant/' + Utils.esc(p.id) + '" aria-label="View ' + Utils.esc(p.name) + '">' + UI.icon('chevron-right') + '</a>' +
    '</li>';
  }

  const Dashboard = {
    renderGreeting(user, groups, doneToday) {
      UI.setText('greetingText', greeting());
      UI.setText('userFirstName', Utils.firstName(user && user.name));
      UI.setText('heroDate', new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }));

      const plants = Storage.listPlants().length;
      const due = groups.today.length;
      const overdue = groups.overdue.length;
      let summary;
      if (!plants) summary = 'Your garden starts here. Add your first plant and PlantCare will remember the rest.';
      else if (!due && !overdue) summary = doneToday
        ? 'Everything is tended for today — ' + plural(doneToday, 'task', 'tasks') + ' completed. Enjoy the calm.'
        : 'Nothing needs attention today. Your plants are happy and on schedule.';
      else {
        const parts = [];
        if (due) parts.push(plural(due, 'task', 'tasks') + ' due today');
        if (overdue) parts.push(plural(overdue, 'overdue task', 'overdue tasks'));
        summary = 'You have ' + parts.join(' and ') + '. A few minutes of care goes a long way.';
      }
      UI.setText('heroSummary', summary);
    },

    renderRing(pending, done) {
      const total = pending + done;
      const pct = total ? Math.round((done / total) * 100) : 0;
      const ring = document.getElementById('todayRing');
      if (ring) ring.style.strokeDashoffset = String(RING_CIRCUMFERENCE * (1 - (total ? done / total : 0)));
      UI.setText('todayRingValue', total ? pct + '%' : '—');
      UI.setText('todayRingTitle', total ? done + ' of ' + total + ' tasks done' : 'Nothing due today');
    },

    renderStats(groups, logs) {
      const plants = Storage.listPlants();
      const schedules = Storage.listSchedules().filter((s) => s.active && plants.some((p) => p.id === s.plantId));
      const today = Utils.todayISO();

      UI.setText('statPlants', String(plants.length));
      const categories = new Set(plants.map((p) => p.category)).size;
      UI.setText('statPlantsMeta', plants.length ? 'across ' + plural(categories, 'category', 'categories') : 'add your first plant');

      const waterDue = schedules.filter((s) => s.activity === 'water' && Utils.diffDays(today, s.nextDue) <= 0);
      const waterOverdue = waterDue.filter((s) => Utils.diffDays(today, s.nextDue) < 0).length;
      UI.setText('statWatering', String(waterDue.length));
      UI.setText('statWateringMeta', waterOverdue ? 'incl. ' + waterOverdue + ' overdue' : 'due today');

      const upcoming = schedules.filter((s) => {
        const d = Utils.diffDays(today, s.nextDue);
        return d >= 1 && d <= 7;
      }).length;
      UI.setText('statUpcoming', String(upcoming));
      UI.setText('statUpcomingMeta', 'in the next 7 days');

      const overdue = groups.overdue.length;
      UI.setText('statOverdue', String(overdue));
      UI.setText('statOverdueMeta', overdue ? (overdue === 1 ? 'task needs attention' : 'tasks need attention') : 'all on track');
      const card = document.getElementById('statOverdueCard');
      if (card) card.classList.toggle('stat-card--alert', overdue > 0);

      const weekStart = Utils.addDays(today, -6);
      const completedWeek = logs.filter((l) => Utils.dateOf(l.completedAt) >= weekStart).length;
      UI.setText('statCompleted', String(completedWeek));
      UI.setText('statCompletedMeta', 'in the last 7 days');
    },

    renderChecklist(groups, logs) {
      const list = document.getElementById('todayChecklist');
      const today = Utils.todayISO();
      const plantsMap = new Map(Storage.listPlants().map((p) => [p.id, p]));
      const pending = groups.overdue.concat(groups.today);
      const doneToday = logs.filter((l) => Utils.dateOf(l.completedAt) === today);

      const total = pending.length + doneToday.length;
      const progress = document.getElementById('checklistProgress');
      if (progress) {
        if (!total) progress.textContent = 'Nothing scheduled for today';
        else {
          let text = doneToday.length + ' of ' + total + ' done';
          if (groups.overdue.length) text += ' · ' + groups.overdue.length + ' overdue';
          progress.textContent = text;
        }
      }

      if (list) {
        if (!total) {
          list.innerHTML = '<li>' + UI.emptyState({
            compact: true,
            icon: 'sun',
            title: plantsMap.size ? 'A calm day in the garden' : 'No plants yet',
            text: plantsMap.size ? 'No care is due today. Check upcoming reminders to plan ahead.' : 'Add a plant to build your daily checklist.',
            action: plantsMap.size ? '' : 'add-plant',
            actionText: plantsMap.size ? '' : 'Add a plant'
          }) + '</li>';
        } else {
          const MAX = 8;
          const pendingHTML = pending.slice(0, MAX).map(taskItemHTML).join('');
          const doneHTML = doneToday.slice(0, Math.max(0, MAX - Math.min(pending.length, MAX))).map((l) => doneItemHTML(l, plantsMap)).join('');
          const more = pending.length > MAX
            ? '<li><a class="link-btn" href="#reminders">' + (pending.length - MAX) + ' more tasks ' + UI.icon('arrow-right') + '</a></li>'
            : '';
          list.innerHTML = pendingHTML + more + doneHTML;
        }
      }
      return { pending: pending.length, done: doneToday.length };
    },

    renderUpcoming(groups) {
      const list = document.getElementById('upcomingList');
      if (!list) return;
      const items = groups.upcoming.slice(0, 5);
      list.innerHTML = items.length
        ? items.map(upcomingRowHTML).join('')
        : '<li>' + UI.emptyState({ compact: true, icon: 'calendar-check', title: 'Nothing coming up', text: 'Create a schedule to see upcoming care here.', action: 'add-schedule', actionText: 'New schedule', actionIcon: 'calendar-plus' }) + '</li>';
    },

    renderChart(logs) {
      const canvas = document.getElementById('weeklyChart');
      const fallback = document.getElementById('weeklyChartFallback');
      if (!canvas) return;

      if (typeof window.Chart !== 'function') {
        canvas.hidden = true;
        if (fallback) fallback.hidden = false;
        return;
      }
      canvas.hidden = false;
      if (fallback) fallback.hidden = true;

      const days = lastSevenDays();
      const labels = days.map((d, i) => (i === 6 ? 'Today' : Utils.formatDate(d, { weekday: 'short' })));
      const counts = { water: days.map(() => 0), fertilize: days.map(() => 0), prune: days.map(() => 0) };
      logs.forEach((l) => {
        const idx = days.indexOf(Utils.dateOf(l.completedAt));
        if (idx !== -1 && counts[l.activity]) counts[l.activity][idx] += 1;
      });
      const colors = {
        water: cssVar('--water', '#4F86A3'),
        fertilize: cssVar('--fertilize', '#92765A'),
        prune: cssVar('--prune', '#347A50')
      };
      const datasets = ['water', 'fertilize', 'prune'].map((key) => ({
        label: Utils.activity(key).label,
        data: counts[key],
        backgroundColor: colors[key],
        hoverBackgroundColor: colors[key],
        borderRadius: 6,
        borderSkipped: false,
        maxBarThickness: 34,
        stack: 'care'
      }));

      if (chart) {
        chart.data.labels = labels;
        chart.data.datasets.forEach((ds, i) => { ds.data = datasets[i].data; });
        chart.update();
        return;
      }

      try {
        const ink = cssVar('--muted', '#7A887E');
        const line = cssVar('--line', '#E4E8DC');
        const font = cssVar('--font-body', 'DM Sans, system-ui, sans-serif');
        chart = new window.Chart(canvas.getContext('2d'), {
          type: 'bar',
          data: { labels, datasets },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            animation: { duration: 700 },
            interaction: { mode: 'index', intersect: false },
            plugins: {
              legend: { display: false },
              tooltip: {
                backgroundColor: cssVar('--forest-deep', '#163D2A'),
                titleFont: { family: font, weight: '600' },
                bodyFont: { family: font },
                padding: 12,
                cornerRadius: 12,
                boxPadding: 4,
                usePointStyle: true,
                filter: (item) => item.raw > 0
              }
            },
            scales: {
              x: {
                stacked: true,
                grid: { display: false },
                border: { display: false },
                ticks: { color: ink, font: { family: font, size: 12 } }
              },
              y: {
                stacked: true,
                beginAtZero: true,
                suggestedMax: 4,
                border: { display: false },
                grid: { color: line },
                ticks: { color: ink, precision: 0, stepSize: 1, font: { family: font, size: 12 } }
              }
            }
          }
        });
      } catch (err) {
        console.warn('[PlantCare] Chart could not be created', err);
        canvas.hidden = true;
        if (fallback) fallback.hidden = false;
      }
    },

    renderPreview() {
      const grid = document.getElementById('plantPreview');
      if (!grid) return;
      const plants = Storage.listPlants();
      const schedules = Storage.listSchedules();
      if (!plants.length) {
        grid.innerHTML = UI.emptyState({
          icon: 'sprout',
          title: 'Start your collection',
          text: 'Your plants will appear here with their next care dates.',
          action: 'add-plant',
          actionText: 'Add a plant'
        });
        return;
      }
      const nextDue = (p) => {
        const own = Plants.activeSchedulesFor(p.id, schedules);
        return own.length ? own[0].nextDue : '9999-12-31';
      };
      const picks = plants.slice().sort((a, b) => nextDue(a).localeCompare(nextDue(b)) || a.name.localeCompare(b.name)).slice(0, 3);
      grid.innerHTML = picks.map((p) => Plants.cardHTML(p, schedules, { compact: true })).join('');
    },

    renderFeed() {
      const list = document.getElementById('recentActivity');
      if (list) list.innerHTML = History.feedHTML(6);
    },

    // Counts shown outside the dashboard (sidebar + profile card)
    renderGlobals() {
      const plants = Storage.listPlants();
      const plantIds = new Set(plants.map((p) => p.id));
      UI.setText('navPlantCount', String(plants.length));
      UI.setText('profilePlants', String(plants.length));
      UI.setText('profileSchedules', String(Storage.listSchedules().filter((s) => s.active && plantIds.has(s.plantId)).length));
      UI.setText('profileCompleted', String(Storage.listLogs().length));
    },

    render(user) {
      const groups = Reminders.classify();
      const logs = Storage.listLogs();
      const counts = Dashboard.renderChecklist(groups, logs);
      Dashboard.renderGreeting(user, groups, counts.done);
      Dashboard.renderRing(counts.pending, counts.done);
      Dashboard.renderStats(groups, logs);
      Dashboard.renderUpcoming(groups);
      Dashboard.renderPreview();
      Dashboard.renderFeed();
      Dashboard.renderChart(logs);
      UI.icons();
    },

    resizeChart() {
      if (chart && typeof chart.resize === 'function') chart.resize();
    }
  };

  window.PlantCareDashboard = Dashboard;
})();