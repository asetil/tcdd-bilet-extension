# 🚆 TCDD Bilet Takip — Chrome Extension (Manifest V3)

[![Manifest V3](https://img.shields.io/badge/Chrome-Manifest%20V3-4285F4?logo=googlechrome&logoColor=white)](https://developer.chrome.com/docs/extensions/mv3/intro/)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

Normal Google Chrome tarayıcınızda açık olan `ebilet.tcddtasimacilik.gov.tr` sekmesinde belirlediğiniz güzergâh, tarih aralığı ve vagon tipleri için boş koltuk durumunu takip eden ve uygun koltuk açıldığında **Telegram** üzerinden bildirim gönderen açık kaynaklı Chrome eklentisidir.

---<img width="302" height="452" alt="tcdd-bilet-extension" src="https://github.com/user-attachments/assets/ac61289f-7404-445b-b8ef-1eb77a8dbba8" />


## ⚠️ Yasal Uyarı ve Sorumluluk Reddi (Legal Disclaimer)

Lütfen bu eklentiyi kurmadan ve kullanmadan önce aşağıdaki koşulları dikkatle okuyun:

1. **Resmî Bağlantı Yoktur (Non-Affiliation):** Bu proje bağımsız, açık kaynaklı ve bireysel bir yardımcı araçtır. **T.C. Devlet Demiryolları (TCDD)**, **TCDD Taşımacılık A.Ş.** veya bağlı herhangi bir kurum/kuruluş ile hiçbir resmî bağı, iş ortaklığı, sponsorluğu veya onayı bulunmamaktadır. "TCDD" ve ilgili tüm ticari markalar kendi sahiplerine aittir.
2. **Bireysel ve Sorumlu Kullanım:** Eklenti yalnızca kişisel seyahat planlamasını kolaylaştırmak amacıyla geliştirilmiştir. Ticari amaçlı toplu bilet alımı, karaborsa, yüksek frekanslı istek gönderimi veya sistemlere zarar verecek herhangi bir kullanım amaçlanmamaktadır ve desteklenmemektedir.
3. **Güvenlik ve Anti-Bot Mekanizmalarına Saygı:** Bu eklenti **hiçbir şekilde** Cloudflare Turnstile, CAPTCHA veya benzeri insan doğrulama/güvenlik mekanizmalarını aşmaya, çözmeye, gizlemeye veya devre dışı bırakmaya çalışmaz. Doğrulama ekranı algılandığında takip işlemi **otomatik olarak durdurulur** ve kullanıcının tarayıcı üzerinden manuel işlem yapması beklenir.
4. **Hizmet Koşullarına Uyum:** Kullanıcı, eklentiyi kullanırken hedef web sitesinin (`ebilet.tcddtasimacilik.gov.tr`) güncel Kullanım Koşullarına ve yürürlükteki mevzuata uymaktan münhasıran sorumludur.
5. **Garanti Reddi ("OLDUĞU GİBİ" / "AS IS"):** Yazılım, [MIT Lisansı](LICENSE) kapsamında **"OLDUĞU GİBİ"** sunulmaktadır. Web sitesindeki arayüz değişiklikleri, erişim kısıtları, tarayıcı uyku/alarm politikaları veya ağ kesintileri nedeniyle bildirimin gecikmesi, kaçırılması ya da eklentinin çalışmaması gibi durumlardan geliştirici hiçbir şekilde sorumlu tutulamaz.
6. **Otomatik Bilet Satın Alma Yoktur:** Eklenti kullanıcı adına bilet satın almaz, rezervasyon yapmaz, ödeme bilgisi toplamaz veya TCDD hesabına giriş yapmaz; yalnızca açık sekmedeki müsaitlik bilgisini okuyarak bildirim gönderir.

---

## ✨ Özellikler

- **Manifest V3 Uyumlu:** Modern Chrome Service Worker ve `chrome.alarms` altyapısı (veritabanı veya haricî sunucu gerektirmez).
- **Çoklu Güzergâh ve Tarih Aralığı:** Birden fazla güzergâh ve iki tarih arası (başlangıç–bitiş) toplu gün seçimi.
- **Çoklu Vagon / Koltuk Tipi:** `Ekonomi`, `Business`, `Örtülü Kuşetli`, `Yataklı`, `Pulman (2+1)` seçeneklerinden bir veya daha fazlasını aynı anda takip etme.
- **Engelli Kontenjanı Ayrımı:** Engelli / tekerlekli sandalye kontenjanlarını normal koltuk olarak yanlış pozitif bildirmez.
- **Tekrarlı Bildirim Koruması:** Aynı tren ve koltuk için sürekli mesaj atmaz; boşluk kapanıp yeniden açılırsa tekrar bildirir.
- **İsteğe Bağlı Kontrol Özeti:** Boş koltuk bulunamadığında da Telegram'dan kısa kontrol özeti gönderme seçeneği (açılıp kapatılabilir).
- **Cloudflare / Doğrulama Koruması:** Doğrulama katmanı algılandığında takibi anında durdurur, ikon üzerinde `!` uyarısı gösterir ve kullanıcıyı bilgilendirir.
- **%100 Yerel Veri Saklama:** Tüm ayarlar yalnızca tarayıcınızdaki `chrome.storage.local` alanında tutulur; hiçbir üçüncü parti sunucuya veri gönderilmez (yalnızca kullanıcının kendi tanımladığı Telegram Bot API'si hariç).

---

## 🛠️ Kurulum

### Chrome Üzerinden Manuel Kurulum (Geliştirici Modu)
1. Bu repoyu indirin veya klonlayın:
   ```bash
   git clone https://github.com/asetil/tcdd-bilet-extension.git
   ```
2. Google Chrome'da adres çubuğuna `chrome://extensions` yazın.
3. Sağ üstten **Geliştirici modu (Developer mode)** seçeneğini açın.
4. **Paketsiz öğe yükle (Load unpacked)** butonuna tıklayıp proje klasörünü seçin.
5. Eklentiyi Chrome araç çubuğuna sabitleyin.

---

## 📖 Kullanım

1. **Telegram Bot Token ve Chat ID Hazırlama:**
   - Telegram'da `@BotFather` üzerinden `/newbot` komutu ile bir bot oluşturup **Bot Token** alın.
   - Oluşturduğunuz bota en az bir kez **Start** deyin.
   - `@userinfobot` üzerinden kendi **Chat ID** numaranızı öğrenin.
2. **TCDD Sekmesini Açın:**
   - Normal Chrome tarayıcınızda `https://ebilet.tcddtasimacilik.gov.tr/` adresini açın.
   - Gerekirse Cloudflare doğrulamasını kendiniz manuel olarak tamamlayın.
3. **Eklentiyi Yapılandırın:**
   - Kalkış/varış istasyonlarını (ör. `Ankara Gar` → `Kars` veya `İstanbul(Söğütlüçeşme)`), tarih aralığını, yolcu sayısını ve vagon tiplerini seçip listeye ekleyin.
   - Kontrol aralığını (`5 / 10 / 15 dk`), Telegram Bot Token ve Chat ID bilgilerini girip **Telegram Test** ile bağlantıyı doğrulayın.
   - **Takibi Başlat** butonuna basın.

> **Not:** `chrome.alarms` yalnızca Google Chrome açıkken çalışır; tarayıcı kapalıyken veya bilgisayar uyku modundayken 7/24 çalışma garantisi yoktur.

---

## ⚙️ Çalışma Davranışı ve Sınırlamalar

- **TCDD Sekmesi Açık Olmalıdır:** Eklenti kendi başına yeni bir TCDD sekmesi açmaz; Chrome içinde en az bir `ebilet.tcddtasimacilik.gov.tr` sekmesinin açık olması gerekir (sekmenin ön planda olması şart değildir, arka planda veya sabitlenmiş (*Pin*) olarak durabilir).
- **TCDD Sekmesi Kapatılırsa Ne Olur?**
  - O kontrol turunda sorgu yapılmaz ve Telegram'a mesaj gönderilmez.
  - Popup içinde `"Açık bir TCDD e-Bilet sekmesi bulunamadı"` uyarısı görünür.
  - Zamanlayıcı (`chrome.alarms`) silinmez; tekrar bir TCDD sekmesi açtığınızda bir sonraki kontrol saatinde kaldığı yerden devam eder.
- **İleri Tarih / Farklı Ay Sorgulaması:**
  - Açık sekme TCDD ana sayfasındaysa (arama formu görünür durumdaysa), eklenti tanımladığınız kalkış/varış ve ileri tarihleri (gerekirse takvimde sonraki aylara ilerleyerek) normal arayüz üzerinden sorgular.
  - Sekme `/sefer-listesi` ekranında kalmışsa ve arama formu kapalıysa, eklenti yalnızca o an ekranda açık olan sefer listesini okur.
- **Cloudflare / Güvenlik Doğrulaması:**
  - Herhangi bir sorguda Cloudflare Turnstile / doğrulama ekranı algılanırsa eklenti takibi otomatik olarak durdurur, ikon üzerinde `!` uyarısı gösterir ve (tanımlıysa) Telegram üzerinden bilgilendirir. Doğrulamayı tarayıcıda manuel tamamladıktan sonra takibi yeniden başlatabilirsiniz.

---

## 🔒 Gizlilik ve İzinler

Detaylı bilgi için [Gizlilik Politikası (PRIVACY_POLICY.md)](PRIVACY_POLICY.md) dosyasına göz atabilirsiniz.

| İzin | Kullanım Amacı |
| --- | --- |
| `storage` | Güzergâh, tarih, kontrol aralığı ve Telegram ayarlarını yalnızca yerel tarayıcıda (`chrome.storage.local`) saklamak |
| `alarms` | Seçilen 5 / 10 / 15 dakikalık periyotlarla kontrol tetiklemek |
| `tabs` | Açık olan `ebilet.tcddtasimacilik.gov.tr` sekmesini bulup Content Script ile haberleşmek |
| `https://ebilet.tcddtasimacilik.gov.tr/*` | Açık TCDD sekmesindeki sefer ve boş koltuk bilgisini DOM üzerinden okumak |
| `https://api.telegram.org/*` | Kullanıcının kendi tanımladığı Telegram botuna bildirim göndermek |

---

## 📁 Proje Yapısı

```text
tcdd-bilet-extension/
├── manifest.json                 # Chrome Extension Manifest V3
├── icons/                        # 16x16, 48x48, 128x128 eklenti ikonları
├── popup/
│   ├── popup.html                # Eklenti arayüzü
│   ├── popup.css                 # Stil dosyası
│   └── popup.js                  # Arayüz ve kullanıcı etkileşimleri
├── src/
│   ├── background.js             # MV3 Service Worker (chrome.alarms + mesajlaşma)
│   ├── content.js                # TCDD DOM okuyucu ve CAPTCHA durdurma koruması
│   ├── availabilityTracker.js    # Tekrarlı bildirim engelleyici ve vagon eşleştirici
│   └── telegramService.js        # Telegram Bot API mesaj gönderici
├── PRIVACY_POLICY.md             # Chrome Web Store Gizlilik Politikası
├── LICENSE                       # MIT Lisansı
└── README.md
```

---

## 📄 Lisans

Bu proje [MIT Lisansı](LICENSE) altında lisanslanmıştır.
