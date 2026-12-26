const el = {
  statusBadge: document.getElementById('statusBadge'),
  statusText: document.getElementById('statusText'),
  lastCheckText: document.getElementById('lastCheckText'),
  summaryBox: document.getElementById('summaryBox'),
  btnReadTab: document.getElementById('btnReadTab'),
  readPreview: document.getElementById('readPreview'),
  fromStation: document.getElementById('fromStation'),
  toStation: document.getElementById('toStation'),
  startDateInput: document.getElementById('startDateInput'),
  endDateInput: document.getElementById('endDateInput'),
  passengerCount: document.getElementById('passengerCount'),
  seatTypesGroup: document.getElementById('seatTypesGroup'),
  btnAddDateRange: document.getElementById('btnAddDateRange'),
  btnAddRoute: document.getElementById('btnAddRoute'),
  draftDates: document.getElementById('draftDates'),
  routesList: document.getElementById('routesList'),
  intervalMinutes: document.getElementById('intervalMinutes'),
  telegramChatId: document.getElementById('telegramChatId'),
  telegramBotToken: document.getElementById('telegramBotToken'),
  btnSaveSettings: document.getElementById('btnSaveSettings'),
  btnTestTelegram: document.getElementById('btnTestTelegram'),
  btnToggleMonitor: document.getElementById('btnToggleMonitor')
};

let config = {
  intervalMinutes: 5,
  telegramBotToken: '',
  telegramChatId: '',
  routes: []
};

let state = {
  isMonitoring: false,
  statusKind: 'idle',
  statusMessage: 'Takip durduruldu.',
  lastCheckAt: null
};

let nextAlarmAt = null;

let draftDates = [];

function sendMessage(payload) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(payload, (response) => resolve(response || { ok: false }));
  });
}

function formatDateTr(iso) {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  const [y, m, d] = iso.split('-');
  return `${d}.${m}.${y}`;
}

function renderStatus() {
  el.statusText.textContent = state.statusMessage || 'Hazır.';
  const lastPart = state.lastCheckAt
    ? `Son kontrol: ${new Date(state.lastCheckAt).toLocaleTimeString('tr-TR')}`
    : 'Henüz kontrol yapılmadı';
  const nextPart =
    state.isMonitoring && nextAlarmAt
      ? ` • Sonraki: ${new Date(nextAlarmAt).toLocaleTimeString('tr-TR')}`
      : '';
  el.lastCheckText.textContent = `${lastPart}${nextPart}`;

  el.statusBadge.className = 'badge';
  if (state.statusKind === 'captcha') {
    el.statusBadge.classList.add('badge-captcha');
    el.statusBadge.textContent = 'Doğrulama Gerekli';
  } else if (state.statusKind === 'error') {
    el.statusBadge.classList.add('badge-error');
    el.statusBadge.textContent = 'Uyarı';
  } else if (state.isMonitoring) {
    el.statusBadge.classList.add('badge-running');
    el.statusBadge.textContent = 'Aktif';
  } else {
    el.statusBadge.classList.add('badge-idle');
    el.statusBadge.textContent = 'Durduruldu';
  }

  if (state.isMonitoring) {
    el.btnToggleMonitor.textContent = 'Takibi Durdur';
    el.btnToggleMonitor.className = 'btn btn-danger btn-full';
  } else {
    el.btnToggleMonitor.textContent = 'Takibi Başlat';
    el.btnToggleMonitor.className = 'btn btn-success btn-full';
  }

  renderSummaries();
}

function renderSummaries() {
  const summaries = Array.isArray(state.lastSummaries) ? state.lastSummaries : [];
  el.summaryBox.innerHTML = '';

  if (summaries.length === 0) {
    el.summaryBox.classList.add('hidden');
    return;
  }

  el.summaryBox.classList.remove('hidden');

  for (const routeSum of summaries) {
    const block = document.createElement('div');
    block.className = 'summary-route';

    const title = document.createElement('div');
    title.className = 'summary-route-title';
    title.textContent = `${routeSum.fromStation} → ${routeSum.toStation}`;
    block.appendChild(title);

    for (const day of routeSum.dates || []) {
      const row = document.createElement('div');
      const dateStr = formatDateTr(day.date);

      if (day.status === 'captcha') {
        row.className = 'summary-line summary-line-warn';
        row.textContent = `${dateStr} : doğrulama gerekli`;
      } else if (day.status === 'mismatch' || day.status === 'error') {
        row.className = 'summary-line summary-line-warn';
        row.textContent = `${dateStr} : kontrol edilemedi`;
      } else if (day.availableSeats > 0) {
        row.className = 'summary-line summary-line-avail';
        row.textContent = `${dateStr} : ${day.availableSeats} koltuk var`;
      } else {
        row.className = 'summary-line summary-line-empty';
        row.textContent = `${dateStr} : koltuk yok`;
      }

      block.appendChild(row);
    }

    el.summaryBox.appendChild(block);
  }
}

function renderDraftDates() {
  el.draftDates.innerHTML = '';
  for (const date of draftDates) {
    const chip = document.createElement('span');
    chip.className = 'chip';
    chip.textContent = formatDateTr(date);

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.textContent = '×';
    removeBtn.addEventListener('click', () => {
      draftDates = draftDates.filter((d) => d !== date);
      renderDraftDates();
    });

    chip.appendChild(removeBtn);
    el.draftDates.appendChild(chip);
  }
}

function renderRoutes() {
  el.routesList.innerHTML = '';
  if (!config.routes || config.routes.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'hint';
    empty.textContent = 'Henüz takip listesinde güzergâh yok.';
    el.routesList.appendChild(empty);
    return;
  }

  for (const route of config.routes) {
    const item = document.createElement('div');
    item.className = 'route-item';

    const info = document.createElement('div');
    const title = document.createElement('div');
    title.className = 'route-title';
    title.textContent = `${route.fromStation} → ${route.toStation}`;

    const meta = document.createElement('div');
    meta.className = 'route-meta';
    const datesStr = (route.travelDates || []).map(formatDateTr).join(', ') || 'Tarih seçilmedi';
    const seatTypesLabel = Array.isArray(route.seatTypes) && route.seatTypes.length > 0
      ? route.seatTypes.join(', ')
      : (route.seatType || 'Ekonomi');
    meta.textContent = `${seatTypesLabel} • ${route.passengerCount} yolcu • ${datesStr}`;

    info.appendChild(title);
    info.appendChild(meta);

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn btn-secondary btn-sm';
    delBtn.textContent = 'Sil';
    delBtn.addEventListener('click', async () => {
      config.routes = config.routes.filter((r) => r.id !== route.id);
      await persistConfig();
      renderRoutes();
    });

    item.appendChild(info);
    item.appendChild(delBtn);
    el.routesList.appendChild(item);
  }
}

async function persistConfig() {
  config.intervalMinutes = Number(el.intervalMinutes.value) || 5;
  config.telegramBotToken = el.telegramBotToken.value.trim();
  config.telegramChatId = el.telegramChatId.value.trim();
  config.notifyWhenEmpty = false;
  await sendMessage({ type: 'SAVE_CONFIG', config });
}

async function refreshAll() {
  const res = await sendMessage({ type: 'GET_STATUS' });
  if (!res.ok) return;

  config = res.config;
  state = res.state;
  nextAlarmAt = res.nextAlarmAt || null;

  el.intervalMinutes.value = String(config.intervalMinutes || 5);
  el.telegramBotToken.value = config.telegramBotToken || '';
  el.telegramChatId.value = config.telegramChatId || '';

  renderStatus();
  renderRoutes();
}

function expandDateRange(startIso, endIso) {
  if (!startIso) return { ok: false, error: 'Başlangıç tarihini seçin.' };
  const effectiveEnd = endIso || startIso;

  const start = new Date(`${startIso}T00:00:00Z`);
  const end = new Date(`${effectiveEnd}T00:00:00Z`);

  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return { ok: false, error: 'Geçersiz tarih seçimi.' };
  }

  if (end < start) {
    return { ok: false, error: 'Bitiş tarihi başlangıç tarihinden önce olamaz.' };
  }

  const diffDays = Math.round((end - start) / 86400000) + 1;
  if (diffDays > 31) {
    return { ok: false, error: 'Tek seferde en fazla 31 günlük tarih aralığı eklenebilir.' };
  }

  const dates = [];
  const cursor = new Date(start);
  while (cursor <= end) {
    dates.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return { ok: true, dates };
}

el.btnAddDateRange.addEventListener('click', () => {
  const res = expandDateRange(el.startDateInput.value, el.endDateInput.value);
  if (!res.ok) {
    state.statusMessage = res.error;
    renderStatus();
    return;
  }

  for (const d of res.dates) {
    if (!draftDates.includes(d)) {
      draftDates.push(d);
    }
  }
  draftDates.sort();
  renderDraftDates();
  state.statusMessage = `${res.dates.length} gün aralığa eklendi.`;
  renderStatus();
});

el.btnAddRoute.addEventListener('click', async () => {
  const fromStation = el.fromStation.value.trim();
  const toStation = el.toStation.value.trim();
  const passengerCount = Math.max(1, Number(el.passengerCount.value) || 1);
  const seatTypes = Array.from(
    el.seatTypesGroup.querySelectorAll('input[type="checkbox"]:checked')
  ).map((cb) => cb.value);

  if (!fromStation || !toStation) {
    state.statusMessage = 'Kalkış ve varış istasyonunu girin.';
    renderStatus();
    return;
  }

  if (seatTypes.length === 0) {
    state.statusMessage = 'En az bir vagon / koltuk tipi seçin.';
    renderStatus();
    return;
  }

  // Eğer kullanıcı "+ Tarih Aralığını Ekle" demeden doğrudan "Güzergâhı Listeye Ekle" dediyse aralığı otomatik çöz
  if (draftDates.length === 0 && el.startDateInput.value) {
    const res = expandDateRange(el.startDateInput.value, el.endDateInput.value);
    if (!res.ok) {
      state.statusMessage = res.error;
      renderStatus();
      return;
    }
    draftDates = res.dates;
  }

  if (draftDates.length === 0) {
    state.statusMessage = 'En az bir tarih veya tarih aralığı seçin.';
    renderStatus();
    return;
  }

  config.routes = config.routes || [];
  config.routes.push({
    id: `route-${Date.now()}`,
    fromStation,
    toStation,
    travelDates: [...draftDates],
    passengerCount,
    seatTypes
  });

  draftDates = [];
  renderDraftDates();
  await persistConfig();
  renderRoutes();
  state.statusMessage = 'Güzergâh ve tarih aralığı listeye eklendi.';
  renderStatus();
});

el.btnSaveSettings.addEventListener('click', async () => {
  await persistConfig();
  state.statusMessage = 'Ayarlar chrome.storage.local içine kaydedildi.';
  renderStatus();
});

el.btnTestTelegram.addEventListener('click', async () => {
  await persistConfig();
  const res = await sendMessage({
    type: 'SEND_TEST_TELEGRAM',
    botToken: config.telegramBotToken,
    chatId: config.telegramChatId
  });

  state.statusMessage = res.ok
    ? 'Telegram test mesajı başarıyla gönderildi.'
    : `Telegram hatası: ${res.error}`;
  renderStatus();
});

el.btnReadTab.addEventListener('click', async () => {
  el.readPreview.classList.remove('hidden');
  el.readPreview.textContent = 'Açık TCDD sekmesi okunuyor...';

  const res = await sendMessage({ type: 'TEST_READ_CURRENT_TAB' });
  if (!res.ok) {
    el.readPreview.textContent = `Hata: ${res.error}`;
    return;
  }

  const r = res.result;
  if (r.status === 'CAPTCHA_REQUIRED') {
    el.readPreview.textContent = `⚠️ ${r.message}`;
    return;
  }

  if (!r.trains || r.trains.length === 0) {
    const sample = r.debugSample ? `\n\nSayfa metni örneği:\n${r.debugSample}` : '';
    el.readPreview.textContent = `${r.message}\nURL: ${r.url}${sample}`;
    return;
  }

  const lines = r.trains.map((t, idx) => {
    const cabins = (t.cabins || [])
      .map((c) => `${c.cabinName}: ${c.availableSeats}${c.isAccessible ? ' (Engelli)' : ''}`)
      .join(', ');
    const base = `• ${t.departureTime} → ${t.arrivalTime} | ${t.trainName} | ${cabins || 'Kabin okunamadı'}`;
    return idx < 2 && t.rawSnippet ? `${base}\n  [Ham]: ${t.rawSnippet}` : base;
  });

  el.readPreview.textContent = `${r.message}\n\n${lines.join('\n')}`;
});

el.btnToggleMonitor.addEventListener('click', async () => {
  await persistConfig();

  if (state.isMonitoring) {
    await sendMessage({ type: 'STOP_MONITORING' });
  } else {
    const res = await sendMessage({ type: 'START_MONITORING' });
    if (!res.ok) {
      state.statusMessage = res.error || 'Takip başlatılamadı.';
      renderStatus();
      return;
    }
  }

  await refreshAll();
});

// Varsayılan tarih aralığı: +2 gün ile +4 gün arası
const defaultStart = new Date();
defaultStart.setDate(defaultStart.getDate() + 2);
const defaultEnd = new Date();
defaultEnd.setDate(defaultEnd.getDate() + 4);
el.startDateInput.value = defaultStart.toISOString().slice(0, 10);
el.endDateInput.value = defaultEnd.toISOString().slice(0, 10);

refreshAll();
