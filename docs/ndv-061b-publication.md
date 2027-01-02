# NDV-061B · Публикация Desktop Edition v2

Для очереди NeuroStudio. Базовые правила запуска и обработки ошибок — [NDV-057](ndv-057-studio-integration.md). Формат пакета и проверка происхождения — [NDV-061](ndv-061-premium-qhd.md). Mobile и выпуски только с Native сохраняют прежние версии. В v2 хотя бы одна работа Premium, остальные могут быть Native.

## Обнаружение режима

Использовать чистую полную копию сайта на целевом коммите. В окружении только дочернего CLI установить `NDV_DESKTOP_PREMIUM_PUBLISH=1`, убрать `NDV_DESKTOP_PREMIUM_DRY_RUN`. Для каждой операции передавать `mode:"publish"`. Если оба флага равны 1, возможен только прежний пробный режим без mode. Без флагов запись v2 выключена.

Из app запускать `node --experimental-strip-types scripts/studio.mjs`. Каждая строка ниже — отдельный запрос через stdin. Для четырёх последних операций передавать абсолютный путь к отдельной папке вне репозитория аргументом. В ней только edition.json и перечисленные PNG, без ссылок, логов и дополнительных файлов.

```jsonl
{"version":1,"orientation":"desktop","desktopVersion":2,"mode":"publish","operation":"capabilities"}
{"version":1,"orientation":"desktop","desktopVersion":2,"mode":"publish","operation":"status"}
{"version":1,"orientation":"desktop","desktopVersion":2,"mode":"publish","operation":"prepare"}
{"version":1,"orientation":"desktop","desktopVersion":2,"mode":"publish","operation":"review","preview":true}
{"version":1,"orientation":"desktop","desktopVersion":2,"mode":"publish","operation":"validate"}
{"version":1,"orientation":"desktop","desktopVersion":2,"mode":"publish","operation":"activate","base":"<HEAD>","approval":"APPROVE-<reviewId>"}
```

Требовать ok=true, version=1, data.orientation=desktop, desktopVersion=2, capability=desktop.premiumQhd.v1, mode=publish, dryRun=false, publication=desktop.premiumQhd.publish.v1. В capabilities проверить provenance=cleaned-qhd-v2 и все шесть операций, включая activate. При несовпадении остановить очередь без понижения версии.

## Подтверждение и доставка

1. Сверить status.base с целевым HEAD. Показать владельцу результат review и запросить отдельное подтверждение публикации. Подтверждение происхождения в proof и согласие из пробного прогона для этого не подходят.
2. Сравнить base, reviewId и catalogSha256 из validate с подтверждёнными. Передать именно подтверждённые значения base и APPROVE- плюс reviewId. При STALE_BASE или STALE_REVIEW заново показать выпуск. Любое изменение байтов edition.json, включая proof, требует нового согласования.
3. activate повторно проверяет вход и пишет только локальную рабочую копию. При прерывании повторить тот же запрос с тем же пакетом и HEAD. При existing не создавать второй выпуск. В Git добавлять только data.paths относительно app, проверить diff. Не коммитить входной пакет, ответ CLI и предпросмотр.
4. На стенде проверить код через develop. Для настоящего выпуска сначала доставить поддержку v2 в main, заново запросить возможности от main и провести выпуск отдельным контентным PR по NDV-057. Дождаться полной проверки Desktop и сверки фактического каталога, ревизии и байтов каждого файла после деплоя. Локальный status не подтверждает Live.

Поле publication в записи каталога добавляет сайт. Оно запрещено во входном манифесте и отсутствует у новой записи в браузерном превью. Это различитель форматов. Он не удостоверяет личность владельца. За подтверждение отвечает доверенная очередь Studio, за приём изменений — проверка PR. В публичной записи нет proof, графов и хешей приватного исходника. CI проверяет публичную проекцию и файлы, без повторного доступа к приватной генерации.

Для остановки новых активаций убрать флаг PUBLISH у клиента. Опубликованные выпуски читаются без флагов CLI. Для отзыва удалить запись и только больше не используемые файлы отдельным PR с увеличением revision. Сохранить историю и занятые идентификаторы. До отзыва всех v2 не откатывать читатели на код без поддержки v2.
