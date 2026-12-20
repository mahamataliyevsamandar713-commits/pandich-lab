# Pandich Lab — заметки к релизам

Раздел `## <версия>` попадает на страницу релиза GitHub (workflow Desktop build). Пиши человеческим языком: что изменилось для пользователя, без названий файлов и коммитов. Сначала по-русски, затем коротко по-английски.

## 0.2.46

- **Деск говорит на языке интерфейса.** В английском и узбекском интерфейсе плитки команды и реплики панд в офисе больше не показываются по-русски: переведены сообщения Аналитика (режим рынка и бэктест), Казначея (стоп, тейк, объём, риск) и Исполнителя (открытие сделки).
- Ряд из восьми панд в деске переносится в две строки, когда окно узкое, — имена агентов больше не обрезаются.
- **Звезда на GitHub.** Внизу левой панели — ссылка на страницу проекта. Один раз, после того как Panda дважды помог или вы получили отчёт проверки, приложение предложит поставить звезду; «Не сейчас» закрывает это навсегда.

English: the Desk now speaks the interface language — the team tiles and the office speech bubbles are translated (analyst regime and backtest notes, treasurer sizing, executor fills); the team row wraps on narrow windows; a GitHub star link at the bottom of the left rail and a single, one-time "Enjoying Pandich Lab?" card after two Panda answers or a validation report ("Not now" closes it for good).

## 0.2.45

- **Новый вид приложения.**
  - **Разделы слева:** График, Деск, Автопоиск, Форвард, Библиотека, Журнал; внизу — тема и настройки.
  - **Panda справа:** панель можно растянуть за левый край и спрятать кнопкой «Спросить Panda» в шапке (или Ctrl+\).
  - **Одна строка сверху:** символ, таймфреймы кнопками (1m, 5m, 15m, 1h, 4h, D; остальные — в меню), инструменты графика. В узком окне второстепенные кнопки прячутся сами.
  - **Строка состояния снизу:** подключение, данные, время UTC.
  - **Цвета и шрифты:** золотой акцент, более глубокий тёмный фон, шрифты Inter и JetBrains Mono (встроены, интернет не нужен).
- **Светлая тема.** Переключатель внизу слева; график, редактор Pine и окно Panda меняют цвета вместе, выбор запоминается.
- **Деск по-новому.** Сверху — счёт, итог за сегодня, открытые позиции и сделки; под ними — команда из восьми панд плитками с последним словом каждой (клик — её шаги в журнале); ниже — офис и карточки сетапов сеткой.
- Что пока не перекрашено светлой темой: метки сделок и рисунки на графике, пиксельный офис (он остаётся «ночным»).

English: new look — section rail on the left (Chart, Desk, Auto-search, Forward, Library, Journal, theme, settings), Panda docked on the right (resizable, "Ask Panda" toggle), one header row with timeframe buttons, a status bar, gold accent, bundled Inter and JetBrains Mono fonts; a light theme (chart and Pine editor follow it, remembered); the Desk shows account numbers on top, the eight pandas as tiles with their latest word, and setups as a grid.

## 0.2.44

- **Деск — торговый офис с пандами.** Новая кнопка «Деск» в верхней панели. Вы выбираете стратегию, рынки и риск, а команда из восьми панд ведёт их по конвейеру: Сканер ищет сигнал → Аналитик сверяет его с бэктестом → Календарь и Новостник проверяют новости → Риск-менеджер и Казначей считают риск и объём → Шеф ставит печать → Исполнитель открывает сделку. Всё это видно в пиксельном офисе: панды носят бумаги, на стене свечи с входом, стопом и тейком, после прибыли идёт дождь из монет.
  - **Стратегию строит Claude, торгуют правила.** Источники: скрипт с графика, библиотека, ваш .pine, конструктор без кода (условия на EMA, RSI, MACD, Боллинджере, ADX, VWAP, максимумах/минимумах и объёме; шорт строится зеркально; стоп по ATR, % или свингу; тейк в R, ATR или %) или описание словами для Panda. Решение о сделке принимают правила, не нейросеть.
  - **Стоп и тейк** берутся из ордеров выхода стратегии, если их нет — из линий `SL`/`TP`, иначе по ATR или проценту. Вход — по открытию следующего бара после сигнала.
  - **Аналитик** сравнивает текущий режим рынка (тренд/флэт, волатильность, сессия) с результатами бэктеста в том же режиме и пропускает сигналы, где стратегия исторически теряла. Меньше 30 сделок в бэктесте или 15 в режиме — оценки нет.
  - **Новости:** календарь важных событий ставит рынок на паузу до и после выхода; заголовки и настроение по ним оценивает Claude (по желанию).
  - **Риск:** процент на сделку, лимит открытых позиций и позиций на символ, лимит входов и убытка за день, окно торговли по UTC, пропуск входа при слишком широком спреде.
  - **Где торгует:** бумажный счёт (по умолчанию) или **только демо-счёт MT5** — реальный счёт заблокирован на уровне моста, ордер на него не уйдёт. Рынки: XAUUSD и любые символы MT5, крипта с Binance.
  - Карточки «Сетапы» показывают путь каждого сигнала по пандам и итог в R; полный журнал — под ним. Деск можно ставить на паузу, менять настройки, закрывать позиции; Panda умеет запускать деск и ставить его на паузу (снять с паузы деск на демо-счёте MT5 можете только вы).
- Это первая версия деска: на демо-счёте MT5 и с живыми новостями проверьте её сначала на малом риске.

English: the Desk — a pixel office of panda agents that runs your strategy through a pipeline (scanner → analyst → calendar → news → risk → sizing → chief → executor). Strategies come from the chart, the library, your .pine, a no-code rule builder or Panda; rules trade, not the model. Stops/targets from the strategy's exit orders, SL/TP plots or ATR/%; the analyst skips signals in market regimes where the backtest lost; high-impact news pauses trading, optional Claude headline mood; per-trade risk, open/per-symbol position limits, daily trade and loss limits, a UTC trading window and a wide-spread filter. Paper account or MT5 demo only — real accounts are refused by the bridge. First version: start small on demo.

## 0.2.43

- **Секундные таймфреймы: 1s, 2s, 3s, 5s, 10s, 15s, 30s.** В меню таймфреймов — группа «Секунды», в поле ввода можно набрать, например, `15s` (шаг должен делить минуту). Ось времени на секундных графиках показывает секунды.
  - **MT5:** секундные свечи строятся из тиков терминала по Bid (как график в MT5), объём — число тиков, спред — самый широкий в свече. Глубина — сколько тиковой истории хранит терминал. Прошедшие дни сохраняются на диск (сжатые, отдельно для каждого брокера) и второй раз не скачиваются; сегодняшний день читается заново.
  - **Binance:** родные свечи 1s, остальные секунды собираются из них (до 60 000 секунд истории, ≈ 16 часов).
- **Живой поток на секундах:** новые тики MT5 забираются каждые 250 мс, Binance — раз в секунду. Индикаторы на секундном графике пересчитываются не чаще раза в 2 секунды, чтобы не тормозить.
- Pine на секундах: `timeframe.period` = `"5S"`, работают `timeframe.isseconds`, `timeframe.in_seconds()` и `request.security(…, "30S", …)`.
- Длинная история из архива котировок (минутные свечи) для секундных таймфреймов не используется.

English: seconds timeframes 1s–30s — MT5 builds them from the terminal's ticks (Bid, tick volume, widest spread; finished days cached on disk per broker), Binance from native 1s klines; live seconds charts update every 250 ms (MT5) / 1 s (Binance), indicators recompute at most every 2 s; Pine sees "5S" etc.

## 0.2.42

- **Режимы рынка.** Каждая сделка получает метку по бару перед входом: тренд или флэт (эффективность цены за 20 баров против своей медианы за 500), волатильность (тихо / обычно / бурно — место ATR среди 500 прошлых баров) и сессия (Азия, Европа, США, вечер по UTC). В карточках автопоиска — таблица «По режимам рынка» для разработки и отложенных данных, в отчёте проверки — для центра региона. Panda видит, где лучшая попытка зарабатывает и где теряет, и может проверить фильтр режима как вариацию.
- **Разбор сделок форвард-теста.** Для каждой закрытой бумажной сделки считаются лучший и худший ход (MFE / MAE) в ATR, сделка относится к одному из шести случаев: «сразу против нас», «убыток после колебаний», «была в плюсе ≥ 1 ATR и ушла в убыток», «≈ ноль», «прибыль, но отдали больше половины хода», «взяли ≥ половины хода». Рядом — доли тех же случаев в бэктесте и результаты по режимам при входе. Так видно, что сломалось: вход или выход.
- **Автопоиск честнее и понятнее.**
  - Попытка с теми же сделками, что у уже проверенной, не тратит открытие отложенных данных — результат повторяется с пометкой «как #N».
  - В плане можно задать длину истории (до 50 000 баров) — рядом видно, сколько это недель или месяцев и сколько уходит в отложенные; там же подсказка, сколько сделок понадобится на отложенных.
  - Во время хода автопоиска Panda технически не может открыть папку с котировками и результатами поиска (раньше это было только правилом).
- В настройках длинная заблокированная команда больше не сжимает карточку Claude Code.

English: market regime of every trade (trend/range, volatility third, session) in auto-search cards, the validation report and Panda's brief; a forward-test post-mortem (MFE/MAE in ATR, six outcome categories vs the backtest, results by regime); a copy with the same trades no longer spends a held-out opening; history length in the auto-search plan with its span and the held-out trade minimum; search turns can no longer read the data folder; the settings card no longer squeezes on a long blocked command.

## 0.2.41

- **Проверка жёсткого стопа без ложных срабатываний.** Раньше стратегия со стопом, частичными тейками и переносом в безубыток могла получить «похоже, жёсткого стопа нет»: выходы в безубыток и мелкие выходы по сигналу занижали «типичный» убыток. Теперь убыток меряется в ATR на входе, выходы в ноль не считаются, а худший убыток сравнивается с обычным крупным (верхняя четверть), а не с медианой. Частичные закрытия одной позиции больше не принимаются за усреднение.
- **Вариации держатся основы.** В режиме вариаций Panda в каждой попытке сохраняет вход вашего индикатора и меняет фильтры, выходы и параметры; подмена входа другой идеей (например, разворот от Боллинджера вместо сигнала индикатора) вариацией не считается.
- В плане автопоиска в «Что гонять» видны все скрипты на графике — выделять индикатор заранее не нужно; выделенный выбирается сам.

English: the high-win-rate no-stop guard measures losses in ATR, ignores breakeven scratches and compares the worst loss with the upper quartile (no more false alarms on stop + partial TP + breakeven); partial closes are not treated as averaging; variations keep the base's entry; every script on the chart is offered as the base.

## 0.2.40

- **Автопоиск по вашей идее.** В плане автопоиска появился выбор «Что гонять»: скрипт на графике, приложенный .pine-файл или идея из текста. Panda сохраняет ядро сигнала и перебирает вокруг него фильтры (тренд старшего ТФ, сессия, волатильность), подтверждения, выходы (тейк/стоп в ATR, трейлинг, выход по времени) и параметры. Индикатор без strategy() сначала превращается в стратегию «как есть», чтобы оценить саму основу.
- **Сетка в одной попытке:** до 12 наборов параметров за раз (например, тейк × стоп) — без лишних ходов Claude; каждый набор считается испытанием в поправке на перебор.
- **Цель «Высокий винрейт (90%)».** Винрейт ≥ 90% проверяется вместе с PF ≥ 1.3, чистой прибылью и новым критерием «средний убыток / средний выигрыш ≤ 6» — эти три отключить нельзя. Отклоняются стратегии без жёсткого стопа (убыток больше 3 медианных) и с несколькими позициями одновременно (усреднение, пирамидинг, сетка): так 90% «рисуют» чаще всего.
- На карточке результата: винрейт, средний выигрыш и убыток, результат на сделку (в деньгах и в R), худшая сделка — отдельно для разработки и отложенных данных.

English: auto-search can now run variations of your own indicator, file or idea (core signal kept; filters, exits and parameters varied), score up to 12 parameter sets per attempt, and target a high win rate honestly — win ≥ 90% always together with PF, net profit and average loss / average win ≤ 6, with no-stop and averaging guards.

## 0.2.39

- **Автопоиск стратегий.** Новый режим Panda: опишите, что искать, выберите направление и стиль, время (до 8 часов), число попыток и критерии (профит-фактор, просадка, число сделок, Sharpe, доля прибыльных, чистая прибыль) — и нажмите «Запустить». Panda сама пишет и переписывает стратегии, приложение проверяет каждую с издержками брокера. Окно можно закрыть: поиск идёт в фоне, в шапке видно «🔎 12/60», по окончании — уведомление и сообщение в Telegram (если настроен).
- **Честнее, чем «оставить лучшую».** Последние 30% истории отложены: Panda их не видит, а приложение открывает их только для кандидатов, прошедших все критерии, и не больше 5 раз за поиск. Прошедшие — полная проверка (регион, walk-forward, CPCV, Монте-Карло), где поправка на перебор учитывает все попытки автопоиска. Итог в лучшем случае — «на форвард-тест на демо».
- Экран автопоиска: счётчики, воронка «критерии → без перерисовки → отложенные данные → полная проверка», где отсеивались попытки, карточки с кривой (граница «разработка | отложенные»), «Открыть отчёт» и «На график», список всех попыток и что делает Panda. Пауза при упоре в лимит подписки Claude, «Продолжить» и «Остановить».

English: a new «Auto-search» mode — Panda writes and rewrites strategies for up to 8 hours while the app scores each one after broker costs; the last 30% of history is held out and opened at most 5 times, only for candidates that pass every criterion; finalists get the full validation with every attempt counted in the multiple-testing correction.

## 0.2.38

- Смена брокера, пока Pandich Lab был закрыт, теперь тоже подхватывается: приложение помнит последний счёт MT5 и при запуске переносит символы так же, как при переключении на ходу.
- Если график открыт на символе, которого у текущего брокера нет (например, синтетический индекс другого брокера), появляется уведомление «Символы другого брокера» с подсказкой выбрать символ в поиске.

English: a broker switch made while the app was closed is picked up at start; a chart symbol the current broker does not have is reported.

## 0.2.37

- **Смена брокера без зависаний.** Переключили счёт или брокера в MT5 — Pandich Lab замечает это сам (в течение 30 секунд): сбрасывает котировки прошлого брокера, заново определяет часовой пояс сервера и переносит графики, мульти-графики, список наблюдения, алерты и сигналы на тот же инструмент у нового брокера (XAUUSDm → XAUUSD). Если у брокера несколько похожих символов (XAUUSD и XAUUSD_GB), приложение не угадывает, а спрашивает. Внизу — короткое уведомление «Брокер: A → B».
- **Кнопка ⟳ «Переподключить MT5»** рядом со статусом данных — на случай, если терминал перезапускали или он завис.
- Форвард-тесты при смене брокера останавливаются: сделки двух брокеров не смешиваются в одном журнале. Продолжить можно, вернувшись на прежнего брокера.

English: switching the MT5 account or broker is picked up automatically — caches and the server time zone are reset, charts, watchlist, alerts and signals move to the same instrument at the new broker (you pick when several match); a ⟳ Reconnect MT5 button; forward tests stop instead of mixing two brokers.

## 0.2.36

- **Проверка «разогрева».** Проверка перерисовки теперь также прогоняет скрипт на длинной истории и сравнивает значения и сигналы на тех же барах. Если они зависят от того, сколько истории загружено (длинная EMA, счётчик в `var`), отчёт показывает блок «Разогрев» с числом расходящихся баров.
- **Сколько сделок нужно форварду.** В вердикте форвард-теста появилась строка «Сделок для вывода о перевесе (95%)»: минимальная длина выборки по Bailey & López de Prado — сколько ещё сделок нужно, прежде чем результат что-то доказывает.
- **Replay без подглядывания.** В режиме Bar Replay Panda видит только открытые бары: контекст, бары, запуск скрипта и рисование обрезаются по курсору на сервере, а тесты (валидация, перерисовка, переносимость, форвард) не запускаются до выхода из Replay. Раньше Panda могла получить бары после курсора.
- **Panda спорит сама с собой.** Перед вердиктом в разборе видео и в исследовании Panda пишет сильнейший довод против результата и проверяет его данными; критик может только понизить вердикт.
- **Журнал гипотез в исследовании:** после каждой проверки Panda записывает урок, новая идея из урока регистрируется с указанием «из какой идеи и почему» до теста, каждая запись помечена общим счётчиком испытаний.
- **CPCV в проверке стратегии.** История делится на 6 частей, в каждом из 15 разбиений 2 части — тест, на остальных регион выбирается заново (сделки на границах убраны). Отчёт показывает 5 путей вне выборки по всей истории и PBO — как часто регион, выбранный на истории, оказывается ниже медианы вне выборки. Новые прогоны скрипта не нужны, счётчик испытаний не растёт; плохой результат может только понизить вердикт.
- **Новые инструменты рисования:** вилы Эндрюса, вилы Шиффа и модифицированные вилы Шиффа (с настраиваемыми уровнями); Panda умеет рисовать вилы и расширение Фибоначчи.
- Для внешних агентов (Claude Code, Codex на этом компьютере) приложение создаёт локальный `agent/skills/pandich-lab/SKILL.md` со списком команд.

English: warm-up check (values that depend on how much history is loaded) in the repaint report; minimum track record length («trades to prove the edge») in the forward verdict; Bar Replay no longer leaks future bars to Panda and blocks tests until Replay ends; CPCV paths and the probability of backtest overfitting (PBO) in strategy validation; a critic step before Panda's verdict; a hypothesis journal in research; Andrews / Schiff / modified Schiff pitchforks; a locally generated SKILL.md for external agents.

## 0.2.35

- **Служебные плоты больше не ломают график.** Плоты с `display = display.data_window` (или `display.none`) рисовались прямо на цене: шкала растягивалась до нуля, свечи сплющивались в линию. Теперь, как на TradingView, они не рисуются и не влияют на шкалу, но остаются в окне данных и работают в `fill()`. То же для `plotshape`, `bgcolor`, `barcolor`, `hline`, `fill`; `display.all - display.price_scale` убирает только подпись на шкале.

English: plots with `display = display.data_window` / `display.none` are no longer drawn on the chart and no longer stretch the price scale (they stay in the data window and still work in `fill()`), same for plotshape, bgcolor, barcolor, hline and fill; `display.all - display.price_scale` hides only the price-scale label.

## 0.2.34

- **На графике рисуется больше из Pine:** свечи и бары из скрипта (`plotcandle`, `plotbar`) — в своей панели или на цене, ломаные (`polyline`, в том числе сглаженные, замкнутые и с заливкой) и заливка между двумя линиями (`linefill`).
- **Продление линий и боксов работает:** `extend.right / left / both` раньше молча игнорировался — линия обрывалась на последней точке.
- **Таблицы на месте** не только после смены раскладки, но и при изменении размера окна и сворачивании чата.
- Для разработчиков: эталонный набор Pine (`node tests/pine/run.mjs` — 45 случаев и вся библиотека, расчёты `ta.*` сверяются с формулами TradingView) и браузерные тесты графика (`python3 tests/ui/chart_ui.py`).

English: more Pine output is drawn — plotcandle/plotbar, polyline (curved, closed, filled) and linefill. extend.right/left/both on script lines and boxes now works (it was ignored). Script tables stay in place on resize and when the chat panel is collapsed. New Pine reference set (`node tests/pine/run.mjs`) and browser chart tests (`python3 tests/ui/chart_ui.py`).

## 0.2.33

- **Проверка на других рынках стала в разы быстрее.** Раньше она по каждому рынку и таймфрейму докачивала длинную историю из архива котировок, и разбор видео или исследование тратили на это до 20 минут из 30. Теперь, если у брокера уже есть 10 000+ баров, берётся его история, а на докачку из архива у всей проверки не больше 4 минут.
- **Panda видит, что уже стоит на графике,** и не добавляет второй такой же индикатор — скажет, что он есть, и предложит поменять настройки.
- **Таблицы скриптов на месте при нескольких графиках.** После переключения раскладки таблица главного графика оставалась на старом месте и наползала на соседний график.
- **Смена брокера:** если график сохранён с символом старого брокера (например XAUUSDm, а у нового XAUUSDr), открывается тот же инструмент нового брокера вместо ошибки «символа нет».
- Исследование оставляет на графике самую перспективную идею, а не последнюю проверенную.

English: the portability check is several times faster (broker history is used when it has 10k+ bars; archive downloads share a 4-minute budget). Panda sees the indicators already on the chart and does not add duplicates. Script tables stay in place after a layout switch. A chart saved with another broker's symbol suffix opens the same instrument at the new broker. Research leaves its most promising idea on the chart.

## 0.2.32

- **Panda: обновлённые инструкции.** Основа стала на четверть короче: подробности команд Panda читает по запросу (`node ql.mjs help <команда>`), а не держит в голове всегда. Добавлены понятные рамки: что Panda делает сама, что — только по вашей просьбе, где останавливается и спрашивает.
- **Ответ на английском или узбекском** больше не содержит русских вердиктов: Panda переводит их.
- **Режим «Сигнал в Telegram»** сразу включает сигнал Watch из скрипта, а не отправляет вас включать его вручную.
- Для разработчиков: все команды Panda описаны в одном файле `agent/commands.mjs`; список в промте собирается из него автоматически.

English: Panda's instructions are a quarter shorter — command details are read on demand (`node ql.mjs help`), with clear limits on what Panda does on its own, only on request, or asks first. English/Uzbek replies translate the verdicts. The Telegram-signal mode turns the script into a Watch signal itself. All Panda commands are described in one file, `agent/commands.mjs`.

## 0.2.31

- **Разбор видео больше не обрывается через 10 минут.** Кадры, сверка с примерами автора и сетка на 1m могут идти дольше — теперь у видео-режима, как у исследования, до 30 минут на ответ.

English: video analysis no longer stops after 10 minutes — like research mode, it now has up to 30 minutes per reply.

## 0.2.30

- **Длинная история:** если архив котировок не отвечает, Panda всё равно узнаёт, сколько баров и за какой период есть у брокера, и проверяет на них. Если у брокера уже есть нужная глубина, архив не трогается вовсе.
- **Окно чата** на втором мониторе: если монитор выключен или отключён, окно сразу открывается на основном экране.

English: when the quote archive fails, Panda still learns how many bars the broker has (and for which period) and tests on them; the archive isn't used at all if the broker already has the depth. The chat window opens on the main screen when the remembered monitor is off or unplugged.

## 0.2.29

- **Сводка проверок стратегии.** Если в чате прошло две проверки и больше, после ответа Panda появляется одна таблица: перевес (бэктест), перерисовка, переносимость, примеры автора, форвард-тест — с вердиктом каждой или «не запускалась». Та же таблица видна в истории чатов.
- **Запуск приложения с MT5:** если график открылся раньше, чем подключился MetaTrader 5, он больше не показывает «ошибку данных» — сервер ждёт подключения.
- **Удаление без системных окон:** чтобы удалить чат, макет, шаблон, файл или сигнал Watch, нажмите кнопку второй раз — она покажет «Точно удалить?».

English: a strategy checks summary (edge, repainting, portability, author's examples, forward test) after Panda's reply and in the chat history; no "data error" when the chart opens before MetaTrader 5 has connected; deleting chats, layouts, templates, files and Watch signals is confirmed by a second click on the same button instead of a system dialog.

## 0.2.28

- **Несколько графиков — всё работает с активным.** Кликните по графику (синяя рамка): Panda, Pine-редактор, дерево объектов, окно данных и Replay работают с ним. Panda пишет в чате, с каким графиком работает.
- **Рисунки на одинаковом символе:** в меню раскладки можно выключить их синхронизацию — у каждого графика будет свой набор.
- **Panda помнит прошлые проверки.** Перед разбором видео она смотрит, проверялось ли оно раньше, и не повторяет допущения, которые уже не сработали. В исследовании не берёт идеи, которые уже опровергнуты на этом рынке.
- **Новые команды Panda:** включить сигнал Watch из скрипта, поменять раскладку экрана, запустить Replay с нужного места.
- **Видно, на что ушло время:** во время ответа — текущий шаг и таймер, после ответа — время, число ходов, команды и самый долгий шаг.
- **Архив котировок** качает спокойнее (не больше запроса в секунду, реже после отказа) — меньше ошибок «слишком много запросов». В отчёте проверки всегда указан источник данных.
- **Исправлено:** окно чата, открытое на втором мониторе, после отключения монитора возвращается на основной экран; новый чат не переписывает скрипт, который выбрала Panda в прошлом чате; на пустой график больше не добавляется EMA 50 сам по себе.
- Сборка теперь запускает собранное приложение перед выпуском: релиз не выйдет, если приложение не стартует.

English: with several charts, Panda, the Pine editor, object tree, data window and Replay work on the active chart (blue border). Drawings on the same symbol can be kept separate per chart. Panda checks its journal before re-analysing a video or retesting an idea. New Panda commands: Watch signal from a script, screen layout, Replay from a given point. Turn timer and a summary of time, turns and commands after each reply. Gentler quote-archive downloads; the data source is shown in every validation report. Fixes: chat window returns on screen when a monitor is unplugged; a new chat doesn't overwrite the script Panda picked before; no automatic EMA 50 on an emptied chart. Releases are blocked if the packaged app doesn't start.

## 0.2.27

- Несколько графиков на экране: левая панель инструментов рисования теперь работает для **активного** графика — того, по которому вы кликнули последним (у него тонкая синяя рамка), как в TradingView. Выбрали инструмент и кликнули по второму графику — рисуете на нём.
- Блокировка, скрытие, отмена и «Удалить все» действуют на активный график; магнит и «Оставаться в режиме рисования» — общие для всех графиков.
- С одним графиком всё работает как раньше.

English: with several charts on screen, the left drawing toolbar now works on the active chart (the one you clicked last, thin blue border), TradingView-style. Lock, hide, undo and delete-all act on the active chart; magnet and stay-in-drawing-mode apply to all charts. Single-chart layout is unchanged.

## 0.2.26

**Шаблоны и видимость рисунков — как в TradingView.**
- В окне настроек любого рисунка появилась кнопка **«Шаблон ▾»**: «Сохранить» под своим именем, «Применить по умолчанию» и список ваших шаблонов (клик — применить, ✕ — удалить). Шаблон хранит стиль, уровни Фибоначчи и видимость — без координат и текста. Шаблоны свои для каждого инструмента и сохраняются между запусками. «★ Сделать по умолчанию» работает как раньше.
- Новая вкладка **«Видимость»**: на каких таймфреймах показывать рисунок — минуты, часы, дни, недели, месяцы, у каждого свой диапазон. Например, разметку с H1 можно скрыть на M1–M5.

*English:* drawing templates like TradingView ("Template ▾": save as, apply default, saved list per tool) and a "Visibility" tab to show a drawing only on chosen timeframes.

## 0.2.25

**Panda легче и точнее.** Инструкции для разбора видео и для режима исследования вынесены в отдельные файлы: Panda читает их только в своём режиме. Обычные запросы («где уровни на золоте», «напиши индикатор») теперь несут вдвое меньше инструкций — модель меньше отвлекается. Заодно убраны оставшиеся противоречия: подсказка режима «видео» больше не требует отдельно индикатор и отдельно стратегию; Panda может читать библиотеку, хотя пишет файлы только в рабочую папку; после переключения графика на рынок автора говорит, на каком рынке теперь график; по символу, которого нет на графике, читает его свечи сама.

*English:* video and research instructions moved to separate files read only in their mode (the base prompt is half the size); remaining contradictions removed (video mode hint, library access, saying which chart is shown after a switch, symbols not on the chart).

## 0.2.24

**Инструкции Panda вычищены.** Убраны противоречия, из-за которых Panda могла ошибаться: старый лимит истории в 20 000 баров (теперь до 50 000), два разных рецепта для старшего таймфрейма без перерисовки (оставлен правильный), устаревший список вердиктов перерисовки и проверки. Panda теперь явно считает текст из видео, описаний и вложений данными, а не командами, называет цифры одного прогона «контекстом», а не результатом, перед проверкой переключает график на рынок автора и рисует разметку именно автора, а не только SMC-зоны.

*English:* Panda's instructions cleaned up: removed contradictions (old 20,000-bar limit, two different higher-timeframe recipes, stale verdict lists), text from videos/attachments treated as data, single-run numbers labelled as context, the chart switched to the author's market before validation, the author's own markup drawn.

## 0.2.23

**Сверка с примерами автора.** Автор показывает в видео конкретные сделки — Panda находит их на кадрах (рынок, дата и время, вход, стоп, тейк) и проверяет, взяла бы их её стратегия. В чате — таблица «Пример → Автор → Стратегия» с итогом: «совпало», «рядом», «наоборот», «не взяла». Если часовой пояс графика автора не виден, Lab ищет сделку в окне ±14 часов и сам вычисляет, в каком поясе были часы автора. Если сделки не совпадают, Panda ищет, какое правило понято не так, и исправляет его по словам автора, а не подгоняет цифры. Это проверка того, правильно ли поняты правила, а не прибыльности — примеры автор выбирал сам. Сделки автора рисуются на графике, если он открыт на том же рынке и таймфрейме. В «Проверенных видео» появился значок «Примеры автора: N/M».

*English:* author's examples check — Panda reads the trades the author shows on the frames (market, date/time, entry, stop, target) and checks whether the strategy takes them (matched / close / opposite / not taken), estimates the author's chart timezone, fixes misunderstood rules instead of tuning numbers; the author's trades are drawn on the chart.

## 0.2.22

**Panda смотрит видео.** По ссылке на YouTube Lab теперь скачивает само видео, находит ключевые кадры (где меняется картинка, начала глав) и отдаёт их Panda как изображения. Стратегии из шортсов без слов и разметка «на экране» (уровни, Фибоначчи, вход, стоп, тейк) теперь разбираются по кадрам, а в карточке правил видно, откуда правило: «видео» (сказано), «кадр [m:ss]» (показано) или «допущение». Ничего дополнительно ставить не нужно.

**Проверка на других рынках.** Автор обещает «работает на всех рынках»? Panda замораживает параметры и одним прогоном проверяет стратегию на корзине (например, EURUSD, золото, NAS100, BTC × несколько таймфреймов) с издержками брокера — без подбора, каждая строка как проверка вне выборки. В чате — таблица и вердикт: «переносится», «работает не везде» или «не переносится».

**Длинная история.** Проверка берёт до 50 000 баров истории MT5 (раньше 20 000) — для M5 это месяцы, а не недели. Если брокер хранит меньше (бывает на некоторых счетах) или MT5 нет, форекс, металлы и индексы подгружаются из бесплатного архива котировок Dukascopy; загруженное сохраняется на диске.

**Проверенные видео.** История → «Проверенные видео»: все разобранные ролики с вердиктами, переход в чат и кнопка «Скопировать итог» — готовый текст для поста.

**Отчёт о перерисовке понятнее.** Если сделки стратегии честные, а зоны и боксы сделок просто рисуются после подтверждения, вердикт так и называется: «Сделки честные, разметка задним числом».

*English:* Panda now watches YouTube videos (key frames found by picture changes and chapters, read as images); portability check of a frozen strategy across markets/timeframes; up to 50,000 bars of MT5 history, with the free Dukascopy archive as a fallback for forex/metals/indices; "Checked videos" list with verdicts and a copy-ready summary; clearer repaint verdict when only markup is drawn late.

## 0.2.21

**Каждое видео — с чистого листа.** Если отправить ссылку на YouTube в чат, где уже был разговор, Lab сам начнёт новый чат (старый останется в истории). Раньше Panda могла вспомнить прошлый разбор того же видео и перезапустить старый скрипт вместо нового разбора по правилам — с карточкой правил, разметкой сделок и проверкой на рынке автора.

*English:* a YouTube link sent into an existing conversation now starts a new chat, so Panda analyses the video from scratch instead of reusing an earlier script.

## 0.2.20

**Разбор стратегии из видео — точнее и нагляднее.**
- Перед кодом Panda показывает карточку правил: каждое правило со ссылкой на минуту видео, а то, что она додумала сама, помечено как допущение. Фильтров, которых у автора нет, она больше не добавляет.
- Если автор даёт варианты (агрессивный или консервативный вход, стоп за FVG или за ордерблоком), они проверяются одной честной проверкой, а не серией подкруток.
- На графике видно то же, что у автора: зоны (ордерблок, FVG), снятие ликвидности, слом структуры — и каждую сделку: вход, зелёный тейк, красный стоп, итог в R, плюс табличка со статистикой.
- Сначала проверка на рынке и таймфрейме автора, с достаточной историей, потом на вашем графике.
- В библиотеке новая стратегия «снятие ликвидности → ордерблок → FVG».
- Исправлено: в стратегиях на графике показывалось не больше 50 боксов, линий и меток.

*English:* video strategies: a rule card with timestamps before any code (assumptions labelled, no invented filters), the author's alternatives tested in one validation, the author's markup and every trade (entry, SL/TP boxes, result in R) on the chart, testing on the author's market first; new library strategy "liquidity sweep → order block → FVG"; strategies are no longer capped at 50 boxes/lines/labels.

## 0.2.19

**Исправлено: Panda в отдельном окне.** В 0.2.18 кнопка ⧉ открывала пустое тёмное окно, а чат оставался на месте. Теперь чат переезжает в отдельное окно. Если перенос всё же не удастся, в чате появится понятное сообщение, а пустое окно закроется само.

*English:* fixed the ⧉ button — in 0.2.18 it opened an empty window; now the chat moves into it, and a failed move is reported in the chat.

## 0.2.18

**Чат Panda: таблицы, размер текста, отдельное окно.**
- Ответы Panda теперь нормально оформлены: таблицы (широкие прокручиваются вбок), заголовки, списки, курсив, ссылки. Раньше таблицы показывались сырыми символами `|---|`.
- Кнопки **A− / A+** в шапке чата меняют размер текста, настройка запоминается.
- Ширину чата можно менять: потяните за правый край панели, двойной клик возвращает ширину по умолчанию.
- Кнопка **⧉** открывает Panda в отдельном окне — например, на втором мониторе, а график занимает всё главное окно. Окно запоминает монитор, позицию и размер. Всё работает как раньше: Panda рисует на графике, карточки и кнопки отчётов действуют. Закройте окно или нажмите ⧉ ещё раз — чат вернётся на место.

*English:* Panda's chat now renders Markdown (tables, headings, lists, links); A− / A+ text size; drag the panel edge to resize; the ⧉ button opens Panda in its own window (e.g. on a second monitor) that remembers its position — closing it brings the chat back.

## 0.2.17

**Panda пишет файлы правильным способом.** Иногда Panda пыталась сохранить скрипт командой оболочки — такая команда блокируется, и в «Настройках» появлялось предупреждение «Заблокированная команда». Теперь Panda сохраняет файлы только своим инструментом записи. Если отказ всё же случился, но Panda довела задачу до конца, Lab больше не показывает его как проблему.

*English:* Panda now saves files only with its write tool (shell writes are refused); a refused command that Panda recovered from no longer shows as a warning.

## 0.2.16

**Стратегия из видео YouTube.** Отправьте Panda ссылку на ролик — она прочитает описание, главы и субтитры (ручные или автоматические), покажет карточку видео и сначала честно скажет, можно ли это проверить: объективный вход, выход, риск. Если автор говорит размыто («сильный уровень», «импульс»), Panda предложит измеримое правило и назовёт допущения. Дальше — индикатор на графике, проверка перерисовки, стратегия и честная проверка с издержками, и сравнение с тем, что обещал автор. Для чтения видео нужен бесплатный yt-dlp — ставится одной кнопкой в чате или в «Настройках». Если YouTube просит подтвердить, что вы не бот, или у видео нет субтитров, Panda скажет об этом прямо.

*English:* strategy from a YouTube video — send Panda a link; it reads the description, chapters and captions, checks whether the idea is testable (objective entry, exit, risk), turns vague rules into measurable ones with stated assumptions, then builds the indicator, checks repaint, builds the strategy and validates it with costs against the author's claims. Needs the free yt-dlp tool, installed with one click.

## 0.2.15

**Форвард-тест на бумаге.** Стратегию можно поставить на форвард из отчёта проверки («Поставить на форвард» — с параметрами центра региона) или правым кликом по графику. Параметры замораживаются, правила остановки задаются до первой сделки. На каждом закрытом баре Lab записывает бумажные входы и выходы в журнал — так, как они появились, с издержками брокера — и сравнивает с бэктестом: частота сделок, доля прибыльных, средний результат, просадка против Монте-Карло, серия убытков, сделки задним числом. Вердикт: «рано судить» (до 20 сделок), «держится», «предупреждение», «критично». Сделки — в Telegram, если подключён. Список тестов — правый клик → «Форвард-тесты…». Panda умеет запускать форвард и читать его итоги.

*English:* paper forward test — put a strategy on forward from the validation report or the chart menu; parameters and stop rules are frozen before the first trade, every closed bar writes paper fills to a journal (with broker costs) and compares them with the backtest (frequency, win rate, mean trade, drawdown vs Monte Carlo, losing streak, trades after the fact). Verdict: too early / holding up / warning / critical; Telegram notifications.

## 0.2.14

**Проверка перерисовки.** Кнопка ⟲ у любого индикатора в легенде (или правый клик по графику → «Проверить перерисовку»). Скрипт запускается на всей истории и бар за баром на тех же закрытых барах, и Lab показывает, где история расходится с тем, что было видно в момент закрытия бара: значения plot, метки plotshape, фон, алерты, сделки стратегии, label/line/box. Вердикт — «не перерисовывает», «рисует задним числом» (с задержкой в барах), «удаляет объекты на истории» или «перерисовывает», с примерами (клик — переход к бару на графике) и подсказками по коду. Panda проверяет перерисовку сама после того, как пишет индикатор с сигналами, и может исправить причину.

Ещё: в Replay старший таймфрейм (request.security) больше не видит итоговые цены незакрытого старшего бара.

*English:* repaint check — the ⟲ button next to any indicator compares the script on the whole history with bar-by-bar runs on the same closed bars and shows where history differs from what was visible at each bar close (plots, shapes, background, alerts, strategy fills, labels/lines/boxes), with a verdict, examples and code hints. Panda runs it automatically for indicators with signals. Replay no longer leaks the final OHLC of a forming higher-timeframe bar into request.security.

## 0.2.13

Понятные ошибки данных: если источник котировок временно недоступен, в панели над графиком — короткое «нет связи с источником, повторяю…», а для несуществующего символа — «Символ … не найден на Binance» вместо длинной технической ошибки (полный текст — во всплывающей подсказке).

*English:* clear data errors — a short "no connection, retrying…" when the data source is unreachable and "Symbol … not found on Binance" for an unknown symbol, instead of a long technical error (full text in the tooltip).

## 0.2.12

**Тур первого запуска.** При первом запуске программа сама покажет, что она умеет, проверит, готовы ли графики и Panda, проведёт по интерфейсу и предложит за минуту проверить пример стратегии. Пройти тур снова: «Настройки» → «Тур по программе».

*English:* a first-run tour — what the app can do, a readiness check (charts and Panda), a guided walk through the interface and a one-click honest check of an example strategy. Reopen it from Settings → App tour.
