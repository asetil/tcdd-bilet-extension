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

    const cabinRegex =
      /(ekonomi|business|pulman|yataklı|yatakli|örtülü\s*kuşetli|ortulu\s*kusetli|kuşetli|kusetli|loca|2\+1|2\+2)/i;

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const nextLine = lines[i + 1] || '';
      const next2Line = lines[i + 2] || '';
      const combined = `${line} ${nextLine}`.trim();
      const lower = combined.toLocaleLowerCase('tr-TR');
      const isAccessible =
        lower.includes('engelli') ||
        lower.includes('tekerlekli') ||
        lower.includes('sandalye');

      // 1) Aynı satırda: "Ekonomi (12)", "2+1 Pulman (Dolu)", "Örtülü Kuşetli (4)"
      const sameLineParen = line.match(
        /(ekonomi|business|pulman|yataklı|yatakli|örtülü\s*kuşetli|kuşetli|loca|2\+1|2\+2)[^(\n]{0,40}?\((\d+|dolu|tükendi)\)/i
      );
      if (sameLineParen) {
        const rawName = sameLineParen[0].replace(/\([^)]*\)/, '').trim();
        const rawCount = sameLineParen[2].toLocaleLowerCase('tr-TR');
        const availableSeats = /^\d+$/.test(rawCount) ? parseInt(rawCount, 10) : 0;
        addCabin(rawName, availableSeats, isAccessible);
        continue;
      }

      // 2) Aynı satırda: "Ekonomi 12 boş" / "Ekonomi 12 koltuk"
      const sameLineWord = line.match(
        /(ekonomi|business|pulman|yataklı|yatakli|örtülü\s*kuşetli|kuşetli|loca|2\+1|2\+2)[^\d\n]{0,25}?(\d+)\s*(boş|koltuk|yer)/i
      );
      if (sameLineWord) {
        addCabin(sameLineWord[1], parseInt(sameLineWord[2], 10), isAccessible);
        continue;
      }

      // 3) İki satıra bölünmüşse: Satır 1 "Ekonomi", Satır 2 "(12)" veya "12 Boş" veya "Dolu"
      if (cabinRegex.test(line) && nextLine) {
        const nextParen = nextLine.match(/^\(?(\d+|dolu|tükendi)\)?(?:\s*(boş|koltuk|yer))?$/i);
        if (nextParen) {
          const rawCount = nextParen[1].toLocaleLowerCase('tr-TR');
          const availableSeats = /^\d+$/.test(rawCount) ? parseInt(rawCount, 10) : 0;
          addCabin(line, availableSeats, isAccessible);
          i += 1;
          continue;
        }

        // 4) Fiyat gösteriyorsa (ör. "Ekonomi" ardından "₺540,00" veya "540 TL") ve Dolu demiyorsa en az 1 koltuk var
        const nearText = `${line} ${nextLine} ${next2Line}`;
        const hasPrice = /(₺|\bTL\b)/i.test(nearText);
        const saysFull = /\b(dolu|tükendi|yer yok)\b/i.test(nearText);
        if (hasPrice && !saysFull) {
          const explicitCount = nearText.match(/\((\d+)\)|(\d+)\s*(boş|koltuk|yer)/i);
          const count = explicitCount ? parseInt(explicitCount[1] || explicitCount[2], 10) : 1;
          addCabin(line, count, isAccessible);
          continue;
        }
      }
    }

    // 5) Fallback: tek satıra indirgenmiş metinde tüm "Kabin (N)" eşleşmelerini tara
    if (cabins.length === 0) {
      const flat = text.replace(/\s+/g, ' ');
      const globalRegex =
        /(ekonomi|business|pulman|yataklı|yatakli|örtülü\s*kuşetli|kuşetli|loca|2\+1|2\+2)[^(]{0,35}?\((\d+|dolu|tükendi)\)/gi;
      let m;
      while ((m = globalRegex.exec(flat)) !== null) {
        const rawName = m[0].replace(/\([^)]*\)/, '').trim();
        const lower = rawName.toLocaleLowerCase('tr-TR');
        const isAccessible = lower.includes('engelli') || lower.includes('tekerlekli');
        const rawCount = m[2].toLocaleLowerCase('tr-TR');
        const availableSeats = /^\d+$/.test(rawCount) ? parseInt(rawCount, 10) : 0;
        addCabin(rawName, availableSeats, isAccessible);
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

    // Sınıf adına bağlı kalmadan sefer kartı olabilecek en küçük (en iç) blokları bul
    const allBlocks = Array.from(document.querySelectorAll('div, li, tr, section, article'));
    const matchingBlocks = [];

    for (const el of allBlocks) {
      if (!isElementVisible(el)) continue;

      const text = collectCardTextWithOptions(el);
      if (!text || text.length < 25 || text.length > 1800) continue;

      const times = text.match(/\b([01]?\d|2[0-3]):[0-5]\d\b/g);
      if (!times || times.length < 2) continue;

      const cabins = parseCabinsFromText(text);
      const hasTripSignals =
        cabins.length > 0 ||
        /(₺|\bTL\b|\bdolu\b|\byer yok\b|\btükendi\b|\bekonomi\b|\bbusiness\b|\bpulman\b|\bkuşetli\b|\byataklı\b)/i.test(
          text
        );

      if (!hasTripSignals) continue;

      matchingBlocks.push({ el, text, times, cabins });
    }

    // Kapsayıcı üst div'leri ele; sadece başka bir eşleşen kartı içermeyen en iç kartları al
    const leafCards = matchingBlocks.filter(
      (item) => !matchingBlocks.some((other) => other.el !== item.el && item.el.contains(other.el))
    );

    const trains = [];
    const seenKeys = new Set();

    for (const card of leafCards) {
      const departureTime = card.times[0];
      const arrivalTime = card.times[1];
      const trainName = extractTrainName(card.text);

      const dedupeKey = `${departureTime}|${arrivalTime}|${trainName}`;
      if (seenKeys.has(dedupeKey)) {
        continue;
      }
      seenKeys.add(dedupeKey);

      trains.push({
        trainName,
        fromStation: context.fromStation || '',
        toStation: context.toStation || '',
        travelDate: context.travelDate || '',
        departureTime,
        arrivalTime,
        cabins: card.cabins,
        isSoldOut: card.cabins.length === 0 || card.cabins.every((c) => c.availableSeats <= 0),
        rawSnippet: card.text.replace(/\s+/g, ' ').trim().slice(0, 220)
      });
    }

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

  async function runUiSearch(route, travelDateIso) {
    if (isCaptchaVisible()) {
      return {
        status: 'CAPTCHA_REQUIRED',
        url: window.location.href,
        trains: [],
        message: 'Cloudflare / güvenlik doğrulaması algılandı. Takip durduruldu.'
      };
    }

    // Eğer sefer-listesi sayfasındaysak arama formu görünmüyorsa mevcut sayfayı okumak yerine
    // formun görünür olup olmadığını kontrol et
    const fromInput = document.querySelector(
      'input#fromTrainInput, input[placeholder*="Nereden"], input[aria-label*="Nereden"]'
    );

    if (!fromInput || !isElementVisible(fromInput)) {
      return readTripsFromDom({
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
        return readResult;
      }
    }

    return readTripsFromDom({
      fromStation: route.fromStation,
      toStation: route.toStation,
      travelDate: travelDateIso
    });
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || !message.type) return;

    if (message.type === 'READ_CURRENT_PAGE') {
      const result = readTripsFromDom(message.context || {});
      console.log('[TCDD Bilet Takip] Sayfa okuma sonucu:', result);
      sendResponse(result);
      return;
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
