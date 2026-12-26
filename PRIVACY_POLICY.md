# Gizlilik Politikası (Privacy Policy) — TCDD Bilet Takip

**Son Güncelleme:** 26 Aralık 2026

**TCDD Bilet Takip** Chrome eklentisi kullanıcı gizliliğine tam saygı gösterir. Bu belge, eklentinin hangi verileri nasıl işlediğini açıklar.

## 1. Toplanan ve Saklanan Veriler

Eklenti, kullanıcı tarafından eklenti arayüzüne manuel olarak girilen şu yapılandırma verilerini **yalnızca kullanıcının kendi tarayıcısında** (`chrome.storage.local`) saklar:
- Kalkış ve varış istasyonu adları
- Seyahat tarihleri, yolcu sayısı ve seçilen vagon/koltuk tipleri
- Kontrol aralığı ve bildirim tercihleri
- Kullanıcının kendi oluşturduğu Telegram Bot Token ve Telegram Chat ID bilgileri

## 2. Veri Paylaşımı ve Üçüncü Taraflar

- Eklenti geliştiricisine veya herhangi bir üçüncü parti analiz, reklam ya da takip sunucusuna **hiçbir kişisel veri, tarama geçmişi veya kimlik bilgisi gönderilmez**.
- Eklenti yalnızca kullanıcının kendi girdiği **Telegram Bot Token** ve **Chat ID** bilgilerini kullanarak doğrudan resmi Telegram Bot API (`https://api.telegram.org/`) üzerinden kullanıcıya bilet bildirimi gönderir.
- Eklenti, kullanıcıların TCDD hesap bilgilerini, şifrelerini, T.C. kimlik numaralarını veya ödeme/kart bilgilerini **okumaz, saklamaz ve işlemez**.

## 3. İzinlerin Kullanım Amacı

- **`storage`:** Eklenti ayarlarını ve son kontrol durumunu yerel olarak saklamak.
- **`alarms`:** Kullanıcının belirlediği aralıklarla (5 / 10 / 15 dakika) kontrol zamanlaması yapmak.
- **`tabs`:** Açık olan `https://ebilet.tcddtasimacilik.gov.tr/` sekmesini tespit etmek.
- **Host İzinleri (`ebilet.tcddtasimacilik.gov.tr`, `api.telegram.org`):** Yalnızca açık TCDD sekmesindeki sefer/koltuk bilgisini okumak ve Telegram bildirimi göndermek.

## 4. Verilerin Silinmesi

Eklentiyi Chrome'dan kaldırdığınızda veya tarayıcı eklenti verilerini temizlediğinizde `chrome.storage.local` içindeki tüm ayarlarınız kalıcı olarak silinir.

## 5. İletişim

Gizlilik politikası ile ilgili sorularınız için projenin GitHub deposu üzerinden issue açabilirsiniz.
