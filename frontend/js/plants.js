/* ==========================================================================
   PlantCare — plants.js
   Plant collection: cards, search/filter/sort, add/edit/delete, detail view
   and image handling (upload → resize/compress → localStorage).
   ========================================================================== */
(function () {
  'use strict';

  const Utils = window.PlantCareUtils;
  const UI = window.PlantCareUI;
  const Storage = window.PlantCareStorage;

  const ACTIVITY_ORDER = ['water', 'fertilize', 'prune'];
  const MAX_UPLOAD_BYTES = 15 * 1024 * 1024; // raw file limit before compression
  const MAX_IMAGE_DIMENSION = 1000;          // px, longest edge after resize
  const TARGET_DATA_URL_LENGTH = 320 * 1024; // ≈240 KB of image data per photo

  const state = {
    query: '',
    category: 'all',
    sort: 'name',
    formImage: '',
    bound: false,
    saving: false
  };

  /* ------------------------------------------------------------------------
     Helpers
     ------------------------------------------------------------------------ */
  function activeSchedulesFor(plantId, schedules) {
    return schedules
      .filter((s) => s.plantId === plantId && s.active)
      .sort((a, b) => a.nextDue.localeCompare(b.nextDue) || ACTIVITY_ORDER.indexOf(a.activity) - ACTIVITY_ORDER.indexOf(b.activity));
  }

  function urgencyOf(plantSchedules) {
    const statuses = plantSchedules.map(Utils.scheduleStatus);
    if (statuses.includes('overdue')) return 'overdue';
    if (statuses.includes('today')) return 'today';
    return null;
  }

  function plantAge(plantedOn) {
    const days = Utils.diffDays(plantedOn, Utils.todayISO());
    if (days < 0) return 'Not yet planted';
    if (days < 1) return 'Planted today';
    if (days < 31) return days + (days === 1 ? ' day' : ' days');
    const months = Math.floor(days / 30.44);
    if (months < 12) return months + (months === 1 ? ' month' : ' months');
    const years = Math.floor(months / 12);
    const rest = months % 12;
    return years + (years === 1 ? ' year' : ' years') + (rest ? ' ' + rest + ' mo' : '');
  }

  function carePill(schedule) {
    const a = Utils.activity(schedule.activity);
    const status = Utils.scheduleStatus(schedule);
    const cls = status === 'overdue' ? ' is-overdue' : status === 'today' ? ' is-today' : '';
    return '<span class="care-pill care-pill--' + a.key + cls + '" title="' + Utils.esc(a.label + ': ' + Utils.relativeDue(schedule.nextDue)) + '">' +
      UI.icon(a.icon) + Utils.esc(a.verb + ' · ' + Utils.shortDue(schedule.nextDue)) + '</span>';
  }

  /* ------------------------------------------------------------------------
     Card markup (also used by the dashboard preview)
     ------------------------------------------------------------------------ */
  function cardHTML(plant, schedules, options) {
    const opts = options || {};
    const own = activeSchedulesFor(plant.id, schedules || []);
    const urgency = urgencyOf(own);
    const pills = own.length
      ? own.slice(0, opts.compact ? 2 : 3).map(carePill).join('')
      : '<span class="care-pill">' + UI.icon('calendar-plus') + 'No care scheduled</span>';
    const idAttr = ' data-plant-id="' + Utils.esc(plant.id) + '"';

    return '<article class="plant-card" data-action="view-plant"' + idAttr + ' tabindex="0" role="link" aria-label="View ' + Utils.esc(plant.name) + '">' +
      '<div class="plant-card__media">' +
        UI.media(plant.image, plant.name) +
        '<span class="plant-card__category">' + Utils.esc(plant.category) + '</span>' +
        '<div class="plant-card__actions">' +
          '<button class="plant-card__action" type="button" data-action="edit-plant"' + idAttr + ' title="Edit plant" aria-label="Edit ' + Utils.esc(plant.name) + '">' + UI.icon('pencil') + '</button>' +
          '<button class="plant-card__action plant-card__action--danger" type="button" data-action="delete-plant"' + idAttr + ' title="Delete plant" aria-label="Delete ' + Utils.esc(plant.name) + '">' + UI.icon('trash-2') + '</button>' +
        '</div>' +
        (urgency ? '<div class="plant-card__status">' + UI.statusBadge(urgency, urgency === 'overdue' ? 'Needs care' : 'Due today') + '</div>' : '') +
      '</div>' +
      '<div class="plant-card__body">' +
        '<div>' +
          '<h3 class="plant-card__name">' + Utils.esc(plant.name) + '</h3>' +
          '<p class="plant-card__location">' + UI.icon('map-pin') + Utils.esc(plant.location || 'No location') + '</p>' +
        '</div>' +
        '<div class="care-pills">' + pills + '</div>' +
      '</div>' +
    '</article>';
  }

  /* ------------------------------------------------------------------------
     Image processing
     ------------------------------------------------------------------------ */
  function loadImageFromFile(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('read'));
      reader.onload = () => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('decode'));
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  async function compressImage(file) {
    const img = await loadImageFromFile(file);
    const scale = Math.min(1, MAX_IMAGE_DIMENSION / Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height));
    let width = Math.max(1, Math.round((img.naturalWidth || img.width) * scale));
    let height = Math.max(1, Math.round((img.naturalHeight || img.height) * scale));
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('canvas');

    let quality = 0.82;
    let dataUrl = '';
    for (let attempt = 0; attempt < 6; attempt++) {
      canvas.width = width;
      canvas.height = height;
      ctx.fillStyle = '#F7F8EF'; // transparent PNGs get the cream background
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);
      dataUrl = canvas.toDataURL('image/jpeg', quality);
      if (dataUrl.length <= TARGET_DATA_URL_LENGTH) break;
      if (quality > 0.55) quality -= 0.12;
      else { width = Math.round(width * 0.8); height = Math.round(height * 0.8); }
    }
    if (!Utils.safeImage(dataUrl)) throw new Error('encode');
    return dataUrl;
  }

  function setFormImage(src) {
    state.formImage = Utils.safeImage(src);
    const preview = document.getElementById('plantImagePreview');
    if (!preview) return;
    UI.$$(':scope > img', preview).forEach((el) => el.remove());
    UI.$$(':scope > .media-fallback', preview).forEach((el) => el.remove());
    const placeholder = UI.$$(':scope > svg, :scope > i', preview);
    const removeBtn = document.getElementById('plantImageRemove');

    if (state.formImage) {
      const img = document.createElement('img');
      img.src = state.formImage;
      img.alt = 'Selected plant photo';
      img.dataset.fallback = 'media';
      preview.insertBefore(img, removeBtn || null);
      placeholder.forEach((el) => { el.style.display = 'none'; });
      if (removeBtn) removeBtn.hidden = false;
    } else {
      placeholder.forEach((el) => { el.style.display = ''; });
      if (removeBtn) removeBtn.hidden = true;
    }
    UI.$$('#presetImages .preset-thumb').forEach((btn) => {
      btn.classList.toggle('is-selected', btn.dataset.preset === state.formImage);
      btn.setAttribute('aria-pressed', btn.dataset.preset === state.formImage ? 'true' : 'false');
    });
  }

  async function handleImageFile(file) {
    UI.setFieldError('plantImageInput', '');
    if (!file) return;
    if (!/^image\//.test(file.type || '')) {
      UI.setFieldError('plantImageInput', 'Please choose an image file (JPG, PNG or WebP).');
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      UI.setFieldError('plantImageInput', 'That image is larger than 15 MB. Please choose a smaller photo.');
      return;
    }
    const dropzone = document.getElementById('plantImageDropzone');
    if (dropzone) dropzone.setAttribute('aria-busy', 'true');
    try {
      const dataUrl = await compressImage(file);
      setFormImage(dataUrl);
    } catch (err) {
      console.warn('[PlantCare] Image processing failed', err);
      UI.setFieldError('plantImageInput', 'This image could not be read. Try a JPG or PNG (HEIC photos may not be supported).');
    } finally {
      if (dropzone) dropzone.removeAttribute('aria-busy');
      const input = document.getElementById('plantImageInput');
      if (input) input.value = '';
    }
  }

  function renderPresets() {
    const grid = document.getElementById('presetImages');
    if (!grid) return;
    grid.innerHTML = Utils.PRESET_IMAGES.map((p) =>
      '<button class="preset-thumb" type="button" data-preset="' + Utils.esc(p.src) + '" title="' + Utils.esc(p.name) + '" aria-label="Use ' + Utils.esc(p.name) + ' photo" aria-pressed="false">' +
      '<img src="' + Utils.esc(p.src) + '" alt="" loading="lazy" data-fallback="thumb" /></button>'
    ).join('');
  }

  /* ------------------------------------------------------------------------
     Form
     ------------------------------------------------------------------------ */
  const CARE_FIELDS = {
    water: { enabled: 'careWaterEnabled', every: 'careWaterEvery', fallback: 7 },
    fertilize: { enabled: 'careFertilizeEnabled', every: 'careFertilizeEvery', fallback: 30 },
    prune: { enabled: 'carePruneEnabled', every: 'carePruneEvery', fallback: 60 }
  };

  function syncCareRows() {
    Object.keys(CARE_FIELDS).forEach((key) => {
      const toggle = document.getElementById(CARE_FIELDS[key].enabled);
      const row = document.querySelector('.care-row[data-care="' + key + '"]');
      const input = document.getElementById(CARE_FIELDS[key].every);
      const on = !!(toggle && toggle.checked);
      if (row) row.classList.toggle('is-disabled', !on);
      if (input) input.disabled = !on;
    });
  }

  function fieldValue(id) {
    const el = document.getElementById(id);
    return el ? String(el.value || '').trim() : '';
  }

  function validateForm(isEdit) {
    const errors = {};
    const name = fieldValue('plantName');
    const category = fieldValue('plantCategory');
    const location = fieldValue('plantLocation');
    const plantedOn = fieldValue('plantDate');

    if (!name) errors.plantName = 'Please enter a plant name.';
    else if (name.length < 2) errors.plantName = 'Plant name must be at least 2 characters.';

    if (!Utils.CATEGORIES.includes(category)) errors.plantCategory = 'Please choose a category.';

    if (!location) errors.plantLocation = 'Where does this plant live?';

    if (!plantedOn) errors.plantDate = 'Please choose the planting date.';
    else if (!Utils.isValidISODate(plantedOn)) errors.plantDate = 'Please enter a valid date.';
    else if (Utils.diffDays(Utils.todayISO(), plantedOn) > 0) errors.plantDate = 'Planting date cannot be in the future.';
    else if (plantedOn < '1900-01-01') errors.plantDate = 'Please enter a realistic planting date.';

    const care = [];
    if (!isEdit) {
      Object.keys(CARE_FIELDS).forEach((key) => {
        const f = CARE_FIELDS[key];
        const toggle = document.getElementById(f.enabled);
        if (!toggle || !toggle.checked) return;
        const raw = fieldValue(f.every);
        const n = Number(raw);
        if (!raw || !Number.isInteger(n) || n < 1 || n > 365) {
          errors.careConfig = Utils.activity(key).label + ' interval must be a whole number between 1 and 365 days.';
          return;
        }
        care.push({ activity: key, intervalDays: n });
      });
    }

    return {
      errors,
      values: { name, category, location, plantedOn, notes: fieldValue('plantNotes').slice(0, 400), image: state.formImage },
      care
    };
  }

  function resetForm() {
    const form = document.getElementById('plantForm');
    if (form) form.reset();
    UI.clearFormErrors(form);
    UI.setFieldError('plantImageInput', '');
    UI.setFieldError('careConfig', '');
    setFormImage('');
  }

  async function submitForm(event) {
    event.preventDefault();
    if (state.saving) return;
    const form = event.currentTarget;
    const id = fieldValue('plantId');
    const isEdit = !!id;
    UI.clearFormErrors(form);
    UI.setFieldError('careConfig', '');

    const { errors, values, care } = validateForm(isEdit);
    if (Object.keys(errors).length) {
      Object.keys(errors).forEach((field) => UI.setFieldError(field, errors[field]));
      UI.focusFirstError(form);
      return;
    }

    state.saving = true;
    const submitBtn = document.getElementById('plantSubmitBtn');
    if (submitBtn) submitBtn.disabled = true;
    try {
      if (isEdit) {
        const updated = Storage.updatePlant(id, values);
        UI.closeModal('plantModal');
        UI.toast({ title: 'Plant updated', text: updated.name + ' has been saved.' });
      } else {
        const today = Utils.todayISO();
        const schedules = care.map((c) => ({
          activity: c.activity,
          intervalDays: c.intervalDays,
          nextDue: Utils.addDays(today, c.intervalDays),
          recurring: true,
          notes: ''
        }));
        const created = Storage.addPlant(values, schedules);
        UI.closeModal('plantModal');
        const first = schedules.slice().sort((a, b) => a.nextDue.localeCompare(b.nextDue))[0];
        UI.toast({
          title: created.name + ' added',
          text: first ? 'Next ' + Utils.activity(first.activity).label.toLowerCase() + ': ' + Utils.formatDate(first.nextDue, { weekday: 'short', day: 'numeric', month: 'short' }) + '.'
                      : 'Add care schedules anytime from the Care Scheduler.'
        });
      }
      Utils.emit('data:changed', { source: 'plants' });
    } catch (err) {
      console.error('[PlantCare] Saving plant failed', err);
      UI.toast({ type: 'error', title: 'Could not save plant', text: Storage.describeError(err) });
    } finally {
      state.saving = false;
      if (submitBtn) submitBtn.disabled = false;
    }
  }

  /* ------------------------------------------------------------------------
     Public module
     ------------------------------------------------------------------------ */
  const Plants = {
    cardHTML,
    plantAge,
    activeSchedulesFor,

    init() {
      if (state.bound) return;
      state.bound = true;
      renderPresets();

      const search = document.getElementById('plantSearch');
      if (search) {
        search.addEventListener('input', Utils.debounce(() => {
          state.query = search.value.trim().toLowerCase();
          Plants.renderGrid();
        }, 150));
      }

      const filters = document.getElementById('plantFilters');
      if (filters) {
        filters.addEventListener('click', (event) => {
          const chip = event.target.closest('.filter-chip[data-filter]');
          if (!chip) return;
          state.category = chip.dataset.filter;
          UI.$$('.filter-chip', filters).forEach((c) => {
            c.classList.toggle('is-active', c === chip);
            c.setAttribute('aria-pressed', c === chip ? 'true' : 'false');
          });
          Plants.renderGrid();
        });
      }

      const sort = document.getElementById('plantSort');
      if (sort) {
        sort.addEventListener('change', () => {
          state.sort = sort.value;
          Plants.renderGrid();
        });
      }

      const form = document.getElementById('plantForm');
      if (form) form.addEventListener('submit', submitForm);

      Object.keys(CARE_FIELDS).forEach((key) => {
        const toggle = document.getElementById(CARE_FIELDS[key].enabled);
        if (toggle) toggle.addEventListener('change', syncCareRows);
      });

      const fileInput = document.getElementById('plantImageInput');
      if (fileInput) fileInput.addEventListener('change', () => handleImageFile(fileInput.files && fileInput.files[0]));

      const removeBtn = document.getElementById('plantImageRemove');
      if (removeBtn) removeBtn.addEventListener('click', (event) => { event.preventDefault(); setFormImage(''); });

      const presets = document.getElementById('presetImages');
      if (presets) {
        presets.addEventListener('click', (event) => {
          const btn = event.target.closest('.preset-thumb[data-preset]');
          if (!btn) return;
          UI.setFieldError('plantImageInput', '');
          setFormImage(btn.dataset.preset === state.formImage ? '' : btn.dataset.preset);
        });
      }

      const dropzone = document.getElementById('plantImageDropzone');
      if (dropzone) {
        ['dragenter', 'dragover'].forEach((type) => dropzone.addEventListener(type, (event) => {
          event.preventDefault();
          dropzone.classList.add('is-dragover');
        }));
        ['dragleave', 'dragend'].forEach((type) => dropzone.addEventListener(type, (event) => {
          if (!dropzone.contains(event.relatedTarget)) dropzone.classList.remove('is-dragover');
        }));
        dropzone.addEventListener('drop', (event) => {
          event.preventDefault();
          dropzone.classList.remove('is-dragover');
          const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
          handleImageFile(file);
        });
      }
    },

    openForm(plantId) {
      resetForm();
      const plant = plantId ? Storage.getPlant(plantId) : null;
      if (plantId && !plant) {
        UI.toast({ type: 'error', title: 'Plant not found', text: 'It may have been deleted.' });
        return;
      }
      const isEdit = !!plant;
      const set = (id, value) => { const el = document.getElementById(id); if (el) el.value = value; };

      set('plantId', isEdit ? plant.id : '');
      UI.setText('plantModalTitle', isEdit ? 'Edit ' + plant.name : 'Add a new plant');
      UI.setText('plantModalSubtitle', isEdit ? 'Update the details of this plant.' : 'Give your plant a home in your collection.');
      const submit = document.getElementById('plantSubmitBtn');
      if (submit) submit.innerHTML = UI.icon('check') + (isEdit ? 'Save changes' : 'Save plant');

      const careSection = document.getElementById('plantCareSection');
      const editNote = document.getElementById('plantCareEditNote');
      if (careSection) careSection.hidden = isEdit;
      if (editNote) editNote.hidden = !isEdit;

      if (isEdit) {
        set('plantName', plant.name);
        set('plantCategory', plant.category);
        set('plantLocation', plant.location);
        set('plantDate', plant.plantedOn);
        set('plantNotes', plant.notes);
        setFormImage(plant.image);
      } else {
        set('plantDate', Utils.todayISO());
        Object.keys(CARE_FIELDS).forEach((key) => {
          const f = CARE_FIELDS[key];
          set(f.every, String(f.fallback));
        });
      }
      const dateInput = document.getElementById('plantDate');
      if (dateInput) dateInput.max = Utils.todayISO();
      syncCareRows();
      UI.openModal('plantModal');
    },

    async deletePlant(plantId) {
      const plant = Storage.getPlant(plantId);
      if (!plant) {
        UI.toast({ type: 'error', title: 'Plant not found' });
        return false;
      }
      const count = Storage.schedulesForPlant(plantId).length;
      const ok = await UI.confirm({
        title: 'Delete ' + plant.name + '?',
        message: (count ? 'Its ' + count + (count === 1 ? ' care schedule' : ' care schedules') + ' will also be removed. ' : '') +
                 'Past care history is kept. This cannot be undone.',
        confirmText: 'Delete plant'
      });
      if (!ok) return false;
      try {
        Storage.deletePlant(plantId);
        UI.toast({ title: plant.name + ' deleted', text: count ? count + (count === 1 ? ' schedule' : ' schedules') + ' removed. History kept.' : 'History kept.' });
        if (window.location.hash === '#plant/' + plantId) window.location.hash = '#plants';
        Utils.emit('data:changed', { source: 'plants' });
        return true;
      } catch (err) {
        UI.toast({ type: 'error', title: 'Could not delete plant', text: Storage.describeError(err) });
        return false;
      }
    },

    filteredPlants() {
      const plants = Storage.listPlants();
      const schedules = Storage.listSchedules();
      const q = state.query;
      let list = plants.filter((p) => {
        if (state.category !== 'all' && p.category !== state.category) return false;
        if (!q) return true;
        return p.name.toLowerCase().includes(q) || p.location.toLowerCase().includes(q) || p.category.toLowerCase().includes(q);
      });
      const nextDueOf = (p) => {
        const own = activeSchedulesFor(p.id, schedules);
        return own.length ? own[0].nextDue : '9999-12-31';
      };
      if (state.sort === 'recent') list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      else if (state.sort === 'due') list.sort((a, b) => nextDueOf(a).localeCompare(nextDueOf(b)) || a.name.localeCompare(b.name));
      else list.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
      return { list, total: plants.length, schedules };
    },

    renderGrid() {
      const grid = document.getElementById('plantsGrid');
      if (!grid) return;
      const { list, total, schedules } = Plants.filteredPlants();
      const count = document.getElementById('plantResultsCount');

      if (!total) {
        if (count) count.textContent = '';
        grid.innerHTML = UI.emptyState({
          icon: 'sprout',
          title: 'Your collection is waiting',
          text: 'Add your first plant to start tracking watering, fertilizing and pruning.',
          action: 'add-plant',
          actionText: 'Add your first plant'
        });
      } else if (!list.length) {
        if (count) count.textContent = 'No plants match your filters';
        grid.innerHTML = UI.emptyState({
          icon: 'search-x',
          title: 'No matching plants',
          text: 'Try a different search term or category.'
        });
      } else {
        if (count) {
          count.textContent = list.length === total
            ? total + (total === 1 ? ' plant' : ' plants')
            : 'Showing ' + list.length + ' of ' + total + ' plants';
        }
        grid.innerHTML = list.map((p) => cardHTML(p, schedules)).join('') +
          '<button class="plant-card plant-card--add" type="button" data-action="add-plant">' +
            '<span class="add-icon">' + UI.icon('plus') + '</span>' +
            '<span class="add-title">Add a plant</span>' +
            '<span class="add-text">Grow your collection</span>' +
          '</button>';
      }
      UI.icons();
    },

    // Returns the plant (for the page title) or null if not found
    renderDetail(plantId) {
      const container = document.getElementById('plantDetailContent');
      if (!container) return null;
      const plant = Storage.getPlant(plantId);
      if (!plant) {
        container.innerHTML = '<div class="card">' + UI.emptyState({
          icon: 'leaf',
          title: 'Plant not found',
          text: 'This plant may have been deleted.',
          action: 'add-plant',
          actionText: 'Add a plant'
        }) + '</div>';
        UI.icons();
        return null;
      }

      const schedules = Storage.schedulesForPlant(plant.id);
      const activeCount = schedules.filter((s) => s.active).length;
      const logs = Storage.listLogs().filter((l) => l.plantId === plant.id);
      const idAttr = ' data-plant-id="' + Utils.esc(plant.id) + '"';

      const fact = (icon, label, value) =>
        '<div class="fact"><p class="fact__label">' + UI.icon(icon) + Utils.esc(label) + '</p><p class="fact__value">' + Utils.esc(value) + '</p></div>';

      const tiles = ACTIVITY_ORDER.map((key) => {
        const a = Utils.activity(key);
        const sched = schedules
          .filter((s) => s.activity === key)
          .sort((x, y) => (x.active === y.active ? x.nextDue.localeCompare(y.nextDue) : x.active ? -1 : 1))[0];
        if (!sched) {
          return '<div class="care-tile care-tile--empty care-tile--' + key + '">' +
            '<div class="care-tile__head"><span class="care-tile__icon">' + UI.icon(a.icon) + '</span></div>' +
            '<p class="care-tile__label">' + a.label + '</p>' +
            '<p class="care-tile__value">Not scheduled</p>' +
            '<p class="care-tile__meta"><button class="link-btn" type="button" data-action="add-schedule"' + idAttr + ' data-activity="' + key + '">' + UI.icon('plus') + 'Add ' + a.label.toLowerCase() + ' schedule</button></p>' +
            '</div>';
        }
        const status = Utils.scheduleStatus(sched);
        let pct = 100;
        let value = 'Completed';
        let meta = 'One-time task';
        if (sched.active) {
          const daysLeft = Utils.diffDays(Utils.todayISO(), sched.nextDue);
          pct = sched.recurring ? Math.max(4, Math.min(100, Math.round(((sched.intervalDays - daysLeft) / sched.intervalDays) * 100))) : (daysLeft <= 0 ? 100 : 50);
          value = Utils.relativeDue(sched.nextDue);
          meta = (sched.recurring ? 'Every ' + sched.intervalDays + (sched.intervalDays === 1 ? ' day' : ' days') : 'One-time task') +
                 ' · ' + (sched.lastCompleted ? 'last done ' + Utils.timeAgo(sched.lastCompleted).toLowerCase() : 'not done yet');
        } else if (sched.completedAt) {
          meta = 'Done ' + Utils.timeAgo(sched.completedAt).toLowerCase();
        }
        return '<div class="care-tile care-tile--' + key + '">' +
          '<div class="care-tile__head"><span class="care-tile__icon">' + UI.icon(a.icon) + '</span>' + UI.statusBadge(status) + '</div>' +
          '<p class="care-tile__label">Next ' + a.label.toLowerCase() + '</p>' +
          '<p class="care-tile__value">' + Utils.esc(value) + '</p>' +
          '<p class="care-tile__meta">' + Utils.esc(meta) + '</p>' +
          '<div class="progress" aria-hidden="true"><span style="width:' + pct + '%"></span></div>' +
          '</div>';
      }).join('');

      const History = window.PlantCareHistory;
      const historyBody = logs.length
        ? (History && typeof History.timelineHTML === 'function' ? History.timelineHTML(logs.slice(0, 12)) : '')
        : UI.emptyState({ compact: true, icon: 'history', title: 'No care logged yet', text: 'Completed tasks for this plant will appear here.' });

      container.innerHTML =
        '<div class="detail-hero">' +
          '<div class="detail-media">' + UI.media(plant.image, plant.name) +
            '<span class="plant-card__category">' + Utils.esc(plant.category) + '</span></div>' +
          '<div class="detail-info">' +
            '<div>' +
              '<p class="eyebrow">Plant profile</p>' +
              '<h1 class="detail-title">' + Utils.esc(plant.name) + '</h1>' +
              '<p class="detail-location">' + UI.icon('map-pin') + Utils.esc(plant.location || 'No location') + '</p>' +
            '</div>' +
            '<div class="detail-facts">' +
              fact('tag', 'Category', plant.category) +
              fact('calendar', 'Planted on', Utils.formatDate(plant.plantedOn)) +
              fact('sprout', 'Age', plantAge(plant.plantedOn)) +
              fact('calendar-clock', 'Active schedules', String(activeCount)) +
            '</div>' +
            (plant.notes ? '<p class="detail-notes">' + Utils.esc(plant.notes) + '</p>' : '') +
            '<div class="detail-actions">' +
              '<button class="btn btn--primary" type="button" data-action="edit-plant"' + idAttr + '>' + UI.icon('pencil') + 'Edit plant</button>' +
              '<button class="btn btn--secondary" type="button" data-action="add-schedule"' + idAttr + '>' + UI.icon('calendar-plus') + 'Add schedule</button>' +
              '<button class="btn btn--danger-soft" type="button" data-action="delete-plant"' + idAttr + '>' + UI.icon('trash-2') + 'Delete</button>' +
            '</div>' +
          '</div>' +
        '</div>' +
        '<div class="section-head">' +
          '<div><p class="eyebrow">Routine</p><h2 class="section-title">Care schedule</h2></div>' +
          '<a href="#scheduler" class="link-btn">Manage in scheduler ' + UI.icon('arrow-right') + '</a>' +
        '</div>' +
        '<div class="care-tiles">' + tiles + '</div>' +
        '<div class="section-head">' +
          '<div><p class="eyebrow">Journal</p><h2 class="section-title">Care history</h2></div>' +
          '<a href="#history" class="link-btn">Full history ' + UI.icon('arrow-right') + '</a>' +
        '</div>' +
        '<article class="card"><div class="timeline">' + historyBody + '</div></article>';

      UI.icons();
      return plant;
    }
  };

  window.PlantCarePlants = Plants;
})();