# NDV-061 · Premium QHD v1 для NS-102 / NS-110

Для реальной публикации см. [NDV-061B](ndv-061b-publication.md). Ниже описан пробный режим.

Предложение для совместного локального прогона. База — [NDV-057](ndv-057-studio-integration.md).
Старый Mobile NS-007 и Native Desktop v1 не меняются. Отдельный рабочий каталог за пределами Git.
На входе edition.json и очищенные PNG. Не отправлять графы, промпты, пути Studio, идентификаторы или исходники.

## Обнаружение

Передавать JSON через stdin в node --experimental-strip-types scripts/studio.mjs из app.
Запросить явно следующую версию, не меняя верхний протокол.

```json
{"version":1,"orientation":"desktop","desktopVersion":2,"operation":"capabilities"}
```

Только при NDV_DESKTOP_PREMIUM_DRY_RUN=1 в окружении дочернего процесса ожидаются
ok=true, data.desktopVersion=2, data.capability="desktop.premiumQhd.v1",
data.provenance="cleaned-qhd-v2", data.dryRun=true, data.operations содержит capabilities,
status, prepare, review, validate. Для трёх последних операций передать абсолютный путь
к пакету отдельным аргументом. Для review обязателен preview (boolean).
activate возвращает DRY_RUN_ONLY. Никаких push, PR с работами или Live.
При UNSUPPORTED_VERSION, неизвестной capability или несовпадении версии остановиться.
Не менять метод на original. При выборе Native отдельно подготовить выпуск v1.

## Манифест

[Полный пример edition.json](../app/fixtures/desktop/premium-edition.json) и
[векторы Gentle и Retry → Balanced](../app/fixtures/desktop/premium-vectors.json).
Структура Desktop Edition v1 с version=2 и минимум одной Premium-работой.
У Native метод downloads.qhd.method="original", поля proof нет.
У Premium метод "diffusion-premium" и строгое поле work.proof по образцу вектора.
Публичный каталог schemaVersion=1 сохраняет edition.version=2 и метод, исключает proof целиком.
Все хеши SHA-256 в нижнем регистре, 64 hex. Только PNG без вспомогательных блоков.
QHD 2560×1440, thumb 480×270, preview 1280×720, fullHd 1920×1080.
У всех производных sourceSha256 равен downloads.qhd.sha256, метод lanczos3.
Необязательный uhd следует NDV-057. В proof нет дополнительных ключей.

- sourceKind generated и retryOfSha256=null или retry и хеш PNG предыдущей попытки. В обоих случаях sourceSha256 хеш фактически выбранного PNG 1280×720.
- sourceGraphSha256 и refineGraphSha256 соответствуют исполненным графам. Studio сохраняет и сверяет оба графа локально. sourceVerified и refineVerified строго true.
- profile gentle или balanced, pipeline lanczos-vae-diffusion-v1, scale "2/1", cropped и expanded строго false.
- resultSha256 хеш PNG после диффузии до очистки. cleanedSha256 хеш очищенного QHD, равный downloads.qhd.sha256. pixelSha256 хеш декодированного RGB8 sRGB сверху вниз, слева направо, RGB без заголовков, альфы и отступов.
- ownerApproval вычислять только после явного выбора владельцем. SHA-256 UTF-8 JSON.stringify следующего массива без пробелов. Имена обозначают значения полей proof.

```js
["desktop.premiumQhd.v1", sourceKind, sourceSha256, sourceGraphSha256, retryOfSha256, profile, refineGraphSha256, resultSha256, cleanedSha256, pixelSha256]
```

Привязка решения не удостоверяет личность. Studio проверяет исходный PNG, графы, оба прохода,
профиль, историю Retry, отсутствие crop/outpaint и совпадение пикселей до и после очистки.
Сайт проверяет декларацию, цепочку хешей, реальные очищенные файлы и RGB, размеры и визуальное
сходство производных. Самостоятельно отличить ложную декларацию о генерации от реальной по
готовому PNG невозможно. Любая смена пакета требует нового reviewId, включая порядок и proof.
Ошибки INVALID_PREMIUM_PROOF, PREMIUM_PIXEL_MISMATCH и ошибки NDV-057 блокируют выпуск.

## Воспроизведение и откат

Полная копия Git, Node 22.22+, из app после npm ci. Изображения геометрические,
подтверждения синтетические. Хеши сжатого PNG могут зависеть от версии кодека.
Генератор пересчитывает их для локальных байтов. Векторы фиксированы для обеих команд.

```sh
folder=$(node tests/desktop-fixture.mjs)
echo '{"version":1,"orientation":"desktop","desktopVersion":2,"operation":"validate"}' | NDV_DESKTOP_PREMIUM_DRY_RUN=1 node --experimental-strip-types scripts/studio.mjs "$folder"
node --experimental-strip-types --test tests/desktop-studio.test.mjs
```

Для отката убрать флаг, завершить preview, удалить временную копию пакета.
Каталог и БД не меняются. Чтение существующих выпусков независимо от флага.

## Граница NS-110

Для обеих версий Desktop в публичный выпуск входят release.title, cover и members,
work.title, alt, content (character или scenery), опциональные focus, palette и protectedAreas.
Ограничения координат и палитры заданы в app/src/desktopContract.ts. Публичный английский
текст проходит safeText и editorial. Описание выпуска, темы, свободные теги, заметки Vision,
источник предложений, локальные имена и решения редактора остаются в Studio.
Не добавлять эти поля в edition.json. Изменение метаданных или обложки требует нового review.
Mobile использует прежний контракт. Проверить обе ориентации отдельно.
