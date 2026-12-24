import { latestQuery, themeQuery } from './catalog-reads.mjs'
import { disposable } from '../test/disposable.mjs'
import { execFileSync } from 'node:child_process'

for (const n of [1000, 10000])
  await disposable(async ({ pool, upgrade }) => {
    await upgrade()
    const client = await pool.connect()
    try {
      await client.query(`insert into themes values ('Myth'),('Gothic'),('Nature'),('Celestial');
insert into works(id,slug,title,theme,published_at,alt,tint,hair,light,portrait_x,portrait_y,landscape_x,landscape_y)
select i,'work-'||i,'Synthetic '||i,(array['Myth','Gothic','Nature','Celestial'])[1+i%4],
date '2026-01-01'+(i%365),'Test','#123456',(array['Silver','Black','Blonde','Auburn','Violet'])[1+i%5],(array['Bright','Soft','Dark'])[1+i%3],62,30,62,24 from generate_series(0,${n - 1}) i;
insert into releases(id,slug,number,title,theme,cover,published_at,description)
select 'r'||i,'release-'||i,i+1,'Group',theme,i,current_date,'Synthetic' from generate_series(0,${n / 25 - 1}) i join works on id=i;
insert into release_members select 'r'||(id%${n / 25}),id,theme,id/${n / 25} from works;
insert into catalog_revisions(active,latest_count) select i=${n},4 from generate_series(1,${n}) i;
analyze works;analyze releases;analyze release_members;analyze catalog_revisions`)
      const queries = {
        slug: "select * from works where slug='work-900'",
        release: "select * from releases where slug='release-30'",
        ordered:
          "select w.title from release_members m join works w on w.id=m.work_id where release_id='r30' order by position",
        reverse: 'select release_id from release_members where work_id=900',
        latest: latestQuery,
        theme: themeQuery,
        traits: "select id from works where hair='Auburn' and light='Soft'",
        revision: 'select * from catalog_revisions where active',
      }
      async function measure(name, query, phase) {
        const times = []
        let plan
        for (let i = 0; i < 6; i++) {
          const result = await client.query(
            'explain (analyze,buffers,format json) ' + query,
            name === 'latest' ? [20] : name === 'theme' ? ['Myth', 20] : [],
          )
          plan = result.rows[0]['QUERY PLAN'][0]
          if (i) times.push(plan['Execution Time'])
        }
        console.log(
          n,
          phase,
          name,
          times.sort((a, b) => a - b)[2],
          JSON.stringify(plan).includes('Incremental Sort')
            ? 'Incremental Sort'
            : plan.Plan['Node Type'],
          JSON.stringify(plan).match(/"Index Name":"[^"]+"/g),
        )
      }
      // Same data, projections and ordering for both plans. Restore indexes before sizing.
      await client.query('begin')
      try {
        await client.query(`drop index works_latest, works_theme_latest;
          create index works_latest on works(published_at desc nulls last,id desc nulls last);
          create index works_theme_latest on works(theme,published_at desc nulls last,id desc nulls last)`)
        for (const name of ['latest', 'theme']) await measure(name, queries[name], 'old-index')
      } finally {
        await client.query('rollback')
      }
      for (const [name, query] of Object.entries(queries)) await measure(name, query, 'current')
      const {
        rows: [info],
      } = await client.query(
        `select version(),pg_backend_pid() as pid,current_setting('shared_buffers') as buffers,pg_database_size(current_database()) as database_bytes,(select sum(pg_total_relation_size(oid)) from pg_class where relnamespace='public'::regnamespace and relkind='r') as tables_bytes`,
      )
      console.log(info)
      if (process.platform === 'win32')
        console.log(
          'Backend private bytes',
          execFileSync(
            'powershell.exe',
            [
              '-NoProfile',
              '-Command',
              '(Get-Process -Id ' + Number(info.pid) + ').PrivateMemorySize64',
            ],
            { windowsHide: true },
          )
            .toString()
            .trim(),
        )
    } finally {
      client.release()
    }
  })
