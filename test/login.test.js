import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { transformWithEsbuild } from 'vite';
import { loginEmail, recoveryEmail } from '../src/login.js';

const source = await readFile(new URL('../supabase/functions/create-book-login/index.ts',import.meta.url),'utf8');
const { code } = await transformWithEsbuild(source,'index.ts',{ loader:'ts',target:'esnext' });
const { createLogin } = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));

test('email accounts still work and IDs are case-insensitive without recovery email',()=>{
  assert.equal(loginEmail(' Floor_2 '),'floor_2@users.cuttingbook.invalid');
  assert.equal(recoveryEmail(' name@example.com '),'name@example.com');
  assert.throws(()=>loginEmail('Bad ID'));
  assert.throws(()=>recoveryEmail('floor_2'));
  assert.throws(()=>recoveryEmail(loginEmail('floor_2')));
});

test('server validates the caller and role, allows only staff or viewer, and never returns passwords',async ()=>{
  const env = { get:name=>({ SUPABASE_URL:'https://test.invalid',SUPABASE_ANON_KEY:'public',SUPABASE_SERVICE_ROLE_KEY:'server' })[name] };
  const draft = { display_name:'Floor team',login_id:' Floor_2 ',role:'staff',password:'test-only-unshared',creator:'wrong',app_metadata:{ role:'admin' } };
  let writes=0;
  async function run({ actor='admin',patch={},duplicate=false,token='Bearer admin-session' }={}) {
    const request = new Request('https://test.invalid',{ method:'POST',headers:{ authorization:token },body:JSON.stringify({ ...draft,...patch }) });
    const mock = async (url,options)=>{
      if(url.endsWith('/admin/users/checked-id')) {
        assert.equal(options.headers.apikey,'server');
        return Response.json({id:'checked-id'});
      }
      if(url.endsWith('/admin/users')){
        writes++;
        assert.equal(options.headers.apikey,'server');
        const body=JSON.parse(options.body);
        assert.deepEqual(body,{ email:loginEmail('floor_2'),email_confirm:true,password:draft.password,
          app_metadata:{ cutting_member:{ creator:'checked-id',display_name:'Floor team',login_id:'floor_2',role:patch.role || 'staff' } } });
        if(duplicate) return Response.json({error_code:'email_exists'},{status:422});
        return Response.json({id:'employee'});
      }
      assert.equal(options.headers.apikey,'public');
      assert.equal(options.headers.authorization,token);
      if(url.endsWith('/user')) return Response.json({id:'checked-id'},{status:actor ? 200 : 401});
      if(url.endsWith('/my_role')) return Response.json(actor);
      if(url.endsWith('user_id=eq.employee'))return Response.json([{login_id:'floor_2',role:patch.role || 'staff',active:true}]);
      throw Error('Unexpected request');
    };
    const response = await createLogin(request,env,mock);
    assert.ok(!(await response.text()).includes(draft.password));
    return response.status;
  }
  assert.equal(await run({token:''}),401);
  assert.equal(await run({patch:{check:true}}),200);
  assert.equal(await run({actor:'staff',patch:{check:true}}),403);
  assert.equal(await run({actor:null}),401);
  for (const actor of ['staff','viewer']) assert.equal(await run({actor}),403);
  for (const patch of [{ role:'admin' },{ password:'short' },{ login_id:'a@b.com' },{ display_name:' ' }])
    assert.equal(await run({patch}),400);
  assert.equal(writes,0);
  assert.equal(await run(),201);
  assert.equal(await run({patch:{role:'viewer'}}),201);
  assert.equal(await run({duplicate:true}),409);
  assert.equal(writes,3);
});
