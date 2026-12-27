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

      // Bu kabin kutusunun takip eden en fazla 4 satırına bak (ör: EKONOMİ / ₺990,00 / (7) veya BUSİNESS / DOLU)
      const lookahead = [lineLower];
      for (let step = 1 + consumedLines; step <= 4 + consumedLines && i + step < lines.length; step += 1) {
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
      if (!text || text.length < 30 || text.length > 4500) continue;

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
          if (pText.length > 5000) break;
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

  function dispatchRealClick(el) {
    if (!el) return;
    const opts = { bubbles: true, cancelable: true, view: window };
    el.dispatchEvent(new MouseEvent('pointerdown', opts));
    el.dispatchEvent(new MouseEvent('mousedown', opts));
    el.dispatchEvent(new MouseEvent('mouseup', opts));
    el.dispatchEvent(new MouseEvent('click', opts));
  }

  function isDisabledCalendarCell(el) {
    if (!el) return true;
    if (el.getAttribute('aria-disabled') === 'true') return true;
    if (el.disabled) return true;
    const cls = (el.className || '').toString().toLocaleLowerCase('tr-TR');
    return /\b(off|disabled|ends|old|new|unavailable|is-disabled)\b/.test(cls);
  }

  function findCalendarDayCell(travelDateIso) {
    const [yearStr, monthStr, dayStr] = travelDateIso.split('-');
    const dayNum = parseInt(dayStr, 10);
    const monthIdx = parseInt(monthStr, 10) - 1;
    const trDate = `${dayStr}.${monthStr}.${yearStr}`;
    const monthFull = TR_MONTHS_FULL[monthIdx] || '';

    // Strateji 1: data-date="yyyy-MM-dd" veya data-date="dd.MM.yyyy" (off/disabled olmayan)
    const directCandidates = Array.from(
      document.querySelectorAll(
        `td[data-date="${travelDateIso}"], td[data-date="${trDate}"], [data-date="${travelDateIso}"], [data-date="${trDate}"]`
      )
    ).filter((el) => isElementVisible(el) && !isDisabledCalendarCell(el));

    if (directCandidates.length > 0) {
      return directCandidates[0];
    }

    // Strateji 2: aria-label ile (ör. "29 Aralık 2026" veya "29.12.2026")
    const ariaCandidates = Array.from(
      document.querySelectorAll('td[aria-label], button[aria-label], div[aria-label]')
    ).filter((el) => {
      if (!isElementVisible(el) || isDisabledCalendarCell(el)) return false;
      const label = (el.getAttribute('aria-label') || '').toLocaleLowerCase('tr-TR');
      return (
        label.includes(trDate) ||
        (label.includes(`${dayNum} ${monthFull}`) && label.includes(yearStr))
      );
    });

    if (ariaCandidates.length > 0) {
      return ariaCandidates[0];
    }

    // Strateji 3: Görünür takvim tablolarında ay başlığı eşleşen tablonun içindeki gün hücresi
    const tables = Array.from(
      document.querySelectorAll('.drp-calendar, .calendar-table, .vc-pane, table')
    ).filter(isElementVisible);

    for (const container of tables) {
      const textLower = (container.innerText || '').toLocaleLowerCase('tr-TR');
      if (!textLower.includes(monthFull) || !textLower.includes(yearStr)) {
        continue;
      }

      const dayCells = Array.from(container.querySelectorAll('td, button')).filter((cell) => {
        if (!isElementVisible(cell) || isDisabledCalendarCell(cell)) return false;
        const t = (cell.innerText || '').trim();
        return t === String(dayNum) || t === dayStr;
      });

      if (dayCells.length > 0) {
        return dayCells[0];
      }
    }

    return null;
  }

  function isCalendarOpen() {
    const cells = document.querySelectorAll('td[data-date]');
    for (const c of cells) {
      if (isElementVisible(c)) return true;
    }
    return false;
  }

  async function waitForCalendarLoaded(maxWaitMs = 8000) {
    const deadline = Date.now() + maxWaitMs;
    while (Date.now() < deadline) {
      if (isCaptchaVisible()) return 'CAPTCHA_REQUIRED';
      const visibleCells = Array.from(document.querySelectorAll('td[data-date]')).filter(isElementVisible);
      const loadingCells = visibleCells.filter((c) => c.classList.contains('loading'));
      if (visibleCells.length > 0 && loadingCells.length === 0) {
        return 'READY';
      }
      await sleep(250);
    }
    return 'TIMEOUT';
  }

  function findNextMonthButton() {
    const direct = Array.from(
      document.querySelectorAll(
        'th.next, button.next, .next.available, [aria-label*="Sonraki"], [aria-label*="Next"], .calendar-next, .vc-arrow.is-right, .rightArrow, .nextMonth, .next-month'
      )
    ).find((btn) => isElementVisible(btn) && !isDisabledCalendarCell(btn));
    if (direct) return direct;

    // Açık takvim kapsayıcısının başlığındaki en sağdaki ok/butonu bul
    const sampleCell = Array.from(document.querySelectorAll('td[data-date]')).find(isElementVisible);
    if (!sampleCell) return null;

    let container = sampleCell.closest('table')?.parentElement || sampleCell.parentElement;
    for (let i = 0; i < 4 && container; i += 1) {
      const headerButtons = Array.from(
        container.querySelectorAll('button, th, a, span[role="button"], i, svg')
      ).filter((el) => {
        if (!isElementVisible(el)) return false;
        const rect = el.getBoundingClientRect();
        const cellRect = sampleCell.getBoundingClientRect();
        // Takvim başlığında (ilk gün hücresinin üstünde) ve küçük ikon/buton boyutunda olmalı
        if (rect.top >= cellRect.top || rect.width > 60 || rect.height > 60) return false;
        const t = (el.innerText || '').trim();
        return t === '>' || t === '›' || t === '»' || t === '' || /next|sonraki|right/i.test(el.className?.toString() || '');
      });

      if (headerButtons.length > 0) {
        // En sağdaki başlık butonunu seç (sağ ok = sonraki ay)
        headerButtons.sort((a, b) => b.getBoundingClientRect().left - a.getBoundingClientRect().left);
        return headerButtons[0];
      }
      container = container.parentElement;
    }

    return null;
  }

  async function selectDate(travelDateIso) {
    if (!travelDateIso || !/^\d{4}-\d{2}-\d{2}$/.test(travelDateIso)) {
      return 'DATE_NOT_FOUND';
    }

    // Takvim zaten açık değilse wrapper'a SADECE 1 KERE tıkla (ikinci tıklama takvimi kapatır!)
    if (!isCalendarOpen()) {
      const wrapper = document.querySelector(
        '.datePickerInput.departureDate, .departureDate, input[placeholder*="Gidiş"], input[aria-label*="Gidiş"]'
      );
      if (wrapper && isElementVisible(wrapper)) {
        wrapper.click();
        await sleep(500);
      }
    }

    if (isCaptchaVisible()) {
      return 'CAPTCHA_REQUIRED';
    }

    // Takvim açıldığında TCDD hücreleri 1-5 sn boyunca class="loading" aria-disabled="true" tutar; bitmesini bekle
    const loadStatus = await waitForCalendarLoaded(9000);
    if (loadStatus === 'CAPTCHA_REQUIRED') {
      return 'CAPTCHA_REQUIRED';
    }

    // Hedef tarih başka bir aydaysa (ör. Ocak 2027) takvimde en fazla 6 ay ileri git
    for (let step = 0; step < 6; step += 1) {
      if (isCaptchaVisible()) {
        return 'CAPTCHA_REQUIRED';
      }

      // Önce bu ayda hedef data-date var mı bak (loading/disabled ayrımıyla)
      const exactMatches = Array.from(
        document.querySelectorAll(`td[data-date="${travelDateIso}"]`)
      ).filter(isElementVisible);

      if (exactMatches.length > 0) {
        // Eğer hâlâ loading ise bitmesini bekle
        if (exactMatches.some((c) => c.classList.contains('loading'))) {
          const waitRes = await waitForCalendarLoaded(6000);
          if (waitRes === 'CAPTCHA_REQUIRED') return 'CAPTCHA_REQUIRED';
        }

        const enabledExact = exactMatches.find((c) => !isDisabledCalendarCell(c));
        if (enabledExact) {
          enabledExact.click();
          await sleep(450);
          return 'OK';
        }

        // Hücre bu ayda görünüyor ama loading bittiği halde aria-disabled="true" -> satışa kapalı
        return 'DATE_NOT_FOUND';
      }

      // Fallback: aria-label veya ay/yıl başlığı eşleşmesi
      const fallbackCell = findCalendarDayCell(travelDateIso);
      if (fallbackCell) {
        fallbackCell.click();
        await sleep(450);
        return 'OK';
      }

      const nextMonthBtn = findNextMonthButton();
      if (!nextMonthBtn) {
        break;
      }

      nextMonthBtn.click();
      await sleep(500);

      const nextLoad = await waitForCalendarLoaded(7000);
      if (nextLoad === 'CAPTCHA_REQUIRED') {
        return 'CAPTCHA_REQUIRED';
      }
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

  const TR_MONTHS_SHORT = ['oca', 'şub', 'mar', 'nis', 'may', 'haz', 'tem', 'ağu', 'eyl', 'eki', 'kas', 'ara'];
  const TR_MONTHS_FULL = [
    'ocak', 'şubat', 'mart', 'nisan', 'mayıs', 'haziran',
    'temmuz', 'ağustos', 'eylül', 'ekim', 'kasım', 'aralık'
  ];

  function isoToTrDate(iso) {
    if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return '';
    const [y, m, d] = iso.split('-');
    return `${d}.${m}.${y}`;
  }

  /**
   * Açık /sefer-listesi sayfasındaki sefer kartlarından aktif tarihi (yyyy-MM-dd) okur.
   */
  function detectPageDateIso() {
    const bodyText = document.body?.innerText || '';
    const matches = bodyText.match(/\b(\d{2})\.(\d{2})\.(\d{4})\b/g);
    if (!matches || matches.length === 0) return null;

    // En sık geçen dd.MM.yyyy tarihini al (sefer kartlarında her satırda kalkış/varış tarihi yazar)
    const counts = new Map();
    for (const m of matches) {
      counts.set(m, (counts.get(m) || 0) + 1);
    }
    let best = null;
    let bestCount = 0;
    for (const [dateStr, count] of counts.entries()) {
      if (count > bestCount) {
        best = dateStr;
        bestCount = count;
      }
    }
    if (!best) return null;
    const [d, m, y] = best.split('.');
    return `${y}-${m}-${d}`;
  }

  function hasNoTripsMessage() {
    const lower = (document.body?.innerText || '').toLocaleLowerCase('tr-TR');
    return (
      lower.includes('sefer bulunamadı') ||
      lower.includes('uygun sefer bulunamadı') ||
      lower.includes('sefer bulunmamaktadır') ||
      lower.includes('kayıt bulunamadı')
    );
  }

  function normalizeStationKeyword(name) {
    return String(name || '')
      .toLocaleLowerCase('tr-TR')
      .replace(/\(.*?\)/g, ' ')
      .replace(/\bgar\b/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function pageMatchesRoute(route) {
    const bodyLower = (document.body?.innerText || '').toLocaleLowerCase('tr-TR');
    const fromKey = normalizeStationKeyword(route?.fromStation);
    const toKey = normalizeStationKeyword(route?.toStation);
    if (!fromKey || !toKey) return true;
    return bodyLower.includes(fromKey) && bodyLower.includes(toKey);
  }

  /**
   * /sefer-listesi üstündeki tarih şeridinde (ör. "23 Oca", "23 Ocak", "23.01.2027") hedef tarih varsa tıklar.
   */
  async function tryClickDateStrip(travelDateIso) {
    if (!travelDateIso || !/^\d{4}-\d{2}-\d{2}$/.test(travelDateIso)) return false;
    const [y, m, d] = travelDateIso.split('-');
    const dayNum = parseInt(d, 10);
    const monthIdx = parseInt(m, 10) - 1;
    const trDate = `${d}.${m}.${y}`;
    const monthShort = TR_MONTHS_SHORT[monthIdx] || '';
    const monthFull = TR_MONTHS_FULL[monthIdx] || '';

    const candidates = Array.from(
      document.querySelectorAll('button, a, [role="tab"], [role="button"], li, div')
    ).filter((el) => {
      if (!isElementVisible(el)) return false;
      const rect = el.getBoundingClientRect();
      // Sadece sayfanın üst tarih şeridindeki (sefer kartlarının üstündeki) öğelere bak
      if (rect.top > 420 || rect.height > 110 || rect.width > 240) return false;
      const rawText = (el.innerText || '').replace(/\s+/g, ' ').trim();
      if (!rawText || rawText.length > 45) return false;
      // Fiyat/saat içeren sefer kartı parçalarını ele
      if (/\b\d{2}:\d{2}\b/.test(rawText) || /bilet ücreti/i.test(rawText)) return false;

      const lower = rawText.toLocaleLowerCase('tr-TR');
      return (
        lower.includes(trDate) ||
        new RegExp(`\\b0?${dayNum}\\s+${monthFull}\\b`).test(lower) ||
        new RegExp(`\\b0?${dayNum}\\s+${monthShort}\\b`).test(lower)
      );
    });

    const leaf = candidates.filter((el) => !candidates.some((other) => other !== el && el.contains(other)));
    const target = leaf[0];
    if (!target) return false;

    const clickEl = target.closest('button, a, [role="tab"], [role="button"], li') || target;
    clickEl.click();
    await sleep(600);

    const deadline = Date.now() + 9000;
    while (Date.now() < deadline) {
      if (isCaptchaVisible()) return 'CAPTCHA_REQUIRED';
      if (detectPageDateIso() === travelDateIso || hasNoTripsMessage()) {
        await sleep(400);
        return true;
      }
      await sleep(450);
    }
    return detectPageDateIso() === travelDateIso;
  }

  /**
   * /sefer-listesi ekranında tarih kutusu (takvim) görünüyorsa ana sayfaya dönmeden oradan tarihi değiştirir.
   */
  async function tryChangeDateInResultsPage(travelDateIso) {
    const dateEl = document.querySelector(
      '.datePickerInput.departureDate, .departureDate, input[placeholder*="Gidiş"], input[aria-label*="Gidiş"]'
    );
    if (!dateEl || !isElementVisible(dateEl)) {
      return 'NO_PICKER';
    }

    const dateStatus = await selectDate(travelDateIso);
    if (dateStatus === 'CAPTCHA_REQUIRED' || isCaptchaVisible()) {
      return 'CAPTCHA_REQUIRED';
    }
    if (dateStatus !== 'OK') {
      return 'DATE_NOT_FOUND';
    }

    // Tarih seçimi otomatik sorgu başlatmadıysa varsa "Sefer Ara" / "Ara" butonuna tıkla
    await sleep(400);
    const searchBtn =
      document.querySelector('button#searchSeferButton') ||
      Array.from(document.querySelectorAll('button')).find(
        (b) => isElementVisible(b) && /^(sefer ara|ara|güncelle)$/i.test((b.innerText || '').trim())
      );
    if (searchBtn) {
      searchBtn.click();
    }

    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      await sleep(500);
      if (isCaptchaVisible()) return 'CAPTCHA_REQUIRED';
      if (detectPageDateIso() === travelDateIso || hasNoTripsMessage()) {
        return 'OK';
      }
    }

    return detectPageDateIso() === travelDateIso ? 'OK' : 'TIMEOUT';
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

  function findExpandArrowTarget(header) {
    const headerRect = header.getBoundingClientRect();
    const isInfoButton = (el) => {
      const txt = (el.innerText || el.getAttribute('aria-label') || '').toLocaleLowerCase('tr-TR');
      return txt.includes('daha fazla bilgi') || txt.includes('bilgi');
    };

    // 1) "Daha fazla bilgi" olmayan collapse/accordion butonu
    const explicitToggle = Array.from(
      header.querySelectorAll('button[data-bs-toggle="collapse"], .accordion-button, button[aria-expanded]')
    ).find((el) => isElementVisible(el) && !isInfoButton(el));
    if (explicitToggle) return explicitToggle;

    // 2) Satırın en sağındaki ok (v) butonu / ikonu ("Bilet Ücreti" sağındaki ok)
    const rightCandidates = Array.from(
      header.querySelectorAll('button, [role="button"], svg, i, img')
    ).filter((el) => {
      if (!isElementVisible(el)) return false;
      if (isInfoButton(el)) return false;
      const closestBtn = el.closest('button, [role="button"]');
      if (closestBtn && isInfoButton(closestBtn)) return false;
      const r = el.getBoundingClientRect();
      return r.left >= headerRect.left + headerRect.width * 0.65 && r.width <= 120 && r.height <= 120;
    });

    if (rightCandidates.length > 0) {
      // En sağdaki öğeyi seç (kırmızı kutudaki aşağı ok)
      rightCandidates.sort((a, b) => b.getBoundingClientRect().right - a.getBoundingClientRect().right);
      const best = rightCandidates[0];
      return best.closest('button, [role="button"]') || best;
    }

    return header;
  }

  function collectExpandableHeaders() {
    // 1) Birincil yol: TCDD'nin gerçek sefer akordeon butonları (id="gidis0btn", aria-controls="collapse...")
    const tcddButtons = Array.from(
      document.querySelectorAll('button[aria-controls^="collapse"], button[id^="gidis"][id$="btn"]')
    ).filter((btn) => {
      if (!isElementVisible(btn)) return false;
      const seatEl = btn.querySelector('.emptySeat');
      const seatText = (seatEl?.innerText || btn.getAttribute('aria-label') || btn.innerText || '').toLocaleLowerCase('tr-TR');
      if (/\bdolu\b/.test(seatText) && !/\([1-9]\d*\)/.test(seatText) && !/[1-9]\d*\s*boş koltuk/.test(seatText)) {
        return false;
      }
      const parenMatch = seatText.match(/\((\d+)\)/);
      const labelMatch = seatText.match(/(\d+)\s*boş koltuk/);
      const count = parenMatch ? parseInt(parenMatch[1], 10) : labelMatch ? parseInt(labelMatch[1], 10) : 0;
      return count > 0;
    });

    if (tcddButtons.length > 0) {
      return tcddButtons;
    }

    // 2) Fallback: Fiyat kutusundan yukarı çıkarak satır bul
    const priceBlocks = Array.from(document.querySelectorAll('div, span, button, section, li, tr')).filter((el) => {
      if (!isElementVisible(el)) return false;
      const t = (el.innerText || '').trim();
      if (t.length < 5 || t.length > 180) return false;
      const lower = t.toLocaleLowerCase('tr-TR');
      if (lower.includes('vagon tipini seçin')) return false;
      if (!lower.includes('bilet ücreti') && !lower.includes('₺')) return false;
      const seatMatch = lower.match(/\((\d+)\)/);
      return Boolean(seatMatch && parseInt(seatMatch[1], 10) > 0);
    });

    const leafPrices = priceBlocks.filter(
      (el) => !priceBlocks.some((other) => other !== el && el.contains(other))
    );

    const rowSet = new Set();
    for (const priceEl of leafPrices) {
      let cur = priceEl.parentElement;
      for (let depth = 0; depth < 8 && cur && cur !== document.body; depth += 1) {
        const text = (cur.innerText || '').trim();
        const times = text.match(/\b([01]?\d|2[0-3]):[0-5]\d\b/g) || [];
        if (times.length >= 2 && text.length <= 1200) {
          const lower = text.toLocaleLowerCase('tr-TR');
          if (!lower.includes('vagon tipini seçin')) {
            rowSet.add(cur);
          }
          break;
        }
        cur = cur.parentElement;
      }
    }

    const rows = Array.from(rowSet);
    return rows.filter((el) => !rows.some((other) => other !== el && el.contains(other)));
  }

  function getCollapsePanelForHeader(header) {
    const controlsId = header.getAttribute('aria-controls');
    if (controlsId) {
      const panel = document.getElementById(controlsId);
      if (panel) return panel;
    }
    const toggle = header.querySelector('[data-toggle="collapse"][data-target], [data-bs-toggle="collapse"][data-bs-target]');
    const targetSel = toggle?.getAttribute('data-target') || toggle?.getAttribute('data-bs-target');
    if (targetSel) {
      try {
        return document.querySelector(targetSel);
      } catch {
        return null;
      }
    }
    return null;
  }

  function clickRightArrowOnHeader(header) {
    header.scrollIntoView({ block: 'center', behavior: 'instant' });

    // 1) TCDD Bootstrap 4: Özellikle .priceArea'yı saran data-toggle="collapse" div'i (Daha fazla bilgi modalını tetiklemez)
    const priceToggle = Array.from(
      header.querySelectorAll('[data-toggle="collapse"][data-target], [data-bs-toggle="collapse"][data-bs-target]')
    ).find((el) => isElementVisible(el) && el.querySelector('.priceArea'));

    if (priceToggle) {
      priceToggle.click();
      return { el: priceToggle, label: `${priceToggle.tagName}[data-toggle=collapse].price` };
    }

    // 2) Herhangi bir data-toggle="collapse" alt öğesi
    const anyToggle = Array.from(
      header.querySelectorAll('[data-toggle="collapse"], [data-bs-toggle="collapse"]')
    ).find(isElementVisible);

    if (anyToggle) {
      anyToggle.click();
      return { el: anyToggle, label: `${anyToggle.tagName}[data-toggle=collapse]` };
    }

    // 3) Doğrudan TCDD sefer butonu (id="gidis0btn")
    if (header.matches('button[aria-controls^="collapse"], button[id^="gidis"]')) {
      header.click();
      return { el: header, label: `BUTTON#${header.id || 'collapse'}` };
    }

    // 4) Fallback: findExpandArrowTarget
    const target = findExpandArrowTarget(header);
    if (typeof target.click === 'function') {
      target.click();
    } else {
      dispatchRealClick(target);
    }
    return { el: target, label: `${target.tagName}.${target.className || ''} (fallback)` };
  }

  function readTrainFromHeaderAndPanel(header, panel, context = {}) {
    const headerText = collectCardTextWithOptions(header);
    const panelText = panel ? collectCardTextWithOptions(panel) : '';
    const combinedText = `${headerText}\n${panelText}`.trim();
    const times = headerText.match(/\b([01]?\d|2[0-3]):[0-5]\d\b/g);
    if (!times || times.length < 2) return null;

    const cabins = parseCabinsFromText(panelText || combinedText);
    return {
      trainName: extractTrainName(combinedText),
      fromStation: context.fromStation || '',
      toStation: context.toStation || '',
      travelDate: context.travelDate || '',
      departureTime: times[0],
      arrivalTime: times[1],
      cabins,
      isSoldOut: cabins.length === 0 || cabins.every((c) => c.availableSeats <= 0),
      rawSnippet: combinedText.replace(/\s+/g, ' ').trim().slice(0, 260)
    };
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
    let initial = readTripsFromDom(context);
    if (initial.status !== 'OK') return initial;
    mergeTrainResults(merged, initial.trains);

    let leafHeaders = collectExpandableHeaders();
    // Sayfa yeni yüklendiyse kartların oturması için bir kez daha bekle
    if (leafHeaders.length === 0 && !hasNoTripsMessage()) {
      await sleep(800);
      leafHeaders = collectExpandableHeaders();
      initial = readTripsFromDom(context);
      if (initial.status !== 'OK') return initial;
      mergeTrainResults(merged, initial.trains);
    }

    const diagNotes = [`satır:${leafHeaders.length}`];

    for (const header of leafHeaders.slice(0, 15)) {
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

      const panel = getCollapsePanelForHeader(header);
      const isAlreadyExpanded =
        header.getAttribute('aria-expanded') === 'true' ||
        (panel && (panel.classList.contains('show') || isElementVisible(panel)));

      if (!isAlreadyExpanded) {
        const clickInfo = clickRightArrowOnHeader(header);
        diagNotes.push(`tık:${clickInfo.label.slice(0, 35)}`);
      } else {
        diagNotes.push('zaten-açık');
      }

      // Panelin DOM'a render olmasını 200ms aralıklarla en fazla 2200ms bekle
      const waitDeadline = Date.now() + 2200;
      let readThisRow = false;
      while (Date.now() < waitDeadline) {
        await sleep(200);
        if (isCaptchaVisible()) {
          return {
            status: 'CAPTCHA_REQUIRED',
            url: window.location.href,
            trains: [],
            message: 'Cloudflare / güvenlik doğrulaması algılandı. Takip durduruldu.'
          };
        }

        const activePanel = panel || getCollapsePanelForHeader(header);
        if (activePanel && (activePanel.classList.contains('show') || isElementVisible(activePanel))) {
          const directTrain = readTrainFromHeaderAndPanel(header, activePanel, context);
          if (directTrain && directTrain.cabins.length > 0) {
            mergeTrainResults(merged, [directTrain]);
            readThisRow = true;
            break;
          }
        }

        const snapshot = readTripsFromDom(context);
        mergeTrainResults(merged, snapshot.trains);
        if (key && merged.get(key) && merged.get(key).cabins.length > 0) {
          readThisRow = true;
          break;
        }
      }

      // İlk tıklama açmadıysa doğrudan header butonunun kendisine tıkla
      if (!readThisRow) {
        header.click();
        await sleep(1000);
        if (isCaptchaVisible()) {
          return {
            status: 'CAPTCHA_REQUIRED',
            url: window.location.href,
            trains: [],
            message: 'Cloudflare / güvenlik doğrulaması algılandı. Takip durduruldu.'
          };
        }
        const activePanel = panel || getCollapsePanelForHeader(header);
        if (activePanel) {
          const directTrain = readTrainFromHeaderAndPanel(header, activePanel, context);
          if (directTrain && directTrain.cabins.length > 0) {
            mergeTrainResults(merged, [directTrain]);
            readThisRow = true;
          }
        }
        if (!readThisRow) {
          const snapshot = readTripsFromDom(context);
          mergeTrainResults(merged, snapshot.trains);
          if (key && merged.get(key) && merged.get(key).cabins.length > 0) {
            readThisRow = true;
          }
        }
      }

      diagNotes.push(readThisRow ? 'açıldı' : 'açılmadı');
    }

    const finalTrains = Array.from(merged.values());
    const detectedDate = detectPageDateIso();

    return {
      status: 'OK',
      url: window.location.href,
      detectedDate,
      trains: finalTrains,
      debugSample: finalTrains.length === 0 ? initial.debugSample : '',
      message:
        finalTrains.length > 0
          ? `${finalTrains.length} sefer DOM üzerinden okundu. [${diagNotes.slice(0, 6).join(' | ')}]`
          : `${initial.message} [${diagNotes.slice(0, 6).join(' | ')}]`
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

    // /sefer-listesi sayfasındaysak (ana sayfa formu görünmüyorsa):
    if (!fromInput || !isElementVisible(fromInput)) {
      const sameRoute = pageMatchesRoute(route);
      const currentPageDate = detectPageDateIso();

      // Zaten doğru güzergâh ve doğru tarihteysek direkt oku
      if (sameRoute && currentPageDate === travelDateIso) {
        return expandAndReadTrains({
          fromStation: route.fromStation,
          toStation: route.toStation,
          travelDate: travelDateIso
        });
      }

      // Aynı güzergâhtayız ama farklı tarih isteniyorsa:
      // 1) Önce /sefer-listesi üstündeki tarih şeridinden hedef güne tıkla
      // 2) Şeritte yoksa /sefer-listesi üzerindeki takvim kutusundan ana sayfaya dönmeden seç
      if (sameRoute) {
        const stripRes = await tryClickDateStrip(travelDateIso);
        if (stripRes === 'CAPTCHA_REQUIRED') {
          return {
            status: 'CAPTCHA_REQUIRED',
            url: window.location.href,
            trains: [],
            message: 'Tarih değiştirilirken Cloudflare / güvenlik doğrulaması algılandı. Takip durduruldu.'
          };
        }

        if (stripRes === true) {
          if (hasNoTripsMessage()) {
            return {
              status: 'OK',
              url: window.location.href,
              detectedDate: travelDateIso,
              trains: [],
              message: `${isoToTrDate(travelDateIso)} için sefer bulunamadı.`
            };
          }
          return expandAndReadTrains({
            fromStation: route.fromStation,
            toStation: route.toStation,
            travelDate: travelDateIso
          });
        }

        const inlineRes = await tryChangeDateInResultsPage(travelDateIso);
        if (inlineRes === 'CAPTCHA_REQUIRED') {
          return {
            status: 'CAPTCHA_REQUIRED',
            url: window.location.href,
            trains: [],
            message: 'Tarih değiştirilirken Cloudflare / güvenlik doğrulaması algılandı. Takip durduruldu.'
          };
        }

        if (inlineRes === 'OK') {
          if (hasNoTripsMessage()) {
            return {
              status: 'OK',
              url: window.location.href,
              detectedDate: travelDateIso,
              trains: [],
              message: `${isoToTrDate(travelDateIso)} için sefer bulunamadı.`
            };
          }
          return expandAndReadTrains({
            fromStation: route.fromStation,
            toStation: route.toStation,
            travelDate: travelDateIso
          });
        }
      }

      // Tarih şeridiyle geçilemedi veya güzergâh farklı: Service Worker'dan ana sayfaya dönmesini iste
      return {
        status: 'NEEDS_HOME_NAVIGATION',
        url: window.location.href,
        trains: [],
        message: `${isoToTrDate(travelDateIso)} tarihini sorgulamak için ana sayfaya dönülüyor.`
      };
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
    if (dateStatus === 'DATE_NOT_FOUND') {
      return {
        status: 'DATE_MISMATCH',
        url: window.location.href,
        trains: [],
        message: `${isoToTrDate(travelDateIso)} tarihi TCDD takviminde seçilemedi (henüz satışa açılmamış olabilir).`
      };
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

      if (hasNoTripsMessage()) {
        return {
          status: 'OK',
          url: window.location.href,
          detectedDate: travelDateIso,
          trains: [],
          message: `${isoToTrDate(travelDateIso)} için sefer bulunamadı.`
        };
      }

      const detectedDate = detectPageDateIso();
      if (detectedDate === travelDateIso) {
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
    }

    const finalRead = await expandAndReadTrains({
      fromStation: route.fromStation,
      toStation: route.toStation,
      travelDate: travelDateIso
    });

    if (finalRead.status === 'OK' && finalRead.detectedDate && finalRead.detectedDate !== travelDateIso) {
      return {
        status: 'DATE_MISMATCH',
        url: window.location.href,
        detectedDate: finalRead.detectedDate,
        trains: [],
        message: `Hedef tarih ${isoToTrDate(travelDateIso)} yerine ekranda ${isoToTrDate(finalRead.detectedDate)} görünüyor.`
      };
    }

    return finalRead;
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
