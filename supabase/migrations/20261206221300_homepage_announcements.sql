create or replace function public.list_public_announcements(p_limit integer default 6)
returns table (
  id uuid,
  title text,
  body text,
  priority text,
  created_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select
    announcement.id,
    announcement.title,
    announcement.body,
    announcement.priority,
    announcement.created_at
  from public.platform_announcements as announcement
  where announcement.active = true
    and announcement.audience = 'all'
  order by
    case announcement.priority
      when 'urgent' then 0
      when 'important' then 1
      else 2
    end,
    announcement.created_at desc
  limit greatest(1, least(coalesce(p_limit, 6), 10));
$$;

revoke all on function public.list_public_announcements(integer) from public;
grant execute on function public.list_public_announcements(integer) to anon, authenticated;

notify pgrst, 'reload schema';
