/**
 * Aynı tren/koltuk için sürekli bildirim gönderilmesini engeller.
 * - Boşluk ilk kez tespit edildiğinde bildirir.
 * - Boşluk devam ettiği sürece tekrar bildirmez.
 * - Boşluk kapanıp sonraki kontrollerde yeniden açılırsa tekrar bildirir.
 */

export function buildTrainKey({ fromStation, toStation, travelDate, departureTime, trainName, seatType }) {
  return [
    fromStation,
    toStation,
    travelDate,
    departureTime,
    trainName,
    seatType
  ]
    .map((part) => String(part || '').trim().toLocaleLowerCase('tr-TR'))
    .join('|');
}

export function cabinMatchesSeatType(cabin, seatType) {
  if (!cabin || cabin.isAccessible) {
    return false;
  }

  const cabinLower = (cabin.cabinName || '').toLocaleLowerCase('tr-TR');
  const targetLower = (seatType || 'Ekonomi').toLocaleLowerCase('tr-TR');

  if (targetLower === 'ekonomi') {
    return (
      cabinLower.includes('ekonomi') ||
      cabinLower.includes('2+2') ||
      (cabinLower.includes('pulman') && !cabinLower.includes('business'))
    );
  }

  if (targetLower === 'business') {
    return cabinLower.includes('business');
  }

  if (targetLower.includes('kuşetli') || targetLower.includes('kusetli')) {
    return (
      cabinLower.includes('kuşetli') ||
      cabinLower.includes('kusetli') ||
      cabinLower.includes('örtülü') ||
      cabinLower.includes('ortulu')
    );
  }

  if (targetLower.includes('yataklı') || targetLower.includes('yatakli')) {
    return cabinLower.includes('yataklı') || cabinLower.includes('yatakli');
  }

  if (targetLower.includes('pulman')) {
    return cabinLower.includes('pulman') || cabinLower.includes('2+1');
  }

  return cabinLower.includes(targetLower);
}

/**
 * @param {Record<string, boolean>} previousState - chrome.storage.local'da tutulan önceki durum haritası
 * @param {object} route - { fromStation, toStation, passengerCount, seatTypes?: string[], seatType?: string }
 * @param {string} travelDate - yyyy-MM-dd
 * @param {Array} trains - Content script'ten dönen sefer listesi
 * @returns {{ nextState: Record<string, boolean>, newlyAvailable: Array }}
 */
export function evaluateAvailability(previousState, route, travelDate, trains) {
  const nextState = { ...(previousState || {}) };
  const newlyAvailable = [];
  const availableMatches = [];
  const passengerCount = Math.max(1, Number(route.passengerCount) || 1);
  const targetSeatTypes =
    Array.isArray(route.seatTypes) && route.seatTypes.length > 0
      ? route.seatTypes
      : [route.seatType || 'Ekonomi'];

  const seenKeysInThisScan = new Set();
  let matchingTotalSeats = 0;

  for (const train of trains) {
    for (const seatType of targetSeatTypes) {
      const matchingCabins = (train.cabins || []).filter((c) => cabinMatchesSeatType(c, seatType));
      const totalSeats = matchingCabins.reduce((sum, c) => sum + (Number(c.availableSeats) || 0), 0);
      const isNowAvailable = totalSeats >= passengerCount;

      const key = buildTrainKey({
        fromStation: route.fromStation,
        toStation: route.toStation,
        travelDate,
        departureTime: train.departureTime,
        trainName: train.trainName,
        seatType
      });

      seenKeysInThisScan.add(key);
      const wasAvailable = Boolean(nextState[key]);

      if (isNowAvailable) {
        matchingTotalSeats += totalSeats;
        const matchObj = {
          fromStation: route.fromStation,
          toStation: route.toStation,
          travelDate,
          trainName: train.trainName,
          departureTime: train.departureTime,
          arrivalTime: train.arrivalTime,
          seatType,
          availableSeats: totalSeats
        };
        availableMatches.push(matchObj);

        if (!wasAvailable) {
          newlyAvailable.push(matchObj);
        }
      }

      nextState[key] = isNowAvailable;
    }
  }

  // Bu rota + tarih için daha önce açık işaretlenmiş ama artık listede görünmeyen seferleri kapalıya çek
  const prefix = [route.fromStation, route.toStation, travelDate]
    .map((p) => String(p || '').trim().toLocaleLowerCase('tr-TR'))
    .join('|') + '|';

  for (const key of Object.keys(nextState)) {
    if (key.startsWith(prefix) && !seenKeysInThisScan.has(key)) {
      nextState[key] = false;
    }
  }

  return { nextState, newlyAvailable, availableMatches, matchingTotalSeats };
}
