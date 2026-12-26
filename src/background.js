import { evaluateAvailability } from './availabilityTracker.js';
import { formatRouteSummaryAlert, sendTelegramMessage } from './telegramService.js';

const ALARM_NAME = 'tcdd-ticket-check';
const TCDD_HOME_URL = 'https://ebilet.tcddtasimacilik.gov.tr/';
const TCDD_URL_PATTERN = 'https://ebilet.tcddtasimacilik.gov.tr/*';

const DEFAULT_CONFIG = {
  intervalMinutes: 5,
  telegramBotToken: '',
  telegramChatId: '',
  notifyWhenEmpty: false,
  routes: [
    {
      id: 'default-route',
      fromStation: 'Ankara Gar',
      toStation: 'İstanbul(Söğütlüçeşme)',
      travelDates: [],
      passengerCount: 1,
      seatTypes: ['Ekonomi']
    }
  ]
};

const DEFAULT_STATE = {
  isMonitoring: false,
  statusKind: 'idle', // idle | running | captcha | error
  statusMessage: 'Takip durduruldu.',
  lastCheckAt: null,
  lastFoundCount: 0,
  lastSummaries: [],
  availabilityMap: {}
};

async function getConfig() {
  const data = await chrome.storage.local.get('config');
  return { ...DEFAULT_CONFIG, ...(data.config || {}) };
}

async function getState() {
  const data = await chrome.storage.local.get('state');
  return { ...DEFAULT_STATE, ...(data.state || {}) };
}

async function setState(patch) {
  const current = await getState();
  const updated = { ...current, ...patch };
  await chrome.storage.local.set({ state: updated });
  await updateBadge(updated);
  return updated;
}

async function updateBadge(state) {
  if (state.statusKind === 'captcha') {
    await chrome.action.setBadgeText({ text: '!' });
    await chrome.action.setBadgeBackgroundColor({ color: '#d97706' });
  } else if (state.isMonitoring) {
    await chrome.action.setBadgeText({ text: 'ON' });
    await chrome.action.setBadgeBackgroundColor({ color: '#16a34a' });
  } else {
    await chrome.action.setBadgeText({ text: '' });
  }
}

async function findTcddTab() {
  const tabs = await chrome.tabs.query({ url: TCDD_URL_PATTERN });
  if (!tabs.length) return null;
  return tabs.find((t) => t.active) || tabs[0];
}

function sendTabMessage(tabId, payload) {
  return new Promise((resolve, reject) => {
    chrome.tabs.sendMessage(tabId, payload, (response) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      resolve(response);
    });
  });
}

function navigateTabToHome(tabId) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timeout = setTimeout(() => {
      if (!settled) {
        settled = true;
        chrome.tabs.onUpdated.removeListener(onUpdated);
        resolve();
      }
    }, 12000);

    function onUpdated(updatedTabId, changeInfo) {
      if (updatedTabId === tabId && changeInfo.status === 'complete') {
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          chrome.tabs.onUpdated.removeListener(onUpdated);
          setTimeout(resolve, 1400);
        }
      }
    }

    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.update(tabId, { url: TCDD_HOME_URL }, () => {
      if (chrome.runtime.lastError && !settled) {
        settled = true;
        clearTimeout(timeout);
        chrome.tabs.onUpdated.removeListener(onUpdated);
        reject(new Error(chrome.runtime.lastError.message));
      }
    });
  });
}

async function stopForCaptcha(reason, config) {
  await chrome.alarms.clear(ALARM_NAME);
  await setState({
    isMonitoring: false,
    statusKind: 'captcha',
    statusMessage:
      reason ||
      'Cloudflare / güvenlik doğrulaması algılandı. Takip durduruldu — lütfen TCDD sekmesinde doğrulamayı manuel tamamlayıp tekrar başlatın.',
    lastCheckAt: new Date().toISOString()
  });

  if (config.telegramBotToken && config.telegramChatId) {
    await sendTelegramMessage(
      config.telegramBotToken,
      config.telegramChatId,
      '⚠️ TCDD Bilet Takip durduruldu: Güvenlik doğrulaması (Cloudflare) gerekiyor. Tarayıcıdaki TCDD sekmesinde doğrulamayı manuel tamamlayıp takibi yeniden başlatın.'
    );
  }
}

async function runScheduledCheck() {
  const state = await getState();
  if (!state.isMonitoring) return;

  const config = await getConfig();
  const tab = await findTcddTab();

  if (!tab || !tab.id) {
    await setState({
      statusKind: 'error',
      statusMessage: 'Açık bir TCDD e-Bilet sekmesi bulunamadı. Lütfen ebilet.tcddtasimacilik.gov.tr sekmesini açık tutun.',
      lastCheckAt: new Date().toISOString()
    });
    return;
  }

  let availabilityMap = { ...(state.availabilityMap || {}) };
  let totalTrainsRead = 0;
  let totalAlertsSent = 0;
  const routeSummaries = [];

  for (const route of config.routes || []) {
    const dates = (route.travelDates || []).filter(Boolean);
    if (!dates.length) continue;

    const seatTypes =
      Array.isArray(route.seatTypes) && route.seatTypes.length > 0
        ? route.seatTypes
        : [route.seatType || 'Ekonomi'];

    const routeSummary = {
      fromStation: route.fromStation,
      toStation: route.toStation,
      seatTypes,
      passengerCount: Math.max(1, Number(route.passengerCount) || 1),
      dates: []
    };

    let routeHasNewAvailability = false;

    for (const travelDate of dates) {
      const [y, m, d] = travelDate.split('-');
      const trDate = y && m && d ? `${d}.${m}.${y}` : travelDate;
      await setState({
        statusKind: 'running',
        statusMessage: `Kontrol ediliyor: ${route.fromStation} → ${route.toStation} (${trDate})...`
      });

      let response;
      try {
        response = await sendTabMessage(tab.id, {
          type: 'RUN_SEARCH',
          route,
          travelDate
        });

        // /sefer-listesi ekranından bu tarihe/güzergâha geçilemediyse ana sayfaya dönüp formu doldur
        if (response && response.status === 'NEEDS_HOME_NAVIGATION') {
          await navigateTabToHome(tab.id);
          response = await sendTabMessage(tab.id, {
            type: 'RUN_SEARCH',
            route,
            travelDate
          });
        }
      } catch (err) {
        await setState({
          statusKind: 'error',
          statusMessage: `TCDD sekmesiyle iletişim kurulamadı (sayfayı yenileyin): ${err.message}`,
          lastCheckAt: new Date().toISOString(),
          lastSummaries: routeSummaries
        });
        return;
      }

      if (!response) {
        routeSummary.dates.push({
          date: travelDate,
          status: 'error',
          availableSeats: 0,
          matches: [],
          note: 'Yanıt alınamadı'
        });
        continue;
      }

      if (response.status === 'CAPTCHA_REQUIRED') {
        routeSummary.dates.push({
          date: travelDate,
          status: 'captcha',
          availableSeats: 0,
          matches: [],
          note: 'Doğrulama gerekli'
        });
        routeSummaries.push(routeSummary);
        await setState({ lastSummaries: routeSummaries });
        await stopForCaptcha(response.message, config);
        return;
      }

      if (response.status === 'DATE_MISMATCH') {
        routeSummary.dates.push({
          date: travelDate,
          status: 'mismatch',
          availableSeats: 0,
          matches: [],
          note: response.message || 'Tarih açılamadı'
        });
        continue;
      }

      if (response.status === 'ERROR') {
        routeSummary.dates.push({
          date: travelDate,
          status: 'error',
          availableSeats: 0,
          matches: [],
          note: response.message || 'Sorgulama hatası'
        });
        continue;
      }

      const trains = response.trains || [];
      totalTrainsRead += trains.length;

      const { nextState, newlyAvailable, availableMatches, matchingTotalSeats } = evaluateAvailability(
        availabilityMap,
        route,
        travelDate,
        trains
      );
      availabilityMap = nextState;

      if (newlyAvailable.length > 0) {
        routeHasNewAvailability = true;
      }

      routeSummary.dates.push({
        date: travelDate,
        status: 'ok',
        availableSeats: matchingTotalSeats,
        matches: availableMatches
      });
    }

    routeSummaries.push(routeSummary);

    // Sadece yeni boş koltuk bulunduğunda Telegram bildirimi gönder (tarih bazlı özet formatıyla)
    if (routeHasNewAvailability && config.telegramBotToken && config.telegramChatId) {
      const message = formatRouteSummaryAlert(routeSummary);
      const sendRes = await sendTelegramMessage(
        config.telegramBotToken,
        config.telegramChatId,
        message
      );
      if (sendRes.ok) {
        totalAlertsSent += 1;
      }
    }
  }

  await setState({
    statusKind: 'running',
    statusMessage:
      totalAlertsSent > 0
        ? `Kontrol tamamlandı: ${totalTrainsRead} sefer okundu, Telegram bildirimi gönderildi.`
        : `Kontrol tamamlandı: ${totalTrainsRead} sefer okundu, yeni boş koltuk yok.`,
    lastCheckAt: new Date().toISOString(),
    lastFoundCount: totalTrainsRead,
    lastSummaries: routeSummaries,
    availabilityMap
  });
}

async function ensureAlarmSynced() {
  const state = await getState();
  await updateBadge(state);

  if (!state.isMonitoring) {
    return null;
  }

  let alarm = await chrome.alarms.get(ALARM_NAME);
  if (!alarm) {
    const config = await getConfig();
    const interval = Math.max(5, Number(config.intervalMinutes) || 5);
    await chrome.alarms.create(ALARM_NAME, { periodInMinutes: interval });
    alarm = await chrome.alarms.get(ALARM_NAME);
  }
  return alarm;
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_NAME) {
    runScheduledCheck();
  }
});

chrome.runtime.onInstalled.addListener(() => {
  ensureAlarmSynced();
});

chrome.runtime.onStartup.addListener(() => {
  ensureAlarmSynced();
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || !message.type) return;

  (async () => {
    if (message.type === 'GET_STATUS') {
      const alarm = await ensureAlarmSynced();
      const [config, state] = await Promise.all([getConfig(), getState()]);
      sendResponse({
        ok: true,
        config,
        state,
        nextAlarmAt: alarm?.scheduledTime ? new Date(alarm.scheduledTime).toISOString() : null
      });
      return;
    }

    if (message.type === 'SAVE_CONFIG') {
      const nextConfig = { ...DEFAULT_CONFIG, ...(message.config || {}) };
      await chrome.storage.local.set({ config: nextConfig });
      sendResponse({ ok: true, config: nextConfig });
      return;
    }

    if (message.type === 'START_MONITORING') {
      const config = await getConfig();
      const hasAnyDate = (config.routes || []).some((r) => (r.travelDates || []).length > 0);
      if (!hasAnyDate) {
        sendResponse({ ok: false, error: 'Takibi başlatmak için en az bir güzergâh ve tarih ekleyin.' });
        return;
      }

      const interval = Math.max(5, Number(config.intervalMinutes) || 5);
      await chrome.alarms.clear(ALARM_NAME);
      await chrome.alarms.create(ALARM_NAME, { periodInMinutes: interval });

      await setState({
        isMonitoring: true,
        statusKind: 'running',
        statusMessage: `Takip aktif (her ${interval} dakikada bir kontrol). İlk kontrol başlatılıyor...`,
        availabilityMap: {}
      });

      runScheduledCheck();
      sendResponse({ ok: true });
      return;
    }

    if (message.type === 'STOP_MONITORING') {
      await chrome.alarms.clear(ALARM_NAME);
      await setState({
        isMonitoring: false,
        statusKind: 'idle',
        statusMessage: 'Takip kullanıcı tarafından durduruldu.'
      });
      sendResponse({ ok: true });
      return;
    }

    if (message.type === 'TEST_READ_CURRENT_TAB') {
      const tab = await findTcddTab();
      if (!tab || !tab.id) {
        sendResponse({
          ok: false,
          error: 'Açık bir ebilet.tcddtasimacilik.gov.tr sekmesi bulunamadı.'
        });
        return;
      }

      try {
        const result = await sendTabMessage(tab.id, { type: 'READ_CURRENT_PAGE' });
        sendResponse({ ok: true, result });
      } catch (err) {
        sendResponse({
          ok: false,
          error: `Sekmeden veri okunamadı (TCDD sekmesini yenileyip tekrar deneyin): ${err.message}`
        });
      }
      return;
    }

    if (message.type === 'SEND_TEST_TELEGRAM') {
      const { botToken, chatId } = message;
      const res = await sendTelegramMessage(
        botToken,
        chatId,
        '✅ TCDD Bilet Takip Chrome eklentisi Telegram bağlantısı doğrulandı.'
      );
      sendResponse(res);
      return;
    }

    sendResponse({ ok: false, error: 'Bilinmeyen komut.' });
  })();

  return true;
});
