# Запуск локальной галереи на Windows без Docker

Команды рассчитаны на существующую установку в E:\NeuroDreamsVerse с PostgreSQL 17 и локальным помощником .local/pg27/local.cjs. Выполняйте их в PowerShell. Если сайт уже настроен, сразу переходите к разделу «Обычный запуск».

## Первый запуск или обновление с NDV-029

Остановите старый API. Сохраните резервную копию базы ndv вместе с соответствующей папкой .local\pg27\media. Помощник применит миграции к ndv. Не используйте эти команды для тестовых данных.

```powershell
Set-Location E:\NeuroDreamsVerse
node --version
npm.cmd ci --prefix app --ignore-scripts
npm.cmd ci --prefix server --ignore-scripts
node .local/pg27/local.cjs db
```

Используйте Node.js 22.22.0 или совместимый. Если версия из PATH старше или младше требуемой, на этом компьютере есть локальный Node 22.22.0. В каждом окне перед командами можно добавить его только на время сеанса.

```powershell
$env:Path = "E:\NeuroDreamsVerse\.local\node29\node_modules\node-win-x64\bin;$env:Path"
node --version
```

Только для пустой базы или запланированного обновления контента проверьте план импорта. Применяйте после проверки.

```powershell
npm.cmd --prefix server run catalog:import -- --dry-run
npm.cmd --prefix server run catalog:import -- --apply
```

Только для нового пустого хранилища выполните `npm.cmd --prefix server run media:init`. Для уже инициализированного хранилища сохраните существующий маркер. Если хранилище старое и маркера нет, сначала прочитайте [правила переноса](media-storage.md).

Для первой публикации, после обновления с NDV-029 или при восстановлении отозванной публикации выполните проверку и синхронизацию.

```powershell
$plan = npm.cmd --silent --prefix server run media:sync -- --dry-run --json | ConvertFrom-Json
$plan
if ($plan.canApply) {
  npm.cmd --prefix server run media:sync -- --apply --expect=$($plan.token)
}
npm.cmd --prefix server run media:verify
```

## Обычный запуск

В первом окне запустите PostgreSQL и NestJS.

```powershell
Set-Location E:\NeuroDreamsVerse
node .local/pg27/local.cjs
```

Проверьте [каталог на порту 3000](http://127.0.0.1:3000/api/v1/catalog). Должен вернуться JSON с полями schemaVersion, revision и catalog. При 503 проверьте привязку хранилища и выполните проверенную синхронизацию. Успешный media:verify сам по себе не подтверждает доступность каталога.

Во втором окне запустите Vue.

```powershell
Set-Location E:\NeuroDreamsVerse
$env:NDV_DEV_API = 'http://127.0.0.1:3000'
$env:VITE_CATALOG_MODE = 'api'
npm.cmd --prefix app run dev -- --host 127.0.0.1 --port 5173 --strictPort
```

Откройте [галерею](http://127.0.0.1:5173/), [Winter Watch](http://127.0.0.1:5173/#/collections/winter-watch), [Holly Archer](http://127.0.0.1:5173/#/wallpapers?art=holly-archer) или [JSON через Vite](http://127.0.0.1:5173/api/v1/catalog). Для доступа к одной и той же гостевой библиотеке сохраняйте адрес 127.0.0.1 и порт 5173.

## Остановка и восстановление

Останавливайте Vite и NestJS сочетанием Ctrl+C в соответствующих окнах. PostgreSQL останется запущенным. Если он больше не нужен другим локальным процессам, выполните `node .local/pg27/local.cjs stop` из корня проекта.

При временном отключении NestJS оставьте Vite запущенным. После запуска NestJS нажмите Retry. Чтобы пользоваться встроенной галереей без API, задайте во втором окне `$env:VITE_CATALOG_MODE = 'static'` и перезапустите Vite. Не очищайте данные сайта.
