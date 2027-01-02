# Sedir masaüstü

Windows x64, macOS Apple Silicon ve macOS Intel için masaüstü istemcisi.
Kendi bilgisayarında oda açar. Bir VPS ya da Render servisi gerektirmez.

1. Uygulamada **Sunucuyu başlat** seçeneğini kullan.
2. Açılan pencerede adını yazıp oda oluştur ve mikrofon iznini ver.
3. **Davet et** ile oluşan geçici HTTPS bağlantısını gönder.
4. Arkadaşların bağlantıyı tarayıcıda açabilir veya masaüstünde **Bir odaya katıl**
   alanına yapıştırabilir. Her davette, adlarını sizin koyduğunuz üç oda vardır; kişi sınırı yoktur.

Sunucu ve ücretsiz Cloudflare Quick Tunnel, oda açan bilgisayarda çalışır.
Oda pencereni kapatsan da sunucu çalışır ve arkadaşların odada kalır; **Odama dön** ile
geri girersin. Sunucu, **Sunucuyu durdur** ile ya da ana pencere kapanınca durur.
Yeniden başlatınca yeni bağlantı oluşur. Cloudflare yeni adresi bazen dakikalar sonra yayınlar; Sedir bu sırada tüneli
açık tutup bekler ve adres hazır olunca odayı açar. Sunucuyu durdurup yeniden
başlatmak beklemeyi baştan başlatır.

## Güncelleme

Sedir açılınca ve sonra dört saatte bir yeni sürüme bakar. Windows'ta yeni sürüm
kendiliğinden iner; ana ekrandaki **Güncelle ve yeniden başlat** ile hemen, basmazsan
uygulamayı kapatınca kurulur. Mac'te de yeni sürüm iner ve aynı düğmeyle kurulur; bunun için
Sedir **Uygulamalar** klasöründe olmalıdır, yoksa indirme sayfası açılır. Mac güncellemeden
sonra mikrofon iznini yeniden sorabilir. Güncellemeler bu deponun son GitHub sürümünden gelir.

## Oda kontrolleri

- **Yayın başlat** düğmesiyle ekranını ya da bir pencereyi göster. Bir seferde
  bir katılımcı paylaşabilir. Windows uygulamasında bilgisayarın sesi de gider,
  odadaki konuşmalar yayına karışmaz. Mac uygulamasında yayın sessizdir. Yayın **Perde**'de görünür;
  **Tam ekran** düğmesi, çift tıklama veya F tuşu tam ekranı açar.
- Kullanıcı adını ana ekranda bir kez yaz; her odaya o adla girersin.
- Windows’ta **Yayın** düğmesi önizlemeli bir pencere açar. Ekranı ya da pencereyi seç, **Yayını başlat** de.
- Sohbette sağ tıkla kopyalayıp yapıştırabilirsin.
- **Ayarlar** ile 1080p ya da 4K, 30 fps, 60 fps ya da **Sınırsız** seçilir; yayın sürerken de
  değişir. Yayın sesi izleyende ayrıca kısılır. Her izleyiciye ayrı kopya gider:
  1080p 60 fps kişi başı 12 Mb/sn'ye, 4K 60 fps 40 Mb/sn'ye, 4K Sınırsız 60 Mb/sn'ye kadar yükleme
  hızı kullanır. Bağlantı yetmezse 60 fps ve Sınırsız'da çözünürlük, 30 fps'te kare hızı düşer.
  Oyun oynarken yükleme hattın doluyorsa 1080p seç.
- **Sıradakiler** bölümüne YouTube bağlantısı yapıştır. Video herkeste aynı anda
  çalar; oynatma, duraklatma ve konum ortaktır, ses seviyesi kişiseldir. Oynatma
  listeleri desteklenmez, sahibi gömmeyi kapatmış videolar yalnızca YouTube'da açılır.
- **Bende kapat** yayını, videoyu ya da ses dosyasını yalnızca sende kapatır; odadakiler
  devam eder. Aynı yerden yeniden açılır. Yeni bir yayın ya da dosya açık başlar.
- **Laf** yazılı sohbettir. Son 200 mesaj odada kalır, oda kapanınca silinir.
- **Minderler**'de kişiye basınca çıkan kaydırıcı sadece senin duyduğun seviyeyi değiştirir.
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

## Ses ve susturma

- **Ayarlar** içinde gürültü engelleme seçilir: Kapalı, Standart, Güçlü. Güçlü, klavye ve fan sesini
  [RNNoise](https://github.com/xiph/rnnoise) ile senin bilgisayarında ayıklar.
- **Bağıranların sesini kıs** açıkken yüksek sesler sende kısılır.
- **Mikrofon, giriş ve çıkış sesleri** kısa bildirimleri açar ya da kapatır.
- Kişinin adına basınca ses düzeyi, **Yalnızca bende sustur** ve **Herkes için sustur** çıkar.
  Herkes için susturulanı, kendisi dahil odadaki herkes yeniden açabilir.

## 101 Okey

Alttaki **101** düğmesi masayı kurar. Dört yer vardır; boş yerlere bot oturur.
Katlamalı ya da katlamasız, tekli ya da eşli, çanaklı ya da çanaksız ve 1–11 el seçilir. Oyundan çıkanın ya da 75 saniyede
oynamayanın yerine bot oynar; **Oyuna dön** ile yerini geri alır. Kurallar masada yazar.
