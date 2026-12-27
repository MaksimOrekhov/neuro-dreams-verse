# NDV-043 · Инструкция оператора

До разрешения владельца выполняйте только репетицию. **Не используйте рабочие credentials, тома, каталог, DNS или внешний ACME.** Одна операция охватывает один checkout, один кластер и один том. [Модель данных, измерения и ограничения](catalog-migration.md).

## Подготовка стенда

Требуются полный клон, Node 22.22, отдельный PostgreSQL 17 с БД `ndv_test` на loopback и приватный каталог для тестов. Подключение только к выделенному кластеру с правами создания ролей и временных БД. Базовые команды запускаются из корня репозитория. Все `--out` указывают на новые пути вне media и PGDATA. Отчёты и экспорт истории приватны. Установите защищённые права на их родительский каталог.

```sh
git rev-parse --is-shallow-repository
git status --short
npm ci --prefix app --no-audit --ignore-scripts
npm ci --prefix server --no-audit --ignore-scripts
```

Ожидается `false` и чистый checkout. Для сокращённого клона сначала выполните `git fetch --unshallow`. В отдельной среде установите браузеры командой `npm --prefix app exec -- playwright install chromium firefox webkit`.

### Проверка томов перед выдачей разрешения

Укажите в `NDV_DB_VOLUME` существующий путь на файловой системе PostgreSQL, видимый самому CLI. Для Linux проверьте `df -B1` и `stat -c '%d'` на обоих путях. Для Windows проверьте тома и свободное место командой `Get-Volume`. В контейнерах сверяйте точки монтирования изнутри соответствующего сервиса. Если местоположение PGDATA не подтверждено, оставьте переменную незаданной. Не подставляйте произвольный каталог хоста.

1. В `report.json` проверьте `capacity`. При `shared` нужен запас под сумму `requiredBytes` обоих компонентов. При `separate` сравните каждый `availableBytes` с соответствующим `minimumBytes`. Для расчёта учитывайте свободное место после квот и фактическую ёмкость общего пула хранения.
2. При `unknown`, `sufficient: null` или `confirm_database_space_separately` дополнительно измерьте свободное место на стороне PostgreSQL и зафиксируйте результат до разрешения apply. Сравните с `plan.disk.databaseEstimate`. CLI в этом режиме требует запас БД и на диске media. При ошибке измерения media или `sufficient: false` устраните причину и повторите построение плана.
3. Используйте неизменные пути и тома между plan, verify и apply. После изменения монтирования, замены тома, смены UUID или обновления старой версии CLI остановитесь, проверьте назначение и создайте новый план. При `ENOSPC` остановите конкурирующую запись, сверьте status и UUID, освободите место вне управляемых объектов и повторите применение проверенного плана в новый каталог отчёта. Не удаляйте проверенные объекты вручную.

### Windows PowerShell 7

Замените порт и путь к тестовому PGDATA своими значениями. `NDV_RUNTIME_PASSWORD` задаётся при создании роли. Для уже подготовленного стенда используйте сохранённый пароль роли. Имя пользователя и пароль администратора берутся от временного кластера.

```powershell
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$env:PGHOST='127.0.0.1'
$env:PGPORT='55443'
$env:PGDATABASE='ndv_test'
$env:PGUSER='ndv_ci'
$env:PGPASSWORD=[Net.NetworkCredential]::new('',(Read-Host 'Test password' -AsSecureString)).Password
$env:NDV_RUNTIME_PASSWORD=[Guid]::NewGuid().ToString()
$env:NDV_DB_VOLUME='D:\NDV-Test\pgdata'
$work=Join-Path 'D:\NDV-Test' ([Guid]::NewGuid().ToString())
$env:NDV_MEDIA_ROOT=Join-Path $work 'media'
New-Item -ItemType Directory -Path $env:NDV_MEDIA_ROOT
npm --prefix server run migrate
npm --prefix server run migration:init -- --out="$work/init"
npm --prefix server run migration:plan -- --out="$work/plan"
Get-Content "$work/plan/report.txt"
```

Сверьте SHA, digest, полный список checksums, количество работ и коллекций, nextId, UUID, место, PostgreSQL и отсутствие конфликтов. Скопируйте подтверждённый `token` целиком. Ввод из отчёта после проверки исключает случайный выбор более нового плана.

```powershell
$token=Read-Host 'Reviewed plan token'
npm --prefix server run migration:verify -- --plan="$work/plan/report.json" --expect=$token --out="$work/verified"
npm --prefix server run migration:apply -- --plan="$work/verified/report.json" --expect=$token --out="$work/applied"
npm --prefix server run migration:status -- --out="$work/status"
npm --prefix server run migration:reconcile -- --out="$work/check"
npm --prefix server run migration:apply -- --plan="$work/verified/report.json" --expect=$token --out="$work/repeat"
$env:NDV_SHOTS=Join-Path $work 'shots'
npm --prefix server run migration:test
npm --prefix server run migration:browser
```

### Linux Bash

```bash
set -euo pipefail
umask 077
export PGHOST=127.0.0.1 PGPORT=55443 PGDATABASE=ndv_test PGUSER=ndv_ci
read -rsp 'Test password ' PGPASSWORD
export PGPASSWORD
export NDV_RUNTIME_PASSWORD="$(openssl rand -hex 32)"
export NDV_DB_VOLUME=/srv/ndv-test/pgdata
work=$(mktemp -d /srv/ndv-test/import.XXXXXXXX)
export NDV_MEDIA_ROOT="$work/media" NDV_SHOTS="$work/shots"
mkdir "$NDV_MEDIA_ROOT"
npm --prefix server run migrate
npm --prefix server run migration:init -- --out="$work/init"
npm --prefix server run migration:plan -- --out="$work/plan"
cat "$work/plan/report.txt"
read -rp 'Reviewed plan token ' token
npm --prefix server run migration:verify -- --plan="$work/plan/report.json" --expect="$token" --out="$work/verified"
npm --prefix server run migration:apply -- --plan="$work/verified/report.json" --expect="$token" --out="$work/applied"
npm --prefix server run migration:status -- --out="$work/status"
npm --prefix server run migration:reconcile -- --out="$work/check"
npm --prefix server run migration:apply -- --plan="$work/verified/report.json" --expect="$token" --out="$work/repeat"
npm --prefix server run migration:test
npm --prefix server run migration:browser
```

`init` выполняется один раз на пустой паре. Для повторного запуска используйте только проверенный JSON и новый каталог вывода. Проверяйте ненулевой exit code и `conflicts`. Исправная последовательность возвращает `planned → verified → applied → reconciled → unchanged`. При повторе должны сохраниться revision и projection, `created=0`. Полная проверка доступна также через `migration:verify` без `--plan`. Доступность API проверяйте отдельно от `status`.

### Контейнеры и нагрузка

На одноразовом Linux runner с локальным rootful Docker, Compose v2 с `!override`, Bash, sudo, OpenSSL, Python 3, curl, jq и установленными npm зависимостями выполните `bash scripts/migration-compose.sh`. Скрипт создаёт проект со случайным именем, отдельными секретами и volumes. Он удаляет только тома этого проекта при завершении. Caddy использует internal CA, обращение через `--connect-to` направлено на случайный порт 127.0.0.1. После отключения БД и рестартов заново определяется порт при сохранении исходного корня доверия. В штатной конфигурации edge доступ к API остаётся закрытым.

`npm --prefix server run migration:benchmark` выполняет серию на тестовом кластере без принудительного ограничения хоста и показывает RSS и CPU процесса Node. Для сопоставимых результатов выполните job `benchmark` из `.github/workflows/catalog-migration.yml` с локальным Docker. Лимит в workflow применяется к PostgreSQL, клиентам и процессу импорта вместе. В CSV сохраняются все прогоны, включая первичный разогрев.

## Резервирование и восстановление

Используйте [NDV-036](backup.md) и [порядок восстановления](disaster-recovery.md). На первом переносе пустая БД ещё не имеет receipt. До apply резервом служит защищённый полный Git bundle с WebP и статический релиз. Для уже опубликованной среды обязательна отдельная согласованная копия до любых действий. Занятую БД нельзя назначать для начального импорта.

```bash
export NDV_BACKUP_ROOT="$work/vault"
npm --prefix server run backup:create -- --json
read -rp 'Backup generation ' generation
npm --prefix server run backup:verify -- --id "$generation" --json
npm --prefix server run backup:drill -- --id "$generation" --json
```

Для Windows эквивалентны `$env:NDV_BACKUP_ROOT=Join-Path $work 'vault'` и `$generation=Read-Host 'Backup generation'`. Все npm команды одинаковы. Храните vault вне репозитория, вне media и PGDATA, под закрытым родительским каталогом. Архив ревью, отчёты и Git не заменяют копию пользовательских данных.

Для восстановления укажите чистый PostgreSQL 17 и административную БД `postgres` либо `ndv_test` с отдельной учётной записью оператора. Каталога нового медиа ещё не должно существовать. Не смешивайте старую базу и новый том. Остановите исходный writer. Для клона по умолчанию выбирается другой UUID. Параметр `--retain-identity` допустим только при выводе старой пары из эксплуатации.

```bash
export NDV_RESTORE_ROOT="$work/recovered-media"
export NDV_RESTORE_PASSWORD="$(openssl rand -hex 32)"
npm --prefix server run backup:restore -- --id "$generation" --json
read -rp 'Returned recovery database ' PGDATABASE
export PGDATABASE NDV_MEDIA_ROOT="$NDV_RESTORE_ROOT"
npm --prefix server run backup:check -- --id "$generation" --json
```

`backup:check` сверяет чистую копию до входа пользователей. Временная база `recovery_*` не служит целью `migration:apply`. В тесте `migration:test` проверяется и восстановленный API, и история, и сессии, и тестовая публикация. Служебные пароли и сырой vault в материалы проверки не включать.

## Будущий перенос на Netcup

**Сейчас остановиться до этого раздела.** Требуются одобрение владельца на конкретный SHA и назначение, выполненные NDV-039, NDV-042 и NDV-045, проверенное внешнее резервирование и согласованное окно без публикаций. Команды рассчитаны на подготовленную Linux машину с проверенными образами NDV-042, локальным Docker и заранее инициализированным отдельным проектом из [NDV-040](production.md). Не применять к работающей БД. Не менять DNS, Caddy или настройки GitHub этим сценарием.

```mermaid
stateDiagram-v2
  [*] --> Git
  Git --> Freeze : зафиксированы checkout и журнал
  Freeze --> Review : копия и план
  Review --> Candidate : одобрение и apply
  Candidate --> Reconcile : контроль API и восстановление
  Reconcile --> PostgreSQL : отдельный допуск владельца
  Candidate --> Git : отклонение до новых записей
  Reconcile --> Git : отклонение до новых записей
  PostgreSQL --> Freeze : расхождение или авария
```

1. **Один writer.** Зафиксировать последнюю одобренную публикацию, её receipt и список незавершённых назначений. На время окна остановить принятие release PR, Studio exports и любые прямые записи. Pages продолжает раздачу. Повторно сравнить remote main с одобренным SHA перед apply. При смене SHA начать планирование заново.
2. **Подготовить копию и исходные данные** на доверенной машине с полным чистым checkout и зависимостями. Каталог `/srv/ndv/private` должен быть доступен только оператору. Передать bundle, экспорт и контрольные суммы через защищённый канал. Сверить SHA-256 по независимой записи.

```bash
set -euo pipefail
umask 077
test "$(git rev-parse --is-shallow-repository)" = false
test -z "$(git status --porcelain)"
read -rp 'Owner-approved main SHA ' NDV_TAG
export NDV_TAG
test "$(git rev-parse HEAD)" = "$NDV_TAG"
test "$(git ls-remote origin refs/heads/main | cut -f1)" = "$NDV_TAG"
work="/srv/ndv/private/$NDV_TAG"
mkdir "$work"
git bundle create "$work/source.bundle" HEAD
git bundle verify "$work/source.bundle"
npm --prefix server run migration:export -- --out="$work/input"
sha256sum "$work/source.bundle" "$work/input/history.json" > "$work/SHA256SUMS"
jq '{checkout,revision,archiveDigest}' "$work/input/report.json"
```

3. **Сверить назначение.** В частном административном сеансе с тем же checkout подставить утверждённые пути и digest. Пример использует стандартные UID 1000 maintenance и rootful Docker. Для другого mapping сначала проверить владельцев. Файл `history.json` монтируется read-only. Секреты остаются в штатных файлах NDV-040. Не подменять release manifest и не включать `compose.edge.yaml`.

```bash
set -euo pipefail
umask 077
unset DOCKER_CONTEXT BUILDKIT_HOST BUILDX_CONFIG COMPOSE_BUILDER COMPOSE_PROFILES
export DOCKER_HOST=unix:///var/run/docker.sock BUILDX_BUILDER=default COMPOSE_BAKE=false
export NDV_TAG="$(git rev-parse HEAD)"
work="/srv/ndv/private/$NDV_TAG"
sha256sum -c "$work/SHA256SUMS"
test "$(jq -er .checkout "$work/input/report.json")" = "$NDV_TAG"
read -rp 'Independently approved archive digest ' NDV_ARCHIVE_DIGEST
export NDV_ARCHIVE_DIGEST
test "$(jq -er .archiveDigest "$work/input/report.json")" = "$NDV_ARCHIVE_DIGEST"
export NDV_SECRET_DIR=/etc/ndv/generation-001
project=ndv-production
dc() { docker compose --env-file scripts/acceptance.env -p "$project" -f compose.production.yaml "$@"; }
dc --profile maintenance config --images
dc ps -a
dc exec -T db df -B1 /var/lib/postgresql/data
dc run --rm --no-deps -T --entrypoint df maintenance -B1 /data/media
install -d -o 1000 -m 0700 "$work/reports"
install -o 1000 -m 0400 "$work/input/history.json" "$work/history.json"
migration() {
  local name=$1
  shift
  dc run --rm --no-deps -T --entrypoint node -e NDV_ARCHIVE_DIGEST \
    -v "$work/history.json:/review/history.json:ro" -v "$work/reports:/reports" \
    maintenance --import tsx scripts/migration/cli.mjs "$@" --out="/reports/$name"
}
```

4. **Только для новой пары** однократно выполните `dc run --rm --no-deps -T maintenance init`. При существующей привязке проверьте исходный UUID. Не используйте adopt, удаление marker, пересоздание тома или сброс схемы для устранения ошибки. При отдельном диске БД проверьте `databaseEstimate` против `df` вручную. Резерв на WAL, операционную систему, static и восстановление учитывается дополнительно.

```bash
migration before status
migration plan plan
cat "$work/reports/plan/report.txt"
read -rp 'Reviewed plan token ' token
migration checked verify --plan=/reports/plan/report.json --expect="$token"
```

5. **Точка остановки.** Владелец сверяет назначения, UUID, manifest, сравнение с Pages и копии. До его явного разрешения запись запрещена. При прерывании сначала прочитать status и reconcile. Для повторного применения неизменного плана используйте новый каталог отчёта `retry1` вместо `applied`. При смене источника, UUID или БД операцию остановить.

```bash
migration applied apply --plan=/reports/checked/report.json --expect="$token"
migration after status
migration verified reconcile
dc run --rm --no-deps -T maintenance verify
dc exec -T api node -e "fetch('http://127.0.0.1:3000/api/v1/catalog').then(async r=>{if(!r.ok)process.exit(1);console.log(JSON.stringify(await r.json()))})" > "$work/api.json"
```

6. **После переноса** подготовить отдельный согласованный vault. Пример использует CLI NDV-036 из того же утверждённого checkout. Копии хранить на отдельном диске, зашифровать и проверять в изоляции. Для production действуют дополнительные условия NDV-045.

```bash
install -d -o 1000 -m 0700 "$work/backup"
backup() {
  dc run --rm --no-deps -T --entrypoint node \
    -v "$PWD/server/scripts/backup:/opt/server/scripts/backup:ro" \
    -v "$PWD/server/test/fixture-locale.mjs:/opt/server/test/fixture-locale.mjs:ro" \
    -v "$work/backup:/backup" -e NDV_BACKUP_ROOT=/backup/vault \
    maintenance --import tsx scripts/backup/cli.mjs "$@" --json
}
generation=$(backup create | jq -er .result.id)
backup verify --id "$generation"
```

7. **Переключение отдельно от импорта.** Сверить восстановленную копию, SHA каждой роли, активный receipt, allocator, публичный API, SEO и парные снимки. Утверждённый релиз и допуск edge должны разрешать только чтение публичных маршрутов. Действующий NDV-042 оставляет статический источник. Не копировать тестовый Caddyfile на VPS. Подключение NDV-046 должно направлять Studio к единственному writer PostgreSQL с проверкой базовой ревизии и operation ID. Генерировать Pages, SSR, social и sitemap из одной подтверждённой проекции. До готовности такого writer не открывать параллельные публикации.
8. **Откат.** При расхождении, 5xx, недоступном WebP, потере receipt или нарушении приватности прекратить записи. До появления новых данных вернуть трафик на подтверждённый статический релиз, оставить пару для разбора, повторно сверить Git и только затем снять freeze. Для кода использовать штатный режим rollback [NDV-042](vps-deployment.md) только при его разрешении. После новых публикаций либо пользовательских изменений возврат к старой ветке может потерять данные. Зафиксировать последнюю пару, восстановить в чистом окружении, сверить дельту и повторить приёмку. Не делать обратный импорт поверх рабочей БД.

## Подпись владельца

- [ ] Зафиксированы одобренные SHA, редакции, резервы, UUID и ответственный за freeze.
- [ ] Проверены свободное место обоих томов, резерв, восстановление и аварийный сценарий.
- [ ] Владелец одобрил план и конкретное назначение. Итоговый digest совпал.
- [ ] Посторонние данные отсутствуют. ID, обложки, цвета, кадры, WebP и порядок совпали.
- [ ] API, галерея, ссылки, поиск, preview, скачивания, SEO и доступность проверены. Скрытые материалы недоступны.
- [ ] Повтор не меняет ревизию. Копия восстановлена. После отката синтетической публикации ID остаются занятыми.
- [ ] Одобрены источник чтения, единственный writer, момент возобновления и условия отката. Ограничения NDV-042 соблюдены.
