/**
 * TCDD Bilet Takip - Content Script
 *
 * Sadece https://ebilet.tcddtasimacilik.gov.tr/* üzerinde çalışır.
 * - Doğrudan DOM üzerinden sefer ve boş koltuk bilgisini okur.
 * - Cloudflare Turnstile / CAPTCHA ekranı algılandığında hiçbir müdahale yapmaz,
 *   işlemi anında durdurup Service Worker'a CAPTCHA_REQUIRED bildirir.
 */

(() => {
  const CAPTCHA_SELECTORS = [
    '[data-captcha-overlay]',
    'iframe[src*="challenges.cloudflare.com"]',
    'iframe[src*="turnstile"]',
    '#cf-turnstile',
    '.cf-turnstile'
  ];

  const CAPTCHA_TEXT_PATTERNS = [
    'güvenlik doğrulaması',
    'insan olduğunuzu doğrulayın',
    'verify you are human',
    'just a moment'
  ];

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  function isElementVisible(el) {
    if (!el) return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function isCaptchaVisible() {
    for (const selector of CAPTCHA_SELECTORS) {
      const nodes = document.querySelectorAll(selector);
      for (const node of nodes) {
        if (isElementVisible(node)) {
          return true;
        }
      }
    }

    const bodyText = (document.body?.innerText || '').slice(0, 2000).toLowerCase();
    return CAPTCHA_TEXT_PATTERNS.some((pattern) => bodyText.includes(pattern));
  }

  /**
   * "Ekonomi (12)", "Business (4)", "Ekonomi (Dolu)", "2+1 Pulman (5)" vb. metinlerden
   * kabin sınıfı ve müsait koltuk bilgisini çıkarır.
   * Engelli / Tekerlekli Sandalye kontenjanlarını normal koltuk olarak saymaz.
   */
  function collectCardTextWithOptions(el) {
    const parts = [el.innerText || ''];
    el.querySelectorAll('option').forEach((opt) => {
      const t = (opt.textContent || '').trim();
      if (t) parts.push(t);
    });
    return parts.join('\n').trim();
  }

  function parseCabinsFromText(text) {
    const cabins = [];
    const lines = text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);

    const seen = new Set();
    const addCabin = (rawName, availableSeats, isAccessible) => {
      const cleanName = rawName.replace(/\s+/g, ' ').trim();
      if (!cleanName) return;
      const key = `${cleanName.toLocaleLowerCase('tr-TR')}|${availableSeats}`;
      if (!seen.has(key)) {
        seen.add(key);
        cabins.push({ cabinName: cleanName, availableSeats, isAccessible });
      }
    };

    // Türkçe İ/I sorununu önlemek için tüm eşleştirmeler tr-TR küçük harf üzerinde yapılır
    const cabinKeywords = [
      { key: 'tekerlekli sandalye', label: 'Tekerlekli Sandalye', accessible: true },
      { key: 'engelli', label: 'Engelli', accessible: true },
      { key: 'örtülü kuşetli', label: 'Örtülü Kuşetli', accessible: false },
      { key: 'ortulu kusetli', label: 'Örtülü Kuşetli', accessible: false },
      { key: 'kuşetli', label: 'Örtülü Kuşetli', accessible: false },
      { key: 'yataklı', label: 'Yataklı', accessible: false },
      { key: 'yatakli', label: 'Yataklı', accessible: false },
      { key: '2+1 pulman', label: '2+1 Pulman', accessible: false },
      { key: 'pulman', label: 'Pulman', accessible: false },
      { key: 'business', label: 'Business', accessible: false },
      { key: 'ekonomi', label: 'Ekonomi', accessible: false },
      { key: 'loca', label: 'Loca', accessible: false }
    ];

    const detectCabinKeyword = (lowerText) => {
      for (const item of cabinKeywords) {
        if (lowerText.includes(item.key)) {
          return item;
        }
      }
      return null;
    };

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const lineLower = line.toLocaleLowerCase('tr-TR');

      // Bilgilendirme dipnotlarını atla ("YHT trenlerinin business vagonlarında..." vb.)
      if (line.length > 55 && !/\(\d+\)|\d+\s*boş/i.test(lineLower)) {
        continue;
      }

      // "TEKERLEKLİ" ve "SANDALYE" iki satıra bölünmüş olabilir
      const nextLine = lines[i + 1] || '';
      const nextLower = nextLine.toLocaleLowerCase('tr-TR');
      let matched = detectCabinKeyword(lineLower);
      let consumedLines = 0;

      if (!matched && lineLower === 'tekerlekli' && nextLower.includes('sandalye')) {
        matched = { key: 'tekerlekli sandalye', label: 'Tekerlekli Sandalye', accessible: true };
        consumedLines = 1;
      }

      if (!matched) continue;

      // Bu kabin kutusunun takip eden en fazla 3 satırına bak (ör: EKONOMİ / ₺990,00 / (7) veya BUSİNESS / DOLU)
      const lookahead = [lineLower];
      for (let step = 1 + consumedLines; step <= 3 + consumedLines && i + step < lines.length; step += 1) {
        const cand = lines[i + step].toLocaleLowerCase('tr-TR');
        // Başka bir kabin başlığına denk geldiysek dur
        if (detectCabinKeyword(cand) || (cand === 'tekerlekli' && (lines[i + step + 1] || '').toLocaleLowerCase('tr-TR').includes('sandalye'))) {
          break;
        }
        lookahead.push(cand);
      }

      const block = lookahead.join(' ');

      // 1) "DOLU" / "TÜKENDİ" / "YER YOK"
      if (/\b(dolu|tükendi|yer yok)\b/.test(block)) {
        addCabin(matched.label, 0, matched.accessible);
        i += consumedLines;
        continue;
      }

      // 2) "(7)" şeklinde parantez içi koltuk sayısı
      const parenCount = block.match(/\((\d+)\)/);
      if (parenCount) {
        addCabin(matched.label, parseInt(parenCount[1], 10), matched.accessible);
        i += consumedLines;
        continue;
      }

      // 3) "13 boş koltuk" / "13 boş"
      const wordCount = block.match(/(\d+)\s*(boş\s*koltuk|boş|koltuk|yer)/);
      if (wordCount) {
        addCabin(matched.label, parseInt(wordCount[1], 10), matched.accessible);
        i += consumedLines;
        continue;
      }

      // 4) Sadece fiyat varsa (₺ / TL) ve dolu değilse en az 1 koltuk var kabul et
      if (/(₺|\btl\b)/.test(block)) {
        addCabin(matched.label, 1, matched.accessible);
        i += consumedLines;
      }
    }

    return cabins;
  }

  function extractTrainName(text) {
    const lines = text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    for (const line of lines) {
      if (
        /\b(YHT|YÜKSEK HIZLI TREN|EKSPRES|ANAHAT|BÖLGESEL|TREN)\b/i.test(line) &&
        line.length <= 70
      ) {
        return line;
      }
    }

    return 'TCDD Treni';
  }

  /**
   * Açık /sefer-listesi sayfasındaki görünür sefer kartlarını sınıf adına bağlı kalmadan DOM'dan okur.
   */
  function readTripsFromDom(context = {}) {
    if (isCaptchaVisible()) {
      return {
        status: 'CAPTCHA_REQUIRED',
        url: window.location.href,
        trains: [],
        message: 'Cloudflare / güvenlik doğrulaması algılandı. Otomatik işlem durduruldu.'
      };
    }

    // Sınıf adına bağlı kalmadan sefer kartı olabilecek blokları bul
    const allBlocks = Array.from(document.querySelectorAll('div, li, tr, section, article'));
    const matchingBlocks = [];

    for (const el of allBlocks) {
      if (!isElementVisible(el)) continue;

      const text = collectCardTextWithOptions(el);
      if (!text || text.length < 30 || text.length > 2200) continue;

      const times = text.match(/\b([01]?\d|2[0-3]):[0-5]\d\b/g);
      if (!times || times.length < 2) continue;

      const cabins = parseCabinsFromText(text);
      const hasSeatOrPriceSignal =
        cabins.length > 0 ||
        /(₺|\bTL\b|boş koltuk|\bdolu\b|\byer yok\b|\btükendi\b|\bekonomi\b|\bbusiness\b|\bpulman\b|\bkuşetli\b|\byataklı\b)/i.test(
          text
        );

      if (!hasSeatOrPriceSignal) continue;

      matchingBlocks.push({ el, text, times, cabins });
    }

    // Kapsayıcı üst listeyi ele, AMA kabini olmayan küçük bir başlık div'inin
    // kabin bilgisini içeren gerçek sefer kartını elemesine izin verme!
    const leafCards = matchingBlocks.filter((item) => {
      const hasBetterChild = matchingBlocks.some((other) => {
        if (other.el === item.el || !item.el.contains(other.el)) return false;
        // Eğer üst eleman kabin içeriyorsa ve alt eleman kabin içermiyorsa üst elemanı koru
        if (item.cabins.length > 0 && other.cabins.length === 0) return false;
        return true;
      });
      return !hasBetterChild;
    });

    // Kabin bilgisi içeren kartları önce işle
    leafCards.sort((a, b) => b.cabins.length - a.cabins.length);

    const trainsByKey = new Map();

    for (const card of leafCards) {
      // Eğer kartta kabin okunamadıysa en fazla 4 üst ebeveyne kadar çıkıp (tek sefer sınırı içinde) kabin ara
      let effectiveText = card.text;
      let effectiveCabins = card.cabins;
      if (effectiveCabins.length === 0) {
        let parent = card.el.parentElement;
        for (let depth = 0; depth < 4 && parent; depth += 1) {
          const pText = collectCardTextWithOptions(parent);
          if (pText.length > 2600) break;
          const pCabins = parseCabinsFromText(pText);
          if (pCabins.length > 0) {
            effectiveText = pText;
            effectiveCabins = pCabins;
            break;
          }
          parent = parent.parentElement;
        }
      }

      const departureTime = card.times[0];
      const arrivalTime = card.times[1];
      const trainName = extractTrainName(effectiveText);
      const dedupeKey = `${departureTime}|${arrivalTime}`;

      const candidateTrain = {
        trainName,
        fromStation: context.fromStation || '',
        toStation: context.toStation || '',
        travelDate: context.travelDate || '',
        departureTime,
        arrivalTime,
        cabins: effectiveCabins,
        isSoldOut: effectiveCabins.length === 0 || effectiveCabins.every((c) => c.availableSeats <= 0),
        rawSnippet: effectiveText.replace(/\s+/g, ' ').trim().slice(0, 260)
      };

      const existing = trainsByKey.get(dedupeKey);
      if (!existing || candidateTrain.cabins.length > existing.cabins.length) {
        trainsByKey.set(dedupeKey, candidateTrain);
      }
    }

    const trains = Array.from(trainsByKey.values());

    return {
      status: 'OK',
      url: window.location.href,
      trains,
      debugSample:
        trains.length === 0
          ? (document.body?.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 500)
          : '',
      message:
        trains.length > 0
          ? `${trains.length} sefer DOM üzerinden okundu.`
          : 'Ekranda okunabilir sefer kartı bulunamadı (önce Sefer Ara ile sefer listesini açın).'
    };
  }

  async function selectStationInput(isDeparture, stationName) {
    const selector = isDeparture
      ? 'input#fromTrainInput, input[placeholder*="Nereden"], input[aria-label*="Nereden"]'
      : 'input#toTrainInput, input[placeholder*="Nereye"], input[aria-label*="Nereye"]';

    const input = document.querySelector(selector);
    if (!input || !isElementVisible(input)) {
      throw new Error(`${isDeparture ? 'Kalkış' : 'Varış'} istasyon alanı bulunamadı.`);
    }

    input.focus();
    input.click();
    input.value = '';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await sleep(250);

    input.value = stationName;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: 'a' }));
    await sleep(700);

    const dropdownItems = Array.from(
      document.querySelectorAll('.dropdown-item, li.dropdown-item, button.dropdown-item, [role="option"]')
    ).filter(isElementVisible);

    const normalized = stationName.toLocaleLowerCase('tr-TR');
    const matched =
      dropdownItems.find((item) =>
        (item.innerText || '').toLocaleLowerCase('tr-TR').includes(normalized)
      ) || dropdownItems[0];

    if (matched) {
      matched.click();
      await sleep(400);
    }
  }

  async function selectDate(travelDateIso) {
    const wrapper = document.querySelector('.datePickerInput.departureDate, .departureDate');
    if (wrapper && isElementVisible(wrapper)) {
      wrapper.click();
      await sleep(600);
    }

    if (isCaptchaVisible()) {
      return 'CAPTCHA_REQUIRED';
    }

    // Hedef tarih başka bir aydaysa (ör. Ocak) takvimde en fazla 6 ay ileri git
    for (let step = 0; step < 6; step += 1) {
      if (isCaptchaVisible()) {
        return 'CAPTCHA_REQUIRED';
      }

      const cell = document.querySelector(`td[data-date="${travelDateIso}"]`);
      if (cell && isElementVisible(cell)) {
        const disabled = cell.getAttribute('aria-disabled') === 'true';
        if (!disabled) {
          cell.click();
          await sleep(400);
          return 'OK';
        }
      }

      const nextMonthBtn = document.querySelector(
        'th.next, button.next, .next.available, [aria-label*="Sonraki"], [aria-label*="Next"], .calendar-next, .vc-arrow.is-right'
      );
      if (!nextMonthBtn || !isElementVisible(nextMonthBtn)) {
        break;
      }

      nextMonthBtn.click();
      await sleep(450);
    }

    return 'DATE_NOT_FOUND';
  }

  async function selectPassengerCount(passengerCount) {
    if (!passengerCount || passengerCount <= 1) return;

    const trigger = document.querySelector(
      'input[placeholder*="Yolcu"], .passengerInput, button[aria-label*="Yolcu"]'
    );
    if (!trigger || !isElementVisible(trigger)) return;

    trigger.click();
    await sleep(350);

    const plusBtn = document.querySelector(
      'button[aria-label*="Artır"], .passenger-plus'
    );
    if (plusBtn && isElementVisible(plusBtn)) {
      for (let i = 1; i < passengerCount; i += 1) {
        plusBtn.click();
        await sleep(150);
      }
    }

    const okBtn = Array.from(document.querySelectorAll('button')).find((b) =>
      /^(uygula|tamam)$/i.test((b.innerText || '').trim())
    );
    if (okBtn && isElementVisible(okBtn)) {
      okBtn.click();
      await sleep(250);
    }
  }

  function mergeTrainResults(targetMap, trains) {
    for (const t of trains || []) {
      const key = `${t.departureTime}|${t.arrivalTime}`;
      const existing = targetMap.get(key);
      if (!existing || (t.cabins?.length || 0) > (existing.cabins?.length || 0)) {
        targetMap.set(key, t);
      }
    }
  }

  /**
   * TCDD akordeon yapısında bir seferi açmak diğerini kapatabildiği için,
   * boş koltuk gösteren her satırı tek tek açıp o an açıkken kabinlerini okur ve birleştirir.
   */
  async function expandAndReadTrains(context = {}) {
    if (isCaptchaVisible()) {
      return {
        status: 'CAPTCHA_REQUIRED',
        url: window.location.href,
        trains: [],
        message: 'Cloudflare / güvenlik doğrulaması algılandı. Takip durduruldu.'
      };
    }

    const merged = new Map();
    const initial = readTripsFromDom(context);
    if (initial.status !== 'OK') return initial;
    mergeTrainResults(merged, initial.trains);

    const headers = Array.from(document.querySelectorAll('button, [role="button"], .card-header, div')).filter(
      (el) => {
        if (!isElementVisible(el)) return false;
        const t = (el.innerText || '').trim();
        if (t.length < 30 || t.length > 350) return false;
        const hasTimes = (t.match(/\b([01]?\d|2[0-3]):[0-5]\d\b/g) || []).length >= 2;
        if (!hasTimes) return false;
        const lower = t.toLocaleLowerCase('tr-TR');
        if (lower.includes('vagon tipini seçin')) return false;
        const seatMatch = lower.match(/\((\d+)\)/);
        return Boolean(seatMatch && parseInt(seatMatch[1], 10) > 0 && lower.includes('bilet ücreti'));
      }
    );

    const leafHeaders = headers.filter(
      (el) => !headers.some((other) => other !== el && el.contains(other))
    );

    for (const header of leafHeaders.slice(0, 12)) {
      if (isCaptchaVisible()) {
        return {
          status: 'CAPTCHA_REQUIRED',
          url: window.location.href,
          trains: [],
          message: 'Cloudflare / güvenlik doğrulaması algılandı. Takip durduruldu.'
        };
      }

      const times = (header.innerText || '').match(/\b([01]?\d|2[0-3]):[0-5]\d\b/g);
      const key = times && times.length >= 2 ? `${times[0]}|${times[1]}` : null;
      const alreadyRead = key && merged.get(key) && merged.get(key).cabins.length > 0;
      if (alreadyRead) continue;

      header.click();
      await sleep(350);

      if (isCaptchaVisible()) {
        return {
          status: 'CAPTCHA_REQUIRED',
          url: window.location.href,
          trains: [],
          message: 'Cloudflare / güvenlik doğrulaması algılandı. Takip durduruldu.'
        };
      }

      const snapshot = readTripsFromDom(context);
      mergeTrainResults(merged, snapshot.trains);
    }

    const finalTrains = Array.from(merged.values());
    return {
      status: 'OK',
      url: window.location.href,
      trains: finalTrains,
      debugSample: finalTrains.length === 0 ? initial.debugSample : '',
      message:
        finalTrains.length > 0
          ? `${finalTrains.length} sefer DOM üzerinden okundu.`
          : initial.message
    };
  }

  async function runUiSearch(route, travelDateIso) {
    if (isCaptchaVisible()) {
      return {
        status: 'CAPTCHA_REQUIRED',
        url: window.location.href,
        trains: [],
        message: 'Cloudflare / güvenlik doğrulaması algılandı. Takip durduruldu.'
      };
    }

    const fromInput = document.querySelector(
      'input#fromTrainInput, input[placeholder*="Nereden"], input[aria-label*="Nereden"]'
    );

    if (!fromInput || !isElementVisible(fromInput)) {
      return expandAndReadTrains({
        fromStation: route.fromStation,
        toStation: route.toStation,
        travelDate: travelDateIso
      });
    }

    await selectStationInput(true, route.fromStation);
    if (isCaptchaVisible()) {
      return { status: 'CAPTCHA_REQUIRED', url: window.location.href, trains: [], message: 'Doğrulama gerekli.' };
    }

    await selectStationInput(false, route.toStation);
    if (isCaptchaVisible()) {
      return { status: 'CAPTCHA_REQUIRED', url: window.location.href, trains: [], message: 'Doğrulama gerekli.' };
    }

    const dateStatus = await selectDate(travelDateIso);
    if (dateStatus === 'CAPTCHA_REQUIRED' || isCaptchaVisible()) {
      return { status: 'CAPTCHA_REQUIRED', url: window.location.href, trains: [], message: 'Doğrulama gerekli.' };
    }

    await selectPassengerCount(route.passengerCount);

    const searchBtn =
      document.querySelector('button#searchSeferButton') ||
      Array.from(document.querySelectorAll('button')).find((b) =>
        /sefer ara/i.test((b.innerText || '').trim())
      );

    if (!searchBtn || !isElementVisible(searchBtn)) {
      return {
        status: 'ERROR',
        url: window.location.href,
        trains: [],
        message: '"Sefer Ara" butonu bulunamadı.'
      };
    }

    searchBtn.click();

    // Sonuçların DOM'a düşmesini bekle; bu sırada CAPTCHA çıkarsa anında dur
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      await sleep(700);
      if (isCaptchaVisible()) {
        return {
          status: 'CAPTCHA_REQUIRED',
          url: window.location.href,
          trains: [],
          message: 'Sefer aramasında Cloudflare / güvenlik doğrulaması istendi. Takip durduruldu.'
        };
      }

      const readResult = readTripsFromDom({
        fromStation: route.fromStation,
        toStation: route.toStation,
        travelDate: travelDateIso
      });

      if (readResult.trains.length > 0) {
        return expandAndReadTrains({
          fromStation: route.fromStation,
          toStation: route.toStation,
          travelDate: travelDateIso
        });
      }
    }

    return expandAndReadTrains({
      fromStation: route.fromStation,
      toStation: route.toStation,
      travelDate: travelDateIso
    });
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || !message.type) return;

    if (message.type === 'READ_CURRENT_PAGE') {
      expandAndReadTrains(message.context || {})
        .then((result) => {
          console.log('[TCDD Bilet Takip] Sayfa okuma sonucu:', result);
          sendResponse(result);
        })
        .catch((err) => {
          sendResponse({
            status: 'ERROR',
            url: window.location.href,
            trains: [],
            message: err?.message || 'Sayfa okunurken hata oluştu.'
          });
        });
      return true;
    }

    if (message.type === 'RUN_SEARCH') {
      runUiSearch(message.route, message.travelDate)
        .then((result) => {
          console.log('[TCDD Bilet Takip] Arama sonucu:', result);
          sendResponse(result);
        })
        .catch((err) => {
          sendResponse({
            status: 'ERROR',
            url: window.location.href,
            trains: [],
            message: err?.message || 'Sayfa sorgulanırken hata oluştu.'
          });
        });
      return true; // async response
    }
  });
})();
