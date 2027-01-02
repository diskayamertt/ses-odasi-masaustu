# Sedir

Her davette üç odası olan sesli sohbet: konuş, ekranını yayınla, YouTube videolarını birlikte izle, 101 Okey oyna, yaz.

Tarayıcıda denemek için `node server.mjs` çalıştırıp http://localhost:3000 adresini aç.
Masaüstü uygulaması için [desktop/README.md](desktop/README.md) dosyasına bak.
## Kalıcı oda

Masaüstü uygulamasının açtığı oda, onu açan bilgisayar kapanınca biter. Daveti hiç
değişmeyen bir oda için Sedir'i ücretsiz bir [Render](https://render.com) sunucusuna kur:

1. [Render'da kur](https://render.com/deploy?repo=https://github.com/diskayamertt/ses-odasi-masaustu)
   bağlantısını aç, ücretsiz hesap oluştur ve kurulumu onayla.
2. Kurulum bitince Render'ın verdiği `https://….onrender.com` adresini Sedir'de
   **Bir odaya katıl** alanına yapıştır ve **Oda aç** de.
3. **Davet et** ile bağlantıyı arkadaşlarına bir kez gönder. Uygulama odayı hatırlar;
   sonraki günlerde ana ekrandaki **Odaya gir** yeterlidir. Tarayıcıda da aynı bağlantı çalışır.

Oda 15 dakika boş kalınca sunucu uyur, sonraki ilk giriş yaklaşık bir dakika sürer.
Yazılı sohbet ve video sırası oda boşalınca silinir. Bağlantıyı bilen herkes girebilir.
`ROOM_SECRET` değeri değişirse eski davetler geçersiz olur. Ses ve görüntü sunucudan
geçmez, katılanlar arasında doğrudan aktarılır.

## Ses aygıtları ve çoklu ekran paylaşımı

Oda içindeki Ayarlar → Ses bölümünden mikrofonu ve desteklenen tarayıcılarda hoparlörü seçebilirsin. Tercih aynı site için saklanır. Gömülü harici oynatıcı sistem çıkışını kullanabilir.

Her katılımcı bir ekran yayınlayabilir. Küçük görüntüye basarak ana görüntüyü ve dinlediğin yayını değiştir. Konuşma sesleri devam eder. İzleyicinin “Bende kapat” seçimi tüm ekran yayınlarının kendisine iletimini keser.

Yayın sayısı için ek sınır yoktur. Doğrudan WebRTC bağlantılarında her yayıncı her izleyiciye ayrı akış gönderir. N kişide K yayın için en fazla K × (N − 1) görüntü akışı oluşur. Küçük önizlemeler de görüntü alır. Ağ veya işlemci zorlandığında yayın ayarlarından kare hızını düşürebilirsin.
