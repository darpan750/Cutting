import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';
import { findRepeatLots, photoLoader } from '../src/repeat.js';

function database(replies) {
  const requests = [];
  const client = createClient('https://test.invalid','test-key',{
    auth:{ persistSession:false,autoRefreshToken:false,detectSessionInUrl:false },
    global:{ fetch:async url => {
      const request = new URL(url);
      requests.push(request.searchParams);
      const data = replies.shift().map(lot_no => ({ lot_no }));
      return Response.json(data);
    } },
  });
  return { client,requests };
}

test('suggestions search active lot numbers, prioritize prefixes and exclude the current lot', async () => {
  const { client,requests } = database([['AB','AB-2','AB-5'],['1-AB','2-AB','AB','AB-2','AB-5','C-AB']]);
  const controller = new AbortController();
  assert.deepEqual(await findRepeatLots(client,'  ','',controller.signal),[]);
  const items = await findRepeatLots(client,' ab ',' ab-2 ',controller.signal);
  assert.deepEqual(items.map(r => r.lot_no),['AB','AB-5','1-AB','2-AB','C-AB']);
  assert.equal(requests.length,2);
  assert.deepEqual(requests[0].getAll('lot_no'),['neq.AB-2','like.AB%']);
  assert.deepEqual(requests[1].getAll('lot_no'),['neq.AB-2','like.%AB%']);
  assert.equal(requests[0].get('archived'),'eq.false');
  assert.equal(requests[0].get('limit'),'6');
  assert.equal(requests[0].get('select'),'lot_no,sort_no,fit,belt_type,cutting_date,design_photo_id,design_photo_2_id');
});

test('six prefix hits need one query, wildcard characters are treated as literal text', async () => {
  const { client,requests } = database([['1','10','11','12','13','14'],['A_%*','A_%2'],[]]);
  const { signal } = new AbortController();
  assert.equal((await findRepeatLots(client,'1','',signal)).length,6);
  assert.equal(requests.length,1);
  assert.deepEqual(await findRepeatLots(client,'a_%*','',signal),[{ lot_no:'A_%*' }]);
  assert.ok(requests[1].getAll('lot_no').includes('like.A\\_\\%_%'));
});

test('repeat preview and autofill share photo requests, retry missing images and respect version changes', async () => {
  let calls = 0;
  const getPhoto = photoLoader(async (name,{lot,photo_id}) => {
    calls++;
    assert.equal(name,'design_photo');
    assert.equal(lot,'A');
    return calls === 1 ? null : photo_id;
  });
  assert.equal(await getPhoto('A','one'),null);
  const request = getPhoto('A','one');
  assert.equal(getPhoto('A','one'),request);
  assert.equal(await request,'one');
  assert.equal(await getPhoto('A','two'),'two');
  assert.equal(calls,3);
});
