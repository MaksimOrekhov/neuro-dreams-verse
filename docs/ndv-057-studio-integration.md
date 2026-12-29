# NDV-057 · Интеграция Studio CLI для NS-071

Базы аудита — neuro-dreams-verse `0b58bbe1f5294cefd1c4a17f83ce9737231da59d` и NeuroStudio `271cf6b86552da48d94a250632193efd26b2b82e` (NS-068D). До NDV-057 сайт принимал Desktop Edition только локально. Этот документ относится к принимающей стороне. Перед пилотом зафиксировать **новый SHA main с NDV-057** через Git и запросить возможности именно у него. Публикация из NeuroStudio остаётся отдельной задачей [NS-071](https://github.com/MaksimOrekhov/NeuroStudio/issues/121).

## Запуск

В полной чистой копии сайта, Node 22.22.0, из `app` после `npm ci`. Одна команда принимает один JSON через stdin и печатает одну строку JSON. Передавать путь отдельным аргументом без shell. Для review с preview читать первую строку сразу и держать процесс до закрытия окна или истечения TTL.

```powershell
$workspace = 'D:\StudioPrivate\candidate'
'{"version":1,"operation":"capabilities"}' | node --experimental-strip-types scripts/studio.mjs
'{"version":1,"orientation":"desktop","desktopVersion":1,"operation":"capabilities"}' | node --experimental-strip-types scripts/studio.mjs
'{"version":1,"orientation":"desktop","desktopVersion":1,"operation":"status"}' | node --experimental-strip-types scripts/studio.mjs
'{"version":1,"orientation":"desktop","desktopVersion":1,"operation":"prepare"}' | node --experimental-strip-types scripts/studio.mjs $workspace
'{"version":1,"orientation":"desktop","desktopVersion":1,"operation":"review","preview":true}' | node --experimental-strip-types scripts/studio.mjs $workspace
'{"version":1,"orientation":"desktop","desktopVersion":1,"operation":"validate"}' | node --experimental-strip-types scripts/studio.mjs $workspace
'{"version":1,"orientation":"desktop","desktopVersion":1,"operation":"activate","base":"<40 hex>","approval":"APPROVE-<64 hex>"}' | node --experimental-strip-types scripts/studio.mjs $workspace
```

Первая команда нужна старому Mobile. Она по-прежнему возвращает NS-007 с ролями thumb, preview, download. Разбор Desktop отдельный. На старом сайте ошибка неизвестных полей, несовпадение версий, ориентации или отсутствие перечисленных операций блокируют только Desktop. Не пытаться отправить Desktop через Mobile. Ответ на вторую команду полностью определяет профиль.

```json
{"version":1,"ok":true,"data":{"orientation":"desktop","desktopVersion":1,"operations":["capabilities","status","prepare","review","validate","activate"],"format":"Desktop Edition v1","pngWidths":{"thumb":480,"preview":1280,"fullHd":1920,"qhd":2560,"uhd":3840},"optional":["uhd"],"methods":["original","lanczos3","RealESRGAN_x4plus_anime_6B-x4-lanczos3"],"provenance":"cleaned-qhd-v1","withdraw":false}}
```

## Вход и граница доверия

Абсолютный приватный каталог вне checkout, без ссылок. Только `edition.json` в UTF-8 и указанные в нём относительные файлы. Упаковка NS-068D подходит без selected.zip. Ничего из этой папки нельзя добавлять в Git напрямую. Полная закрытая схема с исполняемыми проверками — [Desktop Edition v1](../app/src/desktopContract.ts) и [публичный профиль](../app/scripts/desktop-public.mjs).

| Поле | Правило |
|---|---|
| version, orientation | 1, desktop. У каждой работы также desktop |
| release | id и slug в нижнем регистре с цифрами и дефисами, title, положительный cover из members, members в точном порядке works |
| works[] | id (положительное безопасное целое), slug, title, alt, content (character или scenery), orientation, thumb, preview, downloads. Допускаются focus, palette, protectedAreas согласно v1 |
| downloads | qhd и fullHd обязательны, uhd отсутствует целиком при отказе от 4K. Смешанные методы разрешены |
| Каждый файл | path, width, height, bytes, sha256 (64 строчных hex), format png, method. Все производные дополнительно содержат sourceSha256 очищенного qhd. Сам qhd без sourceSha256 |
| Геометрия и метод | thumb 480×270, preview 1280×720, fullHd 1920×1080 через lanczos3. qhd 2560×1440 original. uhd 3840×2160 через lanczos3 или RealESRGAN_x4plus_anime_6B-x4-lanczos3. Оба UHD обозначены upscaled |

Тексты — публичный английский, 1–300 символов по safeText. Служебные поля, промпты, параметры генерации, пути и приватные идентификаторы запрещены. Публичные пути строит сайт. Не включать комментарии даже в редакционные строки. Автоматический контроль распознаёт структурные нарушения и известные маркеры. Ручная проверка текста и видимого содержимого обязательна.

**Studio** проверяет права доступа и происхождение в Library, журнал подготовки производных и оригинал до и после очистки. Частные данные, исходный SHA-256 и свидетельство сравнения остаются в Studio. Канон v1 — один кадр 2560×1440, RGB8 или RGBA8, без поворота, масштабирования, цветового преобразования и автокоррекции. Декодировать оба PNG одинаковым декодером в порядке строк сверху вниз и слева направо, байты R,G,B,A без премультипликации и выравнивания, отсутствующая альфа равна 255. Сравнить размеры и все 14 745 600 байт, включая RGB при A=0. При неоднозначном цветовом профиле или ориентации остановить экспорт. Сохранить локально версию декодера, результат и хэши. При несовпадении хотя бы одного байта отказать.

**Сайт** считает очищенный PNG нативным оригиналом публичного каталога. Проверяет сигнатуру, IHDR, последовательность IDAT, IEND, CRC, границы и завершённость zlib, отсутствие лишних блоков и хвоста, декодирование, геометрию, формат, размер до 64 MiB на файл и SHA-256 каждого объекта. Сопоставляет sourceSha256 и проверяет грубые подмены производных по средней абсолютной разнице каналов RGB на 32×18 (порог 8). Это эвристика, способная ошибаться на близких изображениях. Без закрытых файлов сайт не удостоверяет исходные пиксели, историю генерации и применённую модель. Он проверяет утверждения пакета и привязывает проверенные байты к подтверждению.

## Назначение, подтверждение и ошибки

- status даёт orientation, desktopVersion, base (локальный HEAD), localOnly, revision, releases и catalogSha256. До первой публикации ревизия "0" виртуальная. Хэш вычисляется по UTF-8 JSON.stringify(snapshot, null, 2) с завершающим LF. Для публичной статики JSON компактный.
- prepare, review и validate независимо читают пакет и историю. В data возвращаются orientation, desktopVersion, base, reviewId, entry, catalogSha256, revision и paths относительно app. В review обязательный boolean preview. При true добавляется preview с url, release и expiresAt. URL с непредсказуемым префиксом работает только на loopback 10 минут. Маршрут выпуска — #/desktop, отдельной работы — #/desktop?view=SLUG. Новейшая коллекция идёт первой. В манифесте порядок сохранён. Moonlight показывает обложку в Hero и может отложить её повтор в сетке до шестой позиции.
- Резервирование детерминировано. Из SHA-256 публичного QHD первые 12 hex дают числовой id, первые 20 с префиксом desktop- дают slug. Идентификатор и slug выпуска — desktop- плюс первые 20 hex SHA-256 от компактного JSON отсортированного массива полных QHD-хэшей. Входные идентификаторы нужны только для порядка и обложки. История обеих ориентаций сохраняет резерв после снятия. Конфликт блокирует запись. Два параллельных prepare не расходуют номера.
- reviewId — SHA-256 UTF-8 JSON.stringify([1, {orientation:"desktop",desktopVersion:1}, base, SHA256(байты edition.json), catalogSha256, entry]). В entry входят назначения и реально проверенные длины и SHA-256. Даже переформатирование входного манифеста требует нового review. Сохранять одобренные base, reviewId, entry и хэши приватно. Не выдавать подтверждение автоматически по validate.
- activate принимает только точный base и APPROVE- с reviewId. Возвращает те же данные и state activated либо existing. Создаёт объекты media/<sha256>.png без перезаписи, затем атомарно заменяет app/desktop/catalog.json под общей блокировкой с Mobile. Нет Git push, публикации или сетевых операций. Повтор после потери ответа допустим с прежним запросом в прежнем checkout. После коммита заново сверить status и entry. При existing новый PR не нужен.

Пример отказа с ненулевым кодом процесса

```json
{"version":1,"ok":false,"error":{"code":"STALE_REVIEW","field":"approval","scene":null,"retryable":true,"remediation":"Review the changed Desktop package."}}
```

BUSY требует дождаться завершения процесса. При аварийном завершении исключить живой процесс, сохранить старую копию для диагностики и открыть новый чистый checkout. Частично записанные правильные объекты можно использовать при повторе той же активации. Чужие объекты и симлинки отклоняются. STALE_BASE и STALE_REVIEW требуют повторной сверки с актуальным main и нового подтверждения. FULL_HISTORY_REQUIRED требует полного клона. IDENTITY_CONFLICT, INVALID_EDITION, UNSAFE_METADATA, INVALID_MEDIA, HASH_MISMATCH, MISSING_FILE, UNSAFE_PNG, UNRELATED_DERIVATIVE требуют устранить причину в источнике. Никогда не перезаписывать конфликтующие объекты. Старый локальный desktop:import остаётся отдельным инструментом со своей областью доверия.

## Первый пилот и Live

1. Получить отдельное разрешение. Зафиксировать свежий origin/main из полного clone. Запустить discovery обеих ориентаций и status. Подготовить один небольшой выпуск и проверить локальный preview, обложку, порядок, Saved, разрешения, подписи и все скачанные файлы. Выполнить validate и сравнить со снимком review.
2. После явного подтверждения вновь сверить удалённый main и base, выполнить activate в отдельной ветке. Разрешить только дельту из paths с префиксом app/. Сравнить entry, каталог и фактические PNG. Один PR содержит один выпуск без кода и Mobile. При изменении main прекратить автоматическую отправку, получить новый checkout и повторить проверку. CLI знает локальный HEAD, за актуальность удалённого main отвечает Bridge.
3. Проверить успешные Gallery quality and Pages и Backend для точного HEAD и тестового merge с актуальной базой. Нужны route, static, chromium, firefox, webkit, visual, verify, в том числе шаг Check release-only changes against the merge base. Desktop проходит полную проверку галереи и профиль integration NDV-053 с PostgreSQL. Пропущенный deployment PR ожидаем. Сверить артефакт с одобренными файлами. Merge требует отдельного решения владельца.
4. Production Pages при разрешённом Desktop и наличии отслеживаемого каталога использует реальные издания вместо образцов. При выключенном флаге статический выпуск отсутствует. Не считать его Live. Для проверки API на отдельном стенде с явными локальными PG-переменными выполнить из server `npm run desktop:import -- --repository --verify`, затем `npm run desktop:import -- --repository --apply-local`. Используется существующая транзакция PostgreSQL, новых миграций нет. Pages и API представляют один снимок. API проверяется независимо по /api/v1/desktop/catalog, ETag и /api/v1/desktop/media/<sha>.png. Pages не выполняет запись в production PostgreSQL.
5. Live требует успешных push/main, verify, deploy и readback **для текущего SHA**, включая точный revision.json.revision, HTML и рабочие маршруты. Получить без кеша и редиректов desktop/catalog.json с корня URL Pages, проверить схему, revision и полное равенство записи одобренному entry, все URL, длины и SHA-256 файлов. Не искать Desktop в списке Mobile releases. Ещё раз запросить main. Если HEAD успел смениться, повторить весь readback на новом SHA и подтвердить сохранность той же записи. superseded, timeout, mismatch, недоступность и пропущенный job не означают Live. Потеря сетевого ответа требует сверки существующей ветки, PR, каталога и хэшей до повтора.

## Откат

Остановить последующие отправки. Отдельным проверяемым PR удалить одну целую запись из editions, увеличить десятичную revision на 1, удалить только файлы без ссылок. Сохранить пустой снимок при последнем снятии, согласовать отключение флага для пустого каталога. Не возвращать старый номер ревизии и не переиспользовать снятые ID. Проверить обе ориентации, кеш, отсутствие снятых ссылок и readback по новому main. Блокировки identity при повторной публикации требуют отдельного решения о восстановлении. Автоматический withdraw выключен. Для локальной БД проецировать проверенный более новый снимок транзакционно. При утечке учитывать, что обычное снятие не стирает историю Git и копии пользователей.
