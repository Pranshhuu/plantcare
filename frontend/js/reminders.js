/* ==========================================================================
   PlantCare — reminders.js
   Reminders are derived live from schedules (never stored separately), so
   they can never drift out of sync or be duplicated.
   Columns: Overdue · Due today · Upcoming.
   ========================================================================== */
(function () {
  'use strict';

  const Utils = window.PlantCareUtils;
  const UI = window.PlantCareUI;
  const Storage = window.PlantCareStorage;
  const Scheduler = window.PlantCareScheduler;

  const UPCOMING_WINDOW_DAYS = 30;

  function cardHTML(item) {
    const s = item.schedule;
    const p = item.plant;
    const idAttr = ' data-schedule-id="' + Utils.esc(s.id) + '"';
    const daysAway = Utils.diffDays(Utils.todayISO(), s.nextDue);
    const dueText = item.status === 'today'
      ? 'Due today'
      : 'Due ' + Utils.formatDate(s.nextDue, { weekday: 'short', day: 'numeric', month: 'short' }) +
        (daysAway < 7 ? ' · ' + Utils.relativeDue(s.nextDue) : ''); // relativeDue already returns a date beyond 7 days
    return '<div class="reminder-card"' + idAttr + '>' +
      '<div class="reminder-card__top">' +
        '<a href="#plant/' + Utils.esc(p.id) + '" aria-label="View ' + Utils.esc(p.name) + '">' + UI.thumb(p.image, p.name, 'reminder-card__img') + '</a>' +
        '<div class="reminder-card__info">' +
          '<p class="reminder-card__name">' + Utils.esc(p.name) + '</p>' +
          '<p class="reminder-card__due">' + UI.icon('calendar') + Utils.esc(dueText) + '</p>' +
        '</div>' +
      '</div>' +
      '<div class="reminder-card__foot">' +
        '<span class="task-meta">' + UI.activityChip(s.activity) + UI.statusBadge(item.status) + '</span>' +
        '<div class="cell-actions">' +
          '<button class="btn btn--ghost btn--xs" type="button" data-action="snooze-task"' + idAttr + ' title="Remind me tomorrow">' + UI.icon('alarm-clock') + 'Snooze</button>' +
          '<button class="btn btn--primary btn--xs" type="button" data-action="complete-task"' + idAttr + '>' + UI.icon('check') + 'Done</button>' +
        '</div>' +
      '</div>' +
    '</div>';
  }

  const Reminders = {
    UPCOMING_WINDOW_DAYS,

    // Groups every active schedule by its status
    classify() {
      const plants = new Map(Storage.listPlants().map((p) => [p.id, p]));
      const groups = { overdue: [], today: [], upcoming: [] };
      Storage.listSchedules().forEach((s) => {
        if (!s.active) return;
        const plant = plants.get(s.plantId);
        if (!plant) return;
        const status = Utils.scheduleStatus(s);
        if (groups[status]) groups[status].push({ schedule: s, plant, status });
      });
      const byDue = (a, b) => a.schedule.nextDue.localeCompare(b.schedule.nextDue) || a.plant.name.localeCompare(b.plant.name);
      groups.overdue.sort(byDue);
      groups.today.sort(byDue);
      groups.upcoming.sort(byDue);
      return groups;
    },

    // Completes a task with a short exit animation on the card that was clicked
    complete(scheduleId, triggerEl) {
      const card = triggerEl && triggerEl.closest('.reminder-card, .task-item');
      if (card && card.classList.contains('reminder-card')) {
        card.classList.add('is-completing');
        setTimeout(() => Scheduler.complete(scheduleId), 280);
        return;
      }
      if (card && card.classList.contains('task-item')) card.classList.add('is-done');
      Scheduler.complete(scheduleId);
    },

    snooze(scheduleId) {
      return Scheduler.snooze(scheduleId, 1);
    },

    renderBadge(groups) {
      const g = groups || Reminders.classify();
      const count = g.overdue.length + g.today.length;
      const badge = document.getElementById('navReminderBadge');
      if (badge) {
        badge.textContent = count > 99 ? '99+' : String(count);
        badge.hidden = count === 0;
        badge.title = g.overdue.length + ' overdue, ' + g.today.length + ' due today';
      }
    },

    render() {
      const groups = Reminders.classify();
      const horizon = Utils.addDays(Utils.todayISO(), UPCOMING_WINDOW_DAYS);
      const upcoming = groups.upcoming.filter((i) => i.schedule.nextDue <= horizon);
      const later = groups.upcoming.length - upcoming.length;

      UI.setText('countOverdue', String(groups.overdue.length));
      UI.setText('countToday', String(groups.today.length));
      UI.setText('countUpcoming', String(upcoming.length));

      const fill = (id, items, empty) => {
        const el = document.getElementById(id);
        if (!el) return;
        el.innerHTML = items.length ? items.map(cardHTML).join('') : UI.emptyState(Object.assign({ compact: true }, empty));
      };

      const hasPlants = Storage.listPlants().length > 0;
      fill('remindersOverdue', groups.overdue, { icon: 'shield-check', title: 'Nothing overdue', text: 'Lovely — every plant is on track.' });
      fill('remindersToday', groups.today, { icon: 'sun', title: 'All clear today', text: hasPlants ? 'No care is due today.' : 'Add a plant to start receiving reminders.' });
      fill('remindersUpcoming', upcoming, {
        icon: 'calendar-check',
        title: 'Nothing coming up',
        text: 'No care is scheduled in the next ' + UPCOMING_WINDOW_DAYS + ' days.',
        action: hasPlants ? 'add-schedule' : 'add-plant',
        actionText: hasPlants ? 'New schedule' : 'Add a plant',
        actionIcon: hasPlants ? 'calendar-plus' : 'plus'
      });

      if (later > 0) {
        const list = document.getElementById('remindersUpcoming');
        if (list) {
          list.insertAdjacentHTML('beforeend',
            '<a class="link-btn" href="#scheduler">' + later + ' more scheduled later ' + UI.icon('arrow-right') + '</a>');
        }
      }

      Reminders.renderBadge(groups);
      UI.icons();
      return groups;
    }
  };

  window.PlantCareReminders = Reminders;
})();