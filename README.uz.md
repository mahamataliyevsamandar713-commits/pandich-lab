<div align="center">

# 🐼 Pandich Lab

### Treyder uchun AI laboratoriya

Strategiyani so'z bilan tasvirlang — AI Pine Script® v6 kodini yozadi, uni jonli grafikda chizadi,<br>halol tekshiruv esa unda haqiqiy ustunlik bor-yo'qligini ko'rsatadi. Bepul, ochiq kod, o'z kompyuteringizda.

[![Release](https://img.shields.io/github/v/release/pandich93/pandich-lab?label=download&color=f0b429)](https://github.com/pandich93/pandich-lab/releases/latest)
[![Stars](https://img.shields.io/github/stars/pandich93/pandich-lab?style=flat&color=f0b429)](https://github.com/pandich93/pandich-lab/stargazers)
[![License](https://img.shields.io/badge/license-AGPL--3.0-26a69a)](LICENSE)
![Platforms](https://img.shields.io/badge/platform-Windows%20%7C%20macOS-555)

### [⬇ Windows uchun yuklab olish](https://github.com/pandich93/pandich-lab/releases/latest/download/PandichLab-Setup.exe) &nbsp;·&nbsp; [⬇ macOS uchun yuklab olish](https://github.com/pandich93/pandich-lab/releases/latest/download/PandichLab-mac.dmg)

[English](README.md) · [Русский](README.ru.md) · **O'zbekcha**

![Pandich Lab: Panda'dan indikator so'raysiz — u grafikda paydo bo'ladi; Desk'dagi pandalar strategiya bilan virtual hisobda savdo qiladi; yorug' mavzu](docs/img/demo_uz.gif)

<sub>Panda'ga bitta xabar → indikator grafikda → Desk'ning sakkiz pandasi strategiya bilan virtual hisobda savdo qiladi → yorug' mavzu. Ichki demo-ma'lumotlarda yozib olingan.</sub>

⭐ **Yoqdimi? Repozitoriyga yulduzcha qo'ying.** Boshqa treyderlar bepul vositalarni faqat shu orqali topadi.

</div>

## Bu nima

Pandich Lab — kompyuteringizda ishlaydigan dastur: chapda bo'limlar paneli, markazda jonli grafik, o'ngda **Panda** ismli AI yordamchi.

![Panda EMA 20/50 indikatorini yozib, XAUUSD grafigida ishga tushirdi](docs/img/chart_uz.jpg)

- **G'oyani so'z bilan tasvirlang.** Panda Pine Script v6 kodini yozadi, grafikda ishga tushiradi, xatolarni tuzatadi va natijani chizadi. Tayyor kodni TradingView'ga qo'yishingiz mumkin.
- **Strategiyani pul tavakkal qilishdan oldin halol tekshiring.** «Eng yaxshi parametrlar» emas, balki parametrlar to'rining barqaror hududi va uning o'rtachasi; urinishlar soniga tuzatish; tanlamadan tashqari walk-forward; Monte-Karlo; brokerning har bir shamdagi spredi. Natija — tushunarli xulosa.
- **Tadqiqot.** Panda bir nechta g'oyani ketma-ket tekshiradi, natijalar bitta jadvalda.
- **YouTube videodan strategiya.** Havolani qo'ying. Panda matn va asosiy kadrlarni o'qiydi, qoidalar kartasini yozadi (muallif nima degan, nimani taxmin qilish kerak bo'lgan), strategiyani grafikda chizadi va to'liq tekshiradi.
- **Desk — pandalar jamoasi.** Strategiya va bozorlar ro'yxatini bering: sakkizta agent-panda har bir signalni ketma-ket tekshiradi (Skaner, Tahlilchi, Kalendar, Yangiliklar, Risk-menejer, G'aznachi, Boshliq, Ijrochi). Savdoni AI emas, qoidalar qiladi. Virtual hisob, Telegram'ga signallar yoki **MT5 demo hisob** — real hisob rad etiladi.

![Desk: hisob raqamlari, sakkiz agent va piksel ofis](docs/img/desk_uz.jpg)

- **Backtestdan tashqari tekshiruvlar:** muallif misollari bilan solishtirish, boshqa simvol va taymfreymlarda ko'chiriluvchanlik, qayta chizish (repaint) tekshiruvi, qog'ozda forward-test.

Imkoniyatlar:

- **Grafik:** istalgan taymfreym (soniyalikdan 22m, 90m, 2D gacha), qorong'i va yorug' mavzu, 10 xil grafik turi, 38 ta chizish asbobi (hajm profili va VWAP ham), Market Profile.
- **Multi-grafik:** bir ekranda 8 tagacha grafik, sinxronlashtirish bilan.
- **Pine-muharrir:** kod yozish, xatolar, loglar, strategiya testeri, versiyalar tarixi.
- **Replay:** tarixni sham-shamlab qayta o'ynatish va qog'ozda savdo qilish.
- **Ro'yxat va alertlar, Watch:** narx alertlari va signallar Telegram'ga, oyna yopiq bo'lsa ham.
- **Tarix:** Panda bilan barcha chatlar va tekshiruv hisobotlari saqlanadi.
- **Kutubxona:** 24 ta tayyor indikator va strategiya, shablonlar, ekran maketlari.
- **Ma'lumotlar:** Binance (kripto) va, xohlasangiz, o'z MetaTrader 5 hisobingiz (faqat Windows).

## O'rnatish

1. Faylni yuklab oling: **Windows** — [PandichLab-Setup.exe](https://github.com/pandich93/pandich-lab/releases/latest/download/PandichLab-Setup.exe), **macOS** — [PandichLab-mac.dmg](https://github.com/pandich93/pandich-lab/releases/latest/download/PandichLab-mac.dmg).
2. Ishga tushiring.
   - **Windows** ogohlantirsa: **Подробнее / More info** → **Выполнить в любом случае / Run anyway**.
   - **macOS** bloklasa: System Settings → Privacy & Security → **Open Anyway**.
3. Birinchi ishga tushirishda **«Установить всё»** tugmasini bosing: dastur kerakli hamma narsani o'zi o'rnatadi (Windows: Claude Code, Git Bash, xohlasangiz Python + MetaTrader5; Mac: Claude Code). Keyin brauzerda Claude akkauntingizga kiring. Qisqa sayohat nima qayerdaligini ko'rsatadi va namuna strategiyani tekshirib ko'rishni taklif qiladi.

Yoki AI-agentingiz bo'lsa, [o'rnatish promptini](docs/AI_INSTALL.md) unga nusxalang — o'zi o'rnatib beradi.

## AI qanday ishlaydi

Panda sizning o'z **Claude** obunangiz (Pro/Max) yoki API kalitingiz orqali, kompyuteringizdagi Claude Code yordamida ishlaydi. Chatdan boshqa hamma narsa — grafiklar, kutubxona, strategiyalarni tekshirish — obunasiz va bepul ishlaydi. Claude strategiya yozadi va yangiliklarni o'qiydi, lekin savdo qarorini qabul qilmaydi. Pulingiz bilan savdo qilinmaydi: Desk faqat virtual hisobda, Telegram signallarida yoki MT5 demo hisobida ishlaydi, real hisobni MetaTrader ko'prigi rad etadi.

## Interfeys tili

Ruscha, O'zbekcha va English. Tilni birinchi ishga tushirishdagi sozlash ustasida yoki «Sozlamalar» → «Ilova» bo'limida tanlang. Panda interfeys tilida javob beradi.

## Ulanish bilan muammo bo'lsa

Chap paneldagi pastki **tishli g'ildirak** (Sozlamalar) tugmasini bosing: Claude Code (Panda), MetaTrader 5, Binance, internet va Telegram holati ko'rinadi. Har bir muammo uchun nima qilish kerakligi yozilgan va tuzatish tugmalari bor. Hal bo'lmasa, **«Скопировать диагностику»** tugmasini bosib, matnni dasturchiga yuboring.

## Ogohlantirish

Bu o'rganish va tahlil uchun vosita, **investitsiya maslahati emas**. Moliyaviy bozorlarda savdo qilish pul yo'qotish xavfi bilan bog'liq.


## Litsenziya

Pandich Lab **GNU AGPL v3.0** litsenziyasi ostida tarqatiladi — [LICENSE](LICENSE); uchinchi tomon komponentlari — [NOTICE](NOTICE). Mustaqil loyiha, TradingView, Anthropic va MetaQuotes bilan bog'liq emas. Batafsil — [inglizcha README](README.md#license).
