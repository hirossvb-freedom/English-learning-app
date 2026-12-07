const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const code = fs.readFileSync(path.join(__dirname, '../speech.js'), 'utf8');
const voice = (lang = 'en-US', localService = true, name = 'Test English') => ({lang, localService, name, voiceURI: name});

function setup(initial = []) {
  let now = 0, id = 0, available = initial;
  const timers = new Map(), spoken = [], events = new Map();
  const clock = {
    setTimeout(fn, ms) { const key = ++id; timers.set(key, {fn, time: now + ms}); return key; },
    clearTimeout(key) { timers.delete(key); },
    tick(ms) {
      const end = now + ms;
      for (;;) {
        const next = [...timers].sort((a,b) => a[1].time - b[1].time)[0];
        if (!next || next[1].time > end) break;
        now = next[1].time; timers.delete(next[0]); next[1].fn();
      }
      now = end;
    },
    now() { return now; }
  };
  const synth = {
    speaking: false, pending: false, paused: false, cancels: 0, resumes: 0,
    getVoices() { return available; },
    addEventListener(name, fn) { events.set(name, fn); },
    speak(u) { this.speaking = true; spoken.push(u); if (this.behavior) this.behavior(u); },
    cancel() { this.cancels++; this.speaking = false; this.pending = false; },
    resume() { this.resumes++; this.paused = false; }
  };
  class Utterance { constructor(text) { this.text = text; } }
  const context = vm.createContext({setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout});
  vm.runInContext(code + ';globalThis.Player=EnglishSpeechPlayer;', context);
  const player = new context.Player(synth, Utterance);
  return {player, synth, spoken, clock, context, Utterance,
    setVoices(v) { available = v; }, emitVoices() { events.get('voiceschanged')(); }};
}

test('selects an installed US voice, including en_US, synchronously in the click', () => {
  const us = voice('en_US', true, 'Local US'), gb = voice('en-GB', true, 'Local UK');
  const h = setup([voice('ja-JP'), voice('en-US', false, 'Remote'), gb, us]);
  h.player.speak('Hello');
  assert.equal(h.spoken.length, 1);
  assert.equal(h.spoken[0].voice, us);
  assert.equal(h.spoken[0].lang, 'en-US');
  assert.equal(h.synth.cancels, 0);
});
test('uses another installed English voice when no US voice is available', () => {
  const gb = voice('en-GB', true); const h = setup([gb]);
  h.player.speak('Hello'); assert.equal(h.spoken[0].voice, gb);
});
test('waits for voices loaded after the first click', () => {
  const h = setup(); const errors = [];
  h.player.speak('Hello', {onError: e => errors.push(e.error)});
  h.clock.tick(600); assert.equal(h.spoken.length, 0);
  h.setVoices([voice()]); h.emitVoices(); h.clock.tick(200);
  assert.equal(h.spoken.length, 1); assert.equal(errors.length, 0);
});
test('refreshes the settings list when voiceschanged fires', () => {
  const h = setup(); let changes = 0;
  h.player.onVoicesChanged = () => changes++;
  h.setVoices([voice()]); h.emitVoices();
  assert.equal(changes, 1); assert.equal(h.player.voices().length, 1);
});
test('does not send lesson text to online or unknown voices without opt-in', () => {
  for (const localService of [false, undefined]) {
    const v = voice(); v.localService = localService; const h = setup([v]); let error;
    h.player.speak('Private lesson', {voiceURI: v.voiceURI, onError: e => error=e.error});
    h.clock.tick(3000);
    assert.equal(h.spoken.length, 0); assert.equal(error, 'no-local-voice');
  }
});
test('explicit online opt-in allows a selected browser voice', () => {
  const remote = voice('en-US', false, 'Online English'); const h = setup([voice(), remote]);
  h.player.speak('Public test', {allowOnline: true, voiceURI: remote.voiceURI});
  assert.equal(h.spoken[0].voice, remote);
});
test('a removed saved voice falls back to an available local voice', () => {
  const h=setup([voice()]); h.player.speak('Hello',{voiceURI:'Missing voice'});
  assert.equal(h.spoken.length,1);
});
test('reports missing English voices instead of selecting a Japanese voice', () => {
  const h = setup([voice('ja-JP')]); let error;
  h.player.speak('Hello', {onError: e => error=e.error}); h.clock.tick(3000);
  assert.equal(error, 'no-english-voice'); assert.equal(h.spoken.length, 0);
});
test('leaving a card while waiting never starts its audio later', () => {
  const h = setup(); let callbacks=0;
  h.player.speak('Old card', {onEnd:()=>callbacks++,onError:()=>callbacks++});
  h.player.cancel(); h.setVoices([voice()]); h.emitVoices(); h.clock.tick(10000);
  assert.equal(h.spoken.length,0); assert.equal(callbacks,0);
});
test('old completion/error callbacks cannot finish a replacement request', () => {
  const h=setup([voice()]); let old=0,newEnd=0;
  h.player.speak('Old',{onEnd:()=>old++,onError:()=>old++});
  const oldEnd=h.spoken[0].onend,oldError=h.spoken[0].onerror;
  h.player.speak('New',{onEnd:()=>newEnd++});
  oldEnd();oldError({error:'interrupted'});
  h.spoken[1].onstart(); h.spoken[1].onend();
  assert.equal(old,0);assert.equal(newEnd,1);
});
test('retries another permitted voice if the first is unavailable before start', () => {
  const a=voice('en-US',true,'A'),b=voice('en-US',true,'B'); const h=setup([a,b]);
  h.player.speak('Hello'); h.spoken[0].onerror({error:'voice-unavailable'});
  assert.equal(h.spoken.length,2);assert.equal(h.spoken[1].voice,b);
});
test('does not retry after speech has started or bypass a user-gesture error', () => {
  for(const started of [false,true]){
    const h=setup([voice('en-US',true,'A'),voice('en-US',true,'B')]);let error;
    h.player.speak('Hello',{onError:e=>error=e.error});
    if(started)h.spoken[0].onstart();
    h.spoken[0].onerror({error:started?'synthesis-failed':'not-allowed'});
    assert.equal(h.spoken.length,1);assert.equal(error,started?'synthesis-failed':'not-allowed');
  }
});
test('a stalled engine times out and accepts a fresh click', () => {
  const h=setup([voice()]);let error;
  h.player.speak('Hello',{onError:e=>error=e.error});h.clock.tick(6000);
  assert.equal(error,'start-timeout');assert.equal(h.player.active,null);
  h.player.speak('Try again');assert.equal(h.spoken.length,2);
});
test('starts the response timer only after actual playback ends', () => {
  const h=setup([voice()]);let ends=0,error;
  h.player.speak('Hello',{onEnd:()=>ends++,onError:e=>error=e.error});
  h.spoken[0].onend();assert.equal(ends,0);assert.equal(error,'synthesis-failed');
  h.player.speak('Hello',{onEnd:()=>ends++});
  h.spoken[1].onstart();assert.equal(ends,0);h.spoken[1].onend();assert.equal(ends,1);
});
test('a long utterance at a slower rate is not cut off by the old short timeout', () => {
  const h=setup([voice()]);let error;
  h.player.speak('Hello '.repeat(100),{rate:0.75,onError:e=>error=e.error});
  h.spoken[0].onstart();h.clock.tick(90000);assert.equal(error,undefined);
  h.clock.tick(40000);assert.equal(error,'playback-timeout');
});
test('resumes a paused engine and handles an unsupported browser', () => {
  const h=setup([voice()]);h.synth.paused=true;h.player.speak('Hello');assert.equal(h.synth.resumes,1);
  let error;new h.context.Player(null,null).speak('Hello',{onError:e=>error=e.error});assert.equal(error,'unsupported');
});

test('app loads existing decks, shows helpful errors, and keeps failed audio unmastered', () => {
  const h=setup([voice('en-US',false,'Online')]);
  const elements=new Map();
  function element(id=''){
    return {id,value:'',checked:false,disabled:false,selectedIndex:0,textContent:'',style:{},children:[],
      classList:{add(){},remove(){},contains(){return false}},
      replaceChildren(...c){this.children=c},append(...c){this.children.push(...c)},add(c){this.children.push(c)},
      addEventListener(){},showModal(){},close(){}};
  }
  const saved={extra:[{id:'test-1',en:'Hello world.',ja:'こんにちは',cat:'Test',src:'Synthetic test'}],
    progress:{},config:{threshold:4,rate:1,autoplay:true,voice:'Online',allowOnline:true}};
  const storage=new Map([['realEnglishV1',JSON.stringify(saved)]]);
  Object.assign(h.context,{
    window:{speechSynthesis:h.synth,SpeechSynthesisUtterance:h.Utterance},
    document:{getElementById(id){if(!elements.has(id))elements.set(id,element(id));return elements.get(id)},
      createElement:()=>element(),createTextNode:t=>t,addEventListener(){},querySelector(){return null}},
    Option:function(text,value){this.text=text;this.value=value},
    localStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v)},
    location:{protocol:'http:'},navigator:{},performance:{now:h.clock.now},confirm:()=>false,alert(){}
  });
  const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
  vm.runInContext(html.match(/<script>\s*([\s\S]*?)<\/script>/)[1],h.context);
  assert.equal(elements.get('launchNotice').style.display,'none');
  assert.equal(elements.get('totals').textContent,'全 1 問 · 復習 1 問');
  vm.runInContext('startSession()',h.context);h.clock.tick(2200);
  assert.equal(h.spoken.length,0); // A backup flag must never grant online consent.
  assert.match(elements.get('audioStatus').textContent,/端末内の英語音声/);
  vm.runInContext('grade(true)',h.context);
  assert.equal(JSON.parse(storage.get('realEnglishV1')).progress['test-1'].status,'slow');
});
