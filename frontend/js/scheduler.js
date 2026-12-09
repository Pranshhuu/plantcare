/* ==========================================================================
   PlantCare — scheduler.js
   Care schedules are the single source of truth for every care date.
   Create / edit / delete schedules, complete tasks (with automatic next-due
   calculation for recurring tasks) and render the scheduler table.
   ========================================================================== */
(function () {
  'use strict';

  const Utils = window.PlantCareUtils;
  const UI = window.PlantCareUI;
  const Storage = window.PlantCareStorage;

  const MAX_DAYS_AHEAD = 730;
  const state = { activity: 'all', bound: false, saving: false, originalDue: '' };
  const inFlight = new Set(); // prevents double completion from fast double-clicks

  function fieldValue(id) {
    const el = document.getElementById(id);
    return el ? String(el.value || '').trim() : '';
  }

  function selectedActivity() {
    const checked = document.querySelector('input[name="scheduleActivity"]:checked');
    return checked ? checked.value : '';
  }

  function setActivity(key) {
    UI.$$('input[name="scheduleActivity"]').forEach((input) => { input.checked = input.value === key; });
  }

  function syncRecurring() {
    const recurring = document.getElementById('scheduleRecurring');
    const interval = document.getElementById('scheduleInterval');
    if (!recurring || !interval) return;
    interval.disabled = !recurring.checked;
    const wrap = interval.closest('.field');
    if (wrap) wrap.style.opacity = recurring.checked ? '' : '0.5';
  }

  function populatePlantSelect(selectedId) {
    const select = document.getElementById('schedulePlant');
    if (!select) return;
    const plants = Storage.listPlants().sort((a, b) => a.name.localeCompare(b.name));
    select.innerHTML = '<option value="">Select a plant</option>' +
      plants.map((p) => '<option value="' + Utils.esc(p.id) + '">' + Utils.esc(p.name) + (p.location ? ' — ' + Utils.esc(p.location) : '') + '</option>').join('');
    select.value = selectedId && plants.some((p) => p.id === selectedId) ? selectedId : '';
  }

  // Next state of a schedule after completion (called inside the storage write)
  function computeNext(schedule, today) {
    if (schedule.recurring) {
      return { nextDue: Utils.addDays(today, schedule.intervalDays), active: true, completedAt: null };
    }
    return { active: false, completedAt: new Date().toISOString() };
  }

  function validate(editing) {
    const errors = {};
    const plantId = fieldValue('schedulePlant');
    const activity = selectedActivity();
    const nextDue = fieldValue('scheduleDue');
    const recurringEl = document.getElementById('scheduleRecurring');
    const recurring = !!(recurringEl && recurringEl.checked);
    const intervalRaw = fieldValue('scheduleInterval');
    const intervalNum = Number(intervalRaw);
    const today = Utils.todayISO();

    const plant = plantId ? Storage.getPlant(plantId) : null;
    if (!plant) errors.schedulePlant = 'Please select a plant.';
    if (!Utils.isActivity(activity)) errors.scheduleActivity = 'Please choose an activity.';

    if (!nextDue) errors.scheduleDue = 'Please choose the next due date.';
    else if (!Utils.isValidISODate(nextDue)) errors.scheduleDue = 'Please enter a valid date.';
    else {
      const unchanged = editing && nextDue === state.originalDue;
      if (!unchanged && Utils.diffDays(today, nextDue) < 0) errors.scheduleDue = 'The due date cannot be in the past.';
      else if (Utils.diffDays(today, nextDue) > MAX_DAYS_AHEAD) errors.scheduleDue = 'Please choose a date within the next two years.';
    }

    if (recurring && (!intervalRaw || !Number.isInteger(intervalNum) || intervalNum < 1 || intervalNum > 365)) {
      errors.scheduleInterval = 'Enter a whole number of days between 1 and 365.';
    }

    if (plant && Utils.isActivity(activity)) {
      const duplicate = Storage.listSchedules().find((s) =>
        s.plantId === plantId && s.activity === activity && s.active && (!editing || s.id !== editing.id));
      if (duplicate) {
        errors.schedulePlant = plant.name + ' already has an active ' + Utils.activity(activity).label.toLowerCase() +
          ' schedule. Edit that one instead.';
      }
    }

    const fallbackInterval = editing ? editing.intervalDays : 7;
    return {
      errors,
      plant,
      values: {
        plantId,
        activity,
        nextDue,
        recurring,
        intervalDays: recurring ? intervalNum : (Number.isInteger(intervalNum) && intervalNum >= 1 && intervalNum <= 365 ? intervalNum : fallbackInterval),
        notes: fieldValue('scheduleNotes').slice(0, 200),
        active: true,
        completedAt: null
      }
    };
  }

  async function submitForm(event) {
    event.preventDefault();
    if (state.saving) return;
    const form = event.currentTarget;
    UI.clearFormErrors(form);
    UI.setFieldError('scheduleActivity', '');

    const id = fieldValue('scheduleId');
    const editing = id ? Storage.getSchedule(id) : null;
    if (id && !editing) {
      UI.closeModal('scheduleModal');
      UI.toast({ type: 'error', title: 'Schedule not found', text: 'It may have been deleted.' });
      return;
    }

    const { errors, values, plant } = validate(editing);
    if (Object.keys(errors).length) {
      Object.keys(errors).forEach((field) => UI.setFieldError(field, errors[field]));
      UI.focusFirstError(form);
      return;
    }

    state.saving = true;
    const btn = document.getElementById('scheduleSubmitBtn');
    if (btn) btn.disabled = true;
    try {
      const a = Utils.activity(values.activity);
      if (editing) {
        Storage.updateSchedule(editing.id, values);
        UI.toast({ title: 'Schedule updated', text: a.label + ' for ' + plant.name + ' · next ' + Utils.formatDate(values.nextDue, { day: 'numeric', month: 'short' }) + '.' });
      } else {
        Storage.addSchedule(values);
        UI.toast({ title: 'Schedule created', text: a.label + ' for ' + plant.name + (values.recurring ? ' every ' + values.intervalDays + ' days.' : ' (one-time).') });
      }
      UI.closeModal('scheduleModal');
      Utils.emit('data:changed', { source: 'scheduler' });
    } catch (err) {
      console.error('[PlantCare] Saving schedule failed', err);
      UI.toast({ type: 'error', title: 'Could not save schedule', text: Storage.describeError(err) });
    } finally {
      state.saving = false;
      if (btn) btn.disabled = false;
    }
  }

  function rowHTML(s, plant) {
    const status = Utils.scheduleStatus(s);
    const idAttr = ' data-schedule-id="' + Utils.esc(s.id) + '"';
    const repeats = s.recurring
      ? '<span class="cell-strong">Every ' + s.intervalDays + (s.intervalDays === 1 ? ' day' : ' days') + '</span>'
      : '<span class="cell-muted">One-time</span>';
    const due = s.active
      ? '<div class="cell-strong">' + Utils.esc(Utils.formatDate(s.nextDue)) + '</div><div class="cell-muted">' + Utils.esc(Utils.relativeDue(s.nextDue)) + '</div>'
      : '<div class="cell-muted">Done ' + Utils.esc(s.completedAt ? Utils.formatDate(Utils.dateOf(s.completedAt)) : '') + '</div>';
    const completeBtn = s.active
      ? '<button class="icon-btn icon-btn--sm" type="button" data-action="complete-task"' + idAttr + ' title="Mark as done" aria-label="Mark as done">' + UI.icon('check') + '</button>'
      : '';
    return '<tr' + idAttr + '>' +
      '<td><a class="cell-plant" href="#plant/' + Utils.esc(plant.id) + '">' + UI.thumb(plant.image, plant.name) +
        '<div><p class="cell-plant__name">' + Utils.esc(plant.name) + '</p><p class="cell-plant__sub">' + Utils.esc(plant.location || plant.category) + '</p></div></a></td>' +
      '<td>' + UI.activityChip(s.activity) + '</td>' +
      '<td>' + repeats + '</td>' +
      '<td>' + due + '</td>' +
      '<td>' + UI.statusBadge(status) + '</td>' +
      '<td class="ta-right"><div class="cell-actions">' + completeBtn +
        '<button class="icon-btn icon-btn--sm" type="button" data-action="edit-schedule"' + idAttr + ' title="Edit schedule" aria-label="Edit schedule">' + UI.icon('pencil') + '</button>' +
        '<button class="icon-btn icon-btn--sm icon-btn--danger" type="button" data-action="delete-schedule"' + idAttr + ' title="Delete schedule" aria-label="Delete schedule">' + UI.icon('trash-2') + '</button>' +
      '</div></td></tr>';
  }

  const Scheduler = {
    computeNext,

    init() {
      if (state.bound) return;
      state.bound = true;

      const tabs = document.getElementById('schedulerTabs');
      if (tabs) {
        tabs.addEventListener('click', (event) => {
          const tab = event.target.closest('.tab[data-activity]');
          if (!tab) return;
          state.activity = tab.dataset.activity;
          UI.$$('.tab', tabs).forEach((t) => t.classList.toggle('is-active', t === tab));
          Scheduler.renderTable();
        });
      }

      const form = document.getElementById('scheduleForm');
      if (form) form.addEventListener('submit', submitForm);

      const recurring = document.getElementById('scheduleRecurring');
      if (recurring) recurring.addEventListener('change', syncRecurring);
    },

    // presets: { plantId, activity } (used by "Add schedule" buttons)
    openForm(scheduleId, presets) {
      const opts = presets || {};
      if (!Storage.listPlants().length) {
        UI.toast({ type: 'info', title: 'Add a plant first', text: 'Schedules belong to a plant in your collection.' });
        const Plants = window.PlantCarePlants;
        if (Plants) Plants.openForm();
        return;
      }
      const editing = scheduleId ? Storage.getSchedule(scheduleId) : null;
      if (scheduleId && !editing) {
        UI.toast({ type: 'error', title: 'Schedule not found', text: 'It may have been deleted.' });
        return;
      }

      const form = document.getElementById('scheduleForm');
      if (form) form.reset();
      UI.clearFormErrors(form);
      UI.setFieldError('scheduleActivity', '');

      const set = (id, value) => { const el = document.getElementById(id); if (el) el.value = value; };
      const today = Utils.todayISO();
      const dueInput = document.getElementById('scheduleDue');

      if (editing) {
        populatePlantSelect(editing.plantId);
        set('scheduleId', editing.id);
        setActivity(editing.activity);
        // A completed one-time task is re-activated by choosing a new date.
        const due = editing.active ? editing.nextDue : today;
        set('scheduleDue', due);
        state.originalDue = editing.active ? editing.nextDue : '';
        set('scheduleInterval', String(editing.intervalDays));
        const rec = document.getElementById('scheduleRecurring');
        if (rec) rec.checked = editing.recurring;
        set('scheduleNotes', editing.notes || '');
        UI.setText('scheduleModalTitle', 'Edit care schedule');
        if (dueInput) dueInput.min = editing.active && editing.nextDue < today ? editing.nextDue : today;
      } else {
        populatePlantSelect(opts.plantId);
        set('scheduleId', '');
        setActivity(Utils.isActivity(opts.activity) ? opts.activity : 'water');
        set('scheduleDue', today);
        state.originalDue = '';
        set('scheduleInterval', '7');
        const rec = document.getElementById('scheduleRecurring');
        if (rec) rec.checked = true;
        set('scheduleNotes', '');
        UI.setText('scheduleModalTitle', 'New care schedule');
        if (dueInput) dueInput.min = today;
      }
      if (dueInput) dueInput.max = Utils.addDays(today, MAX_DAYS_AHEAD);
      const btn = document.getElementById('scheduleSubmitBtn');
      if (btn) btn.innerHTML = UI.icon('check') + (editing ? 'Save changes' : 'Save schedule');
      syncRecurring();
      UI.openModal('scheduleModal');
    },

    // Completes the current occurrence: logs history, advances recurring dates.
    complete(scheduleId, options) {
      const opts = options || {};
      if (inFlight.has(scheduleId)) return null;
      inFlight.add(scheduleId);
      try {
        const result = Storage.completeSchedule(scheduleId, computeNext);
        const plant = Storage.getPlant(result.schedule.plantId);
        const a = Utils.activity(result.schedule.activity);
        if (!opts.silent) {
          UI.toast({
            title: a.past + ' ' + (plant ? plant.name : 'your plant'),
            text: result.schedule.active
              ? 'Next ' + a.label.toLowerCase() + ': ' + Utils.formatDate(result.schedule.nextDue, { weekday: 'short', day: 'numeric', month: 'short' }) + '.'
              : 'One-time task completed and saved to your history.'
          });
        }
        Utils.emit('data:changed', { source: 'scheduler', completed: scheduleId });
        return result;
      } catch (err) {
        if (err && err.code === 'DUPLICATE') {
          UI.toast({ type: 'info', title: 'Already done', text: err.message });
        } else {
          console.error('[PlantCare] Completing task failed', err);
          UI.toast({ type: 'error', title: 'Could not complete task', text: Storage.describeError(err) });
        }
        Utils.emit('data:changed', { source: 'scheduler' });
        return null;
      } finally {
        inFlight.delete(scheduleId);
      }
    },

    // Postpones a task by N days (no history entry is created)
    snooze(scheduleId, days) {
      const s = Storage.getSchedule(scheduleId);
      if (!s || !s.active) return null;
      const today = Utils.todayISO();
      const base = s.nextDue < today ? today : s.nextDue;
      try {
        const updated = Storage.updateSchedule(scheduleId, { nextDue: Utils.addDays(base, days || 1) });
        const plant = Storage.getPlant(s.plantId);
        UI.toast({ type: 'info', title: 'Reminder snoozed', text: Utils.activity(s.activity).label + (plant ? ' for ' + plant.name : '') + ' moved to ' + Utils.formatDate(updated.nextDue, { weekday: 'short', day: 'numeric', month: 'short' }) + '.' });
        Utils.emit('data:changed', { source: 'scheduler' });
        return updated;
      } catch (err) {
        UI.toast({ type: 'error', title: 'Could not snooze', text: Storage.describeError(err) });
        return null;
      }
    },

    async deleteSchedule(scheduleId) {
      const s = Storage.getSchedule(scheduleId);
      if (!s) {
        UI.toast({ type: 'error', title: 'Schedule not found' });
        return false;
      }
      const plant = Storage.getPlant(s.plantId);
      const a = Utils.activity(s.activity);
      const ok = await UI.confirm({
        title: 'Delete this schedule?',
        message: a.label + (plant ? ' for ' + plant.name : '') + ' will stop. Past care history is kept.',
        confirmText: 'Delete schedule'
      });
      if (!ok) return false;
      try {
        Storage.deleteSchedule(scheduleId);
        UI.toast({ title: 'Schedule deleted', text: a.label + (plant ? ' for ' + plant.name : '') + ' removed.' });
        Utils.emit('data:changed', { source: 'scheduler' });
        return true;
      } catch (err) {
        UI.toast({ type: 'error', title: 'Could not delete schedule', text: Storage.describeError(err) });
        return false;
      }
    },

    renderTable() {
      const body = document.getElementById('scheduleTableBody');
      const wrap = document.getElementById('scheduleTableWrap');
      const empty = document.getElementById('scheduleEmpty');
      const plants = new Map(Storage.listPlants().map((p) => [p.id, p]));
      const all = Storage.listSchedules().filter((s) => plants.has(s.plantId));

      ['water', 'fertilize', 'prune'].forEach((key) => {
        UI.setText('schedCount' + key.charAt(0).toUpperCase() + key.slice(1),
          String(all.filter((s) => s.activity === key && s.active).length));
      });

      if (!body) return;
      const list = all
        .filter((s) => state.activity === 'all' || s.activity === state.activity)
        .sort((a, b) => (a.active === b.active ? a.nextDue.localeCompare(b.nextDue) : a.active ? -1 : 1));

      if (!list.length) {
        body.innerHTML = '';
        if (wrap) wrap.hidden = true;
        if (empty) {
          const label = state.activity === 'all' ? '' : Utils.activity(state.activity).label.toLowerCase() + ' ';
          empty.innerHTML = plants.size
            ? UI.emptyState({ icon: 'calendar-clock', title: 'No ' + label + 'schedules yet', text: 'Create a routine and PlantCare will remind you when care is due.', action: 'add-schedule', actionText: 'New schedule', actionIcon: 'calendar-plus' })
            : UI.emptyState({ icon: 'sprout', title: 'Add a plant to begin', text: 'Schedules are attached to plants in your collection.', action: 'add-plant', actionText: 'Add a plant' });
        }
      } else {
        if (wrap) wrap.hidden = false;
        if (empty) empty.innerHTML = '';
        body.innerHTML = list.map((s) => rowHTML(s, plants.get(s.plantId))).join('');
      }
      UI.icons();
    }
  };

  window.PlantCareScheduler = Scheduler;
})();