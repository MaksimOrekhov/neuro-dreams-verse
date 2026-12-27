// Private receipt, installed only on a successful Git cutover. NDV-036
// restores it after catalog_imports. Existing databases and v1/v2 archives
// without the extension retain their original layout.
export const createOrigin = `
create table public.catalog_origin (
 singleton boolean primary key default true check(singleton),
 revision_id bigint not null references public.catalog_imports(revision_id),
 plan_digest text not null check(plan_digest ~ '^[0-9a-f]{64}$'),
 archive jsonb not null
);
revoke all on public.catalog_origin from public;
create trigger immutable_origin before update or delete on public.catalog_origin
for each row execute function public.immutable_record()`
