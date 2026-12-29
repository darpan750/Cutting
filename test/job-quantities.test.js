import test from 'node:test';
import assert from 'node:assert/strict';
import {jobQuantities} from '../src/job-quantities.js';

test('calendar days, regular plus balance, and signed shortage',()=>{
  const card={issued_on:'2026-11-04',inward_on:'2026-12-24',inward_pieces:'245',samples:'2'};
  assert.deepEqual(jobQuantities(card,240+11),{days:50,outward:251,inward:245,samples:2,short:4});
  assert.equal(jobQuantities({...card,samples:'6'},251).short,0);
  assert.equal(jobQuantities({...card,inward_pieces:''},251).short,null);
  assert.equal(jobQuantities({...card,inward_on:card.issued_on},251).days,0);
  assert.equal(jobQuantities({inward_pieces:'0'},251).short,251);
  assert.equal(jobQuantities({inward_pieces:'252'},251).short,-1);
  assert.equal(jobQuantities({issued_on:card.issued_on},251).days,null);
  assert.equal(jobQuantities({},251).short,null);
});
