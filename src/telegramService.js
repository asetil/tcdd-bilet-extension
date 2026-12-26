/**
 * Telegram Bot API bildirim servisi.
 */

function formatDateTr(isoDate) {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) {
    return isoDate || '-';
  }
  const [year, month, day] = isoDate.split('-');
  return `${day}.${month}.${year}`;
}

export function formatRouteSummaryAlert(routeSummary) {
  const seatTypesText =
    Array.isArray(routeSummary.seatTypes) && routeSummary.seatTypes.length > 0
      ? routeSummary.seatTypes.join(', ')
      : 'Ekonomi';

  const lines = [
    '🚆 TCDD BİLET ALARMI',
    '',
    `${routeSummary.fromStation} → ${routeSummary.toStation}`,
    `Koltuk tipi: ${seatTypesText} (${routeSummary.passengerCount || 1} yolcu)`,
    ''
  ];

  for (const day of routeSummary.dates || []) {
    const dateText = formatDateTr(day.date);
    if (day.status === 'mismatch' || day.status === 'error') {
      lines.push(`${dateText} : kontrol edilemedi`);
      continue;
    }

    if (day.availableSeats > 0) {
      const trainTimes = (day.matches || [])
        .slice(0, 4)
        .map((m) => `${m.departureTime} (${m.availableSeats})`)
        .join(', ');
      const detail = trainTimes ? ` [${trainTimes}]` : '';
      lines.push(`${dateText} : ${day.availableSeats} koltuk var${detail}`);
    } else {
      lines.push(`${dateText} : koltuk yok`);
    }
  }

  lines.push('', 'TCDD Bilet:', 'https://ebilet.tcddtasimacilik.gov.tr/');
  return lines.join('\n');
}

export function formatTicketAlertMessage(match) {
  const dateText = formatDateTr(match.travelDate);
  const seatCountText =
    typeof match.availableSeats === 'number' && match.availableSeats > 0
      ? `Boş yer var (${match.availableSeats})`
      : 'Boş yer var';

  return [
    '🚆 TCDD BİLET ALARMI',
    '',
    `${match.fromStation} → ${match.toStation}`,
    '',
    `Tarih: ${dateText}`,
    `Tren: ${match.trainName}`,
    `Kalkış: ${match.departureTime}`,
    `Varış: ${match.arrivalTime}`,
    '',
    `${match.seatType}: ${seatCountText}`,
    '',
    'TCDD Bilet:',
    'https://ebilet.tcddtasimacilik.gov.tr/'
  ].join('\n');
}

export async function sendTelegramMessage(botToken, chatId, text) {
  if (!botToken || !chatId) {
    return { ok: false, error: 'Telegram Bot Token ve Chat ID girilmemiş.' };
  }

  const endpoint = `https://api.telegram.org/bot${encodeURIComponent(botToken.trim())}/sendMessage`;

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        chat_id: chatId.trim(),
        text,
        disable_web_page_preview: true
      })
    });

    if (!response.ok) {
      const body = await response.text();
      return { ok: false, error: `Telegram HTTP ${response.status}: ${body.slice(0, 200)}` };
    }

    return { ok: true };
  } catch (error) {
    return { ok: false, error: error?.message || 'Telegram isteği başarısız oldu.' };
  }
}
