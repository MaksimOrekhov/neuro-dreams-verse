export const latestOrder = 'published_at desc nulls last, id asc nulls last'
export const editionOrder = 'published_at desc nulls last, number asc nulls last'
export const latestQuery = 'select id from works order by ' + latestOrder + ' limit $1'
export const themeQuery =
  'select id from works where theme=$1 order by ' + latestOrder + ' limit $2'
