import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {canOpenCreation,requireRole,installSessionGuard} from '../../gestao/js/auth.js';
import {destinationForRole} from '../../gestao/js/routes.js';

function fake(role,flag,active=true) {
  const profile={user_id:'demo',active,role,pode_acessar_criacao:flag};
  return {profile,auth:{getSession:async()=>({data:{session:{user:{id:'demo'}}}}),signOut:async()=>{}},
    from(table){assert.equal(table,'staff_profiles');return this;},
    select(fields){assert.ok(fields.split(',').includes('pode_acessar_criacao'));return this;},
    eq(k,v){assert.equal(k,'user_id');assert.equal(v,'demo');return this;},
    maybeSingle:async()=>({data:{...profile}})};
}
test('dual access retains the administrator role and default landing',async()=>{
  const client=fake('admin',true);
  const fail=()=>assert.fail('Unexpected redirect');
  assert.equal((await requireRole('admin',client,fail)).role,'admin');
  const creation=await requireRole('admin_criacao',client,fail);
  assert.equal(creation.role,'admin');
  assert.equal(destinationForRole(creation.role),'../admin/');
  assert.equal(canOpenCreation(creation),true);
});
test('workspace grant is explicit, role-specific and never elevates a session',async()=>{
  for(const [role,grant,active,route] of [
    ['admin',false,true,'admin_criacao'],['admin',undefined,true,'admin_criacao'],
    ['admin','true',true,'admin_criacao'],['admin',true,false,'admin_criacao'],
    ['colaborador',true,true,'admin_criacao'],['admin_criacao',true,true,'admin'],
    ['admin',true,true,'colaborador'],['admin',true,true,'unknown']]){
      const redirects=[];
      assert.equal(await requireRole(route,fake(role,grant,active),url=>redirects.push(url)),null);
      assert.deepEqual(redirects,['../login/']);
  }
  assert.equal((await requireRole('admin_criacao',fake('admin_criacao',false))).role,'admin_criacao');
});
test('withdrawal removes the authorized view on the next check',async()=>{
  const client=fake('admin',true), redirects=[];
  const profile=await requireRole('admin_criacao',client);
  const app={hidden:false,replaceChildren(){this.cleared=true;}};
  const guard=installSessionGuard({client,profile,app,view:{location:{replace:url=>redirects.push(url)}}});
  assert.equal(await guard.authorize(),true);
  client.profile.pode_acessar_criacao=false;
  assert.equal(await guard.authorize(),false);
  assert.equal(app.hidden,true);
  assert.equal(app.cleared,true);
  assert.deepEqual(redirects,['../login/']);
});
test('both panel links start hidden and are only exposed to dual access',()=>{
  const html=area=>readFileSync(new URL('../../gestao/'+area+'/index.html',import.meta.url),'utf8');
  assert.ok(html('admin').includes('href="../criacao/" id="openCreation" hidden'));
  assert.ok(html('admin').includes('if(canOpenCreation(profile))'));
  assert.ok(html('admin').includes("getElementById('openCreation').hidden=false"));
  assert.ok(html('criacao').includes('href="../admin/" id="openAdmin" hidden'));
  assert.ok(html('criacao').includes("getElementById('openAdmin').hidden=profile.role!=='admin'"));
});
