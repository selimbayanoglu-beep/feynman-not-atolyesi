# Sunucu Kurulumu (VPS / Linux)

Bu sunucu, `dist/` arayüzünü servis eder ve PDF, notlar, `03 Notlarım`, soru kartları ve sınavları sunucudaki `data/` klasöründe saklar. Böylece Mac, iPad ve Android tarayıcılarından girdiğinde tüm verilerin otomatik olarak aynı yerden açılır ve eşitlenir.

## 1. Docker ile Kurulum (Önerilen)

```bash
git clone https://github.com/selimbayanoglu-beep/feynman-not-atolyesi.git
cd feynman-not-atolyesi
cp .env.example .env
nano .env   # APP_USER ve APP_PASSWORD değerlerini kendi bilgilerinle değiştir
docker compose up -d --build
```

Uygulama `http://<SUNUCU-IP>:3000` adresinde çalışmaya başlar. Verilerin `./data` klasöründe tutulur; güncelleme yaptığında silinmez:

```bash
git pull
docker compose up -d --build
```

## 2. Doğrudan Node.js ile Kurulum (Docker olmadan)

Node.js 20+ kuruluysa ek paket (`npm install`) gerekmez:

```bash
APP_USER=selim APP_PASSWORD='guclu-sifre' PORT=3000 node server/index.js
```

## 3. HTTPS (Alan Adı ile — iPad/Android için Önerilen)

Alan adın varsa (örn. `not.alanadin.com`), sunucuya **Caddy** kurarak tek satırda otomatik ücretsiz SSL (HTTPS) ekleyebilirsin:

`/etc/caddy/Caddyfile`:
```caddy
not.alanadin.com {
    reverse_proxy 127.0.0.1:3000
}
```

Ardından `systemctl reload caddy`. HTTPS açıldığında:
- iPad Safari: **Paylaş → Ana Ekrana Ekle**
- Android Chrome: **`⋮` → Uygulamayı yükle**
- `Yedekleme` içindeki SHA-256 doğrulama da sorunsuz çalışır.
