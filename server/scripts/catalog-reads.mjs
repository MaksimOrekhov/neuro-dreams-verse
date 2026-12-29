export const latestOrder = 'published_at desc nulls last, id asc nulls last'
export const editionOrder = 'published_at desc nulls last, number asc nulls last'
export const latestQuery = 'select id from works order by ' + latestOrder + ' limit $1'
export const themeQuery = `select id from works w where w.theme=$1 or exists (
    select 1 from release_members m join releases r on r.id=m.release_id
    where m.work_id=w.id and $1=any(r.themes)
  ) order by ${latestOrder} limit $2`
