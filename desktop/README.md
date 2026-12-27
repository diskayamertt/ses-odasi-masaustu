# Sedir masaüstü

Windows x64, macOS Apple Silicon ve macOS Intel için masaüstü istemcisi.
Kendi bilgisayarında oda açar. Bir VPS ya da Render servisi gerektirmez.

1. Uygulamada **Sunucuyu başlat** seçeneğini kullan.
2. Açılan pencerede adını yazıp oda oluştur ve mikrofon iznini ver.
3. **Davet et** ile oluşan geçici HTTPS bağlantısını gönder.
4. Arkadaşların bağlantıyı tarayıcıda açabilir veya masaüstünde **Bir odaya katıl**
   alanına yapıştırabilir. Aynı odada en fazla altı kişi olabilir.

Sunucu ve ücretsiz Cloudflare Quick Tunnel, oda açan bilgisayarda çalışır.
Odanın host penceresi kapanınca tünel de kapanır. Yeniden başlatınca yeni bağlantı
oluşur.

## Oda kontrolleri

- **Yayın başlat** düğmesiyle ekranını ya da bir pencereyi göster. Bir seferde
  bir katılımcı paylaşabilir. Sistem sesi alınmaz. Yayın **Perde**'de görünür;
  **Tam ekran** düğmesi, çift tıklama veya F tuşu tam ekranı açar.
- **Sıradakiler** bölümüne YouTube bağlantısı yapıştır. Video herkeste aynı anda
  çalar; oynatma, duraklatma ve konum ortaktır, ses seviyesi kişiseldir. Oynatma
  listeleri desteklenmez, sahibi gömmeyi kapatmış videolar yalnızca YouTube'da açılır.
- **Laf** yazılı sohbettir. Son 200 mesaj odada kalır, oda kapanınca silinir.
- **Minderler**'de kişinin altındaki kaydırıcı sadece senin duyduğun seviyeyi değiştirir.
- **Ses dosyası çal** bölümünde paylaşma hakkın bulunan bir dosya seçip **Çal**
  düğmesine bas. Dosya sesi, mikrofon sesinden ayrı ayarlanır.

Tünel oda yönetimi için gereken HTTP trafiğini taşır. Ses WebRTC ile
tarayıcılar arasında aktarılır. Kısıtlı ağlarda ses bağlantısı için ayrıca TURN
gerekebilir. Quick Tunnel deneme ve küçük arkadaş grupları için tasarlanmıştır.

## Paketleme

GitHub deposundaki **Actions → Masaüstü paketleri → Run workflow** adımını
kullan. İş tamamlandığında **Artifacts** bölümünde Windows x64 kurucusu ve
iki ayrı macOS DMG bulunur. Paketler geliştirici sertifikasıyla imzalanmadığından
Windows SmartScreen veya macOS Gatekeeper onayı isteyebilir. Kurum politikası
izin vermiyorsa kurulum engellenebilir.

Yerelde Node.js ve npm ile `desktop` klasöründe `npm install` çalıştır.
Uygun mimaride resmi Cloudflare `cloudflared` aracını `desktop/tools` içine
`cloudflared.exe` veya `cloudflared` adıyla koy. `npm start` geliştirme
penceresini açar. Paketlemek için `npm run dist` çalıştır.
