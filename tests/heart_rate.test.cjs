// Simulate continuous notifications, a disconnect and manual entries with a virtual clock.
const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

test("continuous BPM updates do not postpone analysis or override manual intensity", async () => {
  const root = path.resolve(__dirname, "..");
  const html = fs.readFileSync(path.join(root, "templates/index.html"), "utf8");
  const elements = {};
  for (const [,id] of html.matchAll(/ id="([^"]+)"/g)) {
    elements[id] = {style:{}, value:"", classList:{add(){},remove(){},toggle(){}},
      setAttribute(){}, addEventListener(event,fn){this[event]=fn;}, removeEventListener(){}};
  }
  const select = elements["workout-intensity-select"];
  select.value = "rest";
  let time = 1000, index = 0;
  const timers = new Map(), calls = [];
  const characteristic = {async startNotifications(){},async stopNotifications(){},
    addEventListener(event,fn){this[event]=fn;},removeEventListener(){}};
  const service = {async getCharacteristic(){return characteristic;}};
  const device = {addEventListener(){},removeEventListener(){},gatt:{
    connected:true, async connect(){return {getPrimaryService:async()=>service};}, disconnect(){}}};
  const context = {
    console,window:{},document:{getElementById:id=>elements[id]},
    navigator:{bluetooth:{requestDevice:async()=>device}},
    Date:{now:()=>time}, setTimeout(fn,delay){timers.set(++index,[fn,time+delay]);return index;},
    clearTimeout(key){timers.delete(key);},
    async fetch(url,options) {
      assert.equal(url,"/analyze-hr");
      const count = JSON.parse(options.body).readings.length;
      calls.push(count);
      return {ok:true,json:async()=>({avgBpm:160, minBpm:160,maxBpm:160,exertionScore:76,
        inferredIntensity:"high",zones:{rest:0,warmup:0,fatBurn:0,cardio:count,peak:0}})};
    }
  };
  vm.runInNewContext(fs.readFileSync(path.join(root,"static/heart_rate.js"),"utf8"),context);
  await elements["hr-connect-btn"].click();
  for (let i=0;i<90;i++) {
    const value=new DataView(Uint8Array.of(0,160).buffer);
    characteristic.characteristicvaluechanged({target:{value}});
    time+=1000;
    for(const [id,[fn,at]] of timers) if(at<=time){timers.delete(id);await fn();}
  }
  assert.equal(calls[0],30);
  assert.ok(calls.length>5);
  assert.equal(select.value,"rest");
  assert.match(elements["hr-zone-times"].innerHTML,/readings/);
  elements["hr-apply-btn"].onclick();
  assert.equal(select.value,"high");
  await elements["hr-disconnect-btn"].click();
  assert.equal(calls.at(-1),90);
  elements["hr-reset"].onclick();
  assert.equal(context.window._hrGetReadings().length,0);
  elements["hr-manual-bpm"].value="120";
  elements["hr-manual-log-btn"].click();
  assert.equal(calls.at(-1),1);
});
