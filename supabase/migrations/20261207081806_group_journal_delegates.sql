create table politeshik_private.journal_delegates (
  tenant_id text not null,
  uid uuid not null references public.members(uid) on delete cascade,
  primary key (tenant_id, uid)
);
alter table politeshik_private.journal_delegates enable row level security;
revoke all on politeshik_private.journal_delegates from public, anon, authenticated;
create policy journal_delegates_private on politeshik_private.journal_delegates
  for all using (false) with check (false);

-- Match the approved student within the group. Fail closed on missing or ambiguous matches.
do $$
declare student_uid uuid;
begin
  select m.uid into strict student_uid
  from public.members m join public.groups g on g.tenant_id=m.tenant_id and g.id=m.group_id
  join public.docs p on p.tenant_id=m.tenant_id and p.path='profiles/'||m.uid::text
  join public.roster r on r.tenant_id=m.tenant_id and r.rid=p.data->>'rid' and coalesce(r.flag,'')=''
  where m.tenant_id='group_1' and g.name='Группа 25290909/3091'
    and lower(trim(m.full_name))='григорьева софья' and m.status='approved'
    and m.role='student' and coalesce(m.requested_role,'student')='student';
  insert into politeshik_private.journal_delegates values ('group_1', student_uid);
end $$;

create function politeshik_private.can_manage_journal() returns boolean
language sql stable security definer set search_path='' as $$
  select exists (
    select 1 from politeshik_private.journal_delegates d
    join public.members m on m.tenant_id=d.tenant_id and m.uid=d.uid
    where d.uid=auth.uid() and d.tenant_id=public.current_tenant()
      and m.status='approved' and m.role='student' and coalesce(m.requested_role,'student')='student'
  )
$$;
revoke all on function politeshik_private.can_manage_journal() from public,anon,authenticated;

-- Reuse the journal projection, mark validation, locking and audit already used for deputies.
do $outer$
declare def text; expected text;
begin
  select pg_get_functiondef('politeshik_private.deputy_context()'::regprocedure) into def;
  if position('if mine then' in def)=0 then raise exception 'Unexpected journal projection'; end if;
  def:=replace(def,'if mine then','if mine or politeshik_private.can_manage_journal() then');
  def:=replace(def,'''is_deputy'',mine','''is_deputy'',mine,''can_manage_journal'',politeshik_private.can_manage_journal()');
  expected:=$old$and x->>'confirmed'='true')c$old$;
  if position(expected in def)=0 then raise exception 'Unexpected certificate projection'; end if;
  def:=replace(def,expected,
    $new$and (x->>'confirmed'='true' or (politeshik_private.can_manage_journal() and x->>'kind'='Больничный')))c$new$);
  def:=replace(def,$old$'confirmed',true$old$,
    $new$'confirmed',x->'confirmed','rejected',x->'rejected','kind',x->>'kind'$new$);
  execute def;

  select pg_get_functiondef('politeshik_private.deputy_marks(uuid,jsonb)'::regprocedure) into def;
  expected:=$old$if v is null or v not in('п','н') or marks->>k in('у','уп') then$old$;
  if position(expected in def)=0 then raise exception 'Unexpected mark validation'; end if;
  def:=replace(def,'if not politeshik_private.is_deputy(actor) then',
    'if not journal_manager and not politeshik_private.is_deputy(actor) then');
  def:=replace(def,'declare actor uuid', 'declare journal_manager boolean:=politeshik_private.can_manage_journal(); actor uuid');
  def:=replace(def,expected,$new$if v is null or
    (journal_manager and (v not in('п','о','н','уп','') or marks->>k='у')) or
    (not journal_manager and (v not in('п','н') or marks->>k in('у','уп'))) then$new$);
  def:=replace(def,$old$marks:=marks||jsonb_build_object(k,v);$old$,
    $new$marks:=case when v='' then marks-k else marks||jsonb_build_object(k,v) end;$new$);
  execute def;

  select pg_get_functiondef('politeshik_private.guard_manual_excused_marks()'::regprocedure) into def;
  expected:=$old$(o.value is distinct from n.value or moved)$old$;
  if position(expected in def)=0 then raise exception 'Unexpected excused mark guard'; end if;
  def:=replace(def,expected,expected||$new$
    and not (tg_op='UPDATE' and not moved and new.path is not distinct from current_setting('app.deputy_path',true)
      and politeshik_private.can_manage_journal()
      and o.value is distinct from 'у' and n.value is distinct from 'у')$new$);
  execute def;

  select pg_get_functiondef('public.import_attendance_rows()'::regprocedure) into def;
  expected:='where public.is_admin() order by';
  if position(expected in def)=0 then raise exception 'Unexpected journal export query'; end if;
  execute replace(def,expected,'where (public.is_admin() or politeshik_private.can_manage_journal()) order by');
end $outer$;

create function politeshik_private.journal_sick(p_uid uuid,p_id text,p_approved boolean,p_photo boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  tenant text:=public.current_tenant();
  doc_path text:='certs/'||p_uid::text;
  cert_doc jsonb;
  cert jsonb;
  item_index integer;
  previous_import text;
begin
  if not politeshik_private.can_manage_journal() or p_uid is null or p_id is null
    or p_id !~ '^[a-zA-Z0-9_-]{1,100}$' or p_photo is null
    or (not p_photo and p_approved is null) then
    raise exception 'Нет доступа к больничному' using errcode='42501';
  end if;
  perform 1 from public.members m
  join public.docs p on p.tenant_id=tenant and p.path='profiles/'||m.uid::text
  join public.roster r on r.tenant_id=tenant and r.rid=p.data->>'rid' and coalesce(r.flag,'')=''
  where m.uid=p_uid and m.tenant_id=tenant and m.status='approved'
    and m.role in ('student','admin','developer') and coalesce(m.requested_role,'student')='student';
  if not found then raise exception 'Нет доступа к больничному' using errcode='42501'; end if;

  perform pg_advisory_xact_lock(hashtextextended(p_uid::text,0));
  select data into cert_doc from public.docs where tenant_id=tenant and path=doc_path for update;
  select value, (ordinality-1)::integer into cert,item_index
  from jsonb_array_elements(coalesce(cert_doc->'items','[]')) with ordinality
  where value->>'id'=p_id and value->>'kind'='Больничный';
  if not found then raise exception 'Больничный не найден' using errcode='42501'; end if;

  if p_photo then
    return (select data->'data' from public.docs where tenant_id=tenant and path=doc_path||'/img/'||p_id);
  end if;
  cert:=cert||jsonb_build_object('confirmed',p_approved,'rejected',not p_approved,
    'confirmedAt',case when p_approved then to_jsonb(now()) else '""'::jsonb end);
  previous_import:=current_setting('app.import',true);
  perform set_config('app.import','on',true);
  update public.docs set data=jsonb_set(cert_doc,array['items',item_index::text],cert)
    where tenant_id=tenant and path=doc_path;
  perform set_config('app.import',coalesce(previous_import,''),true);
  insert into politeshik_private.deputy_audit(tenant_id,actor,target,action,details)
    values(tenant,auth.uid(),p_uid,case when p_approved then 'sick_approve' else 'sick_reject' end,
      jsonb_build_object('id',p_id));
  return jsonb_build_object('confirmed',p_approved,'rejected',not p_approved);
end $$;

create function public.journal_sick(p_uid uuid,p_id text,p_approved boolean,p_photo boolean)
returns jsonb language sql security invoker set search_path='' as $$
  select politeshik_private.journal_sick(p_uid,p_id,p_approved,p_photo)
$$;
revoke all on function politeshik_private.journal_sick(uuid,text,boolean,boolean),
  public.journal_sick(uuid,text,boolean,boolean) from public,anon,authenticated;
grant execute on function politeshik_private.journal_sick(uuid,text,boolean,boolean),
  public.journal_sick(uuid,text,boolean,boolean) to authenticated;
