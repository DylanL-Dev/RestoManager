'use strict';

const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const test = require('node:test');
const script = readFileSync(join(__dirname, '../service-v3-refresh.js'), 'utf8');

test('An application update refuses to reload while Live Floor has unsaved edits', async () => {
  let listener, reloaded = 0;
  let plan = {dirty:true, busy:false};
  const window = {
    RestoScreens: {hasUnsavedChanges: () => false, confirmLeaveForRefresh: async () => true},
    RestoLiveFloor: {updateState: () => plan},
    location: {href:'http://localhost/v3-connected.html', replace: () => { reloaded++; }},
  };
  const navigator = {onLine:true, serviceWorker:{
    addEventListener: (_, cb) => { listener = cb; }, getRegistration: async () => null,
  }};
  vm.runInNewContext(script, {
    window, navigator, URL, document:{getElementById: () => null, querySelector: () => null},
  });
  const reply = () => {
    let result;
    listener({data:{type:'RESTO_UPDATE_CHECK'}, ports:[{postMessage: value => { result = value; }}]});
    return result;
  };
  assert.equal(reply().dirty, true);
  assert.equal(await window.RestoAppRefresh.request({kind:'update'}), false);
  assert.equal(reloaded, 0);
  plan = {dirty:false, busy:true};
  assert.equal(reply().busy, true);
  assert.equal(await window.RestoAppRefresh.request({kind:'update'}), false);
  assert.equal(reloaded, 0);
  plan = {dirty:false, busy:false};
  assert.equal(reply().dirty, false);
  assert.equal(await window.RestoAppRefresh.request({kind:'update'}), true);
  assert.equal(reloaded, 1);
});
