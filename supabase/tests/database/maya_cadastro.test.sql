begin;
create extension if not exists pgtap with schema extensions;
select no_plan();
\ir ../fixtures/agenda.psql

create temporary table maya_request (k uuid default gen_random_uuid(), ticket uuid, client_id uuid);
grant select,insert,update on maya_request to authenticated;
insert into maya_request default values;
select set_config('request.jwt.claim.sub',pg_temp.f('admin')::text,true);
set local role authenticated;

update maya_request set ticket=(public.bc_maya_cadastro('prepare',k,'Íris Exemplo','(31) 90000-1111')->>'ticket')::uuid;
select ok((select ticket is not null from maya_request),'O cartão recebe uma confirmação temporária.');
select is((select count(*) from public.clientes where telefone='31900001111'),0::bigint,'Preparar ainda não cadastra.');
select is((select public.bc_maya_cadastro('confirm',k,'Íris Exemplo','5531900001111',false,gen_random_uuid())->>'state' from maya_request),'stale','A confirmação está vinculada ao cartão.');
reset role;
update private.bc_maya_registration set expires_at=now()-interval '1 second' where request_id=(select k from maya_request);
set local role authenticated;
select is((select public.bc_maya_cadastro('confirm',k,'Íris Exemplo','5531900001111',false,ticket)->>'state' from maya_request),'expired','O primeiro OK fora do prazo não grava.');
update maya_request set ticket=(public.bc_maya_cadastro('renew',k,'Íris Exemplo','5531900001111',false,ticket)->>'ticket')::uuid;
update maya_request set client_id=(public.bc_maya_cadastro('confirm',k,'Íris Exemplo','5531900001111',false,ticket)->>'id')::uuid;
select is((select (public.bc_maya_cadastro('confirm',k,'Íris Exemplo','5531900001111',false,ticket)->>'id')::uuid from maya_request),
          (select client_id from maya_request),'Repetir o OK devolve o mesmo registro.');
select is((select public.bc_maya_cadastro('open',k)->>'name' from maya_request),'Íris Exemplo','Abrir ficha lê o cadastro correto.');
select is(public.bc_maya_cadastro('prepare',gen_random_uuid(),'Íris Exemplo','+55 (31) 90000-1111')->>'state','existing','O telefone normalizado encontra o registro existente.');
select is(public.bc_maya_cadastro('prepare',gen_random_uuid(),'Iris Exemplo','31900001112')->>'match','name','O nome sem acento avisa sobre homônimo.');
select is((select count(*) from public.clientes where telefone='31900001111'),1::bigint,'Somente um cadastro foi gravado.');
select set_config('request.jwt.claim.sub',pg_temp.f('worker')::text,true);
select is((select public.bc_maya_cadastro('open',k)->>'state' from maya_request),'unavailable','Cada ficha aberta pela conversa exige um pedido da própria conta.');
select * from finish();
rollback;
