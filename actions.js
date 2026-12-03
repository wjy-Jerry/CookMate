function resetTimer(){stopAlarm();timer={state:'ready',duration:step()[2],left:step()[2],origin:S.step,end:0}}
function runTimer(seconds,origin=S.step){stopAlarm();timer={state:'running',duration:seconds,left:seconds,end:Date.now()+seconds*1000,origin};log('Timer started',timeText(seconds),'time')}
function pauseTimer(){timer.left=remaining();timer.state='paused';log('Timer paused',timeText(timer.left),'time')}
function resumeTimer(){timer.end=Date.now()+timer.left*1000;timer.state='running';log('Timer resumed',timeText(timer.left),'time')}
function move(d){if(S.step+d<0)return;if(S.step+d>5){S.modal='finish';return}S.step+=d;if(timer.state==='ready')resetTimer();log('Step '+(S.step+1)+' of 6',step()[0],'book');say(step()[0]+'. '+step()[1])}
function practiceNext(){if(S.practice===5){if(S.practiceFrom==='detail'){S.page='cook';S.step=0;resetTimer();S.heard='';log('Cooking started',R().name,'chef');say(step()[0]+'. '+step()[1])}else S.page=S.practiceFrom;return}S.practice=S.practice===1||S.practice===3?S.practice+2:S.practice+1}
function closeModal(){if(editing?.running)resumeTimer();editing=null;S.modal='';S.pending=null;S.awake=0}
async function act(a){
 if(a==='camera'){await toggleCamera();return}if(a==='mic'){if(S.page==='cook'&&S.voice&&document.activeElement?.closest('.modes')){if(S.noise||S.demoNoise){log('High noise','Use touch or gesture.');return}listen();render();return}await toggleMic();return}
 if(a.startsWith('tab-')){S.tab=a.slice(4);panel();return}
 if(a==='sim-noise'){S.demoNoise=!S.demoNoise;log('Demo · '+(S.demoNoise?'High noise':'Noise cleared'),'Simulated environment','mic');refreshModes();panel();return}
 if(a.startsWith('sim-')){gesture(a.slice(4),true);return}
 if(a==='guide'){if(S.modal&&S.modal!=='guide'){log('Finish the current prompt','The guide is available after you close it.');return}S.modal='guide'}
 else if(a==='close'||a==='edit-cancel')closeModal();
 else if(a.startsWith('save-')){let i=+a.slice(5);saved.has(i)?saved.delete(i):saved.add(i);try{localStorage.cookmateSaved=JSON.stringify([...saved])}catch{}}
 else if(a.startsWith('cat-'))S.category=a.slice(4);
 else if(a.startsWith('recipe-')){S.returnTo=S.page;S.page='detail';S.r=+a.slice(7);S.serves=2}
 else if(['home','recipes','profile'].includes(a)){S.page=a;S.query=''}
 else if(a==='back-detail')S.page=S.returnTo||'home';
 else if(a==='minus'||a==='plus')S.serves=Math.max(1,Math.min(12,S.serves+(a==='plus'?1:-1)));
 else if(['practice','start'].includes(a)){S.practiceFrom=S.page;S.practice=0;S.page='practice';S.heard='';S.awake=0;log('Quick practice','Touch, voice and gesture','hand')}
 else if(a==='practice-back'){if(!S.practice)S.page=S.practiceFrom;else S.practice=([2,4].includes(S.practice)?S.practice-1:S.practice===3?1:S.practice===5?3:0)}
 else if(a==='practice-next')practiceNext();
 else if(a==='skip'){if(S.practice===1)S.practice=3;else if(S.practice===0)S.practice=1;else if(S.practice===2)S.practice=3;else if(S.practice===5)practiceNext();else S.practice=5}
 else if(a==='edit'){editing={running:timer.state==='running',wasReady:timer.state==='ready',value:remaining()};if(editing.running)pauseTimer();S.modal='edit'}
 else if(a==='edit-ok'){const fields=[...document.querySelectorAll('.fields input')];if(fields.some(f=>!f.reportValidity()))return;const v=fields.reduce((sum,f)=>sum*60+Number(f.value),0);if(!v){fields[2].setCustomValidity('Choose at least one second.');fields[2].reportValidity();return}runTimer(v);editing=null;S.modal=''}
 else if(a==='timer-action'){if(timer.state==='running')pauseTimer();else if(timer.state==='paused')resumeTimer();else runTimer(timer.duration)}
 else if(a==='cancel-timer'){S.heard='Cancel the timer';S.pending={action:'cancel'};S.modal='confirm'}
 else if(a==='stop-alarm'){resetTimer();S.modal='';log('Alarm stopped','Cooking session stays open.','time')}
 else if(a==='add-minute'){runTimer(60,timer.origin);S.modal=''}
 else if(a==='alarm-next'){resetTimer();S.modal='';move(1)}
 else if(a==='next'||a==='prev')move(a==='next'?1:-1);
 else if(a==='repeat'){say(step()[0]+'. '+step()[1]);log('Instruction repeated',step()[0],'repeat')}
 else if(a==='confirm'){const p=S.pending;S.pending=null;S.modal='';S.awake=0;editing=null;if(p)execute(p)}
 else if(a==='retry')listen();
 else if(a==='tap'){log('Touch available','Use the step and timer controls.','hand');return}
 else if(a==='end')S.modal='end';
 else if(a==='end-ok'){const finished=S.modal==='finish';resetTimer();S.page='home';S.modal='';S.heard='';S.awake=0;S.pending=null;S.step=0;window.speechSynthesis?.cancel();log(finished?'Recipe complete':'Session ended',R().name,'chef')}
 render()}
function listen(){S.pending=null;S.heard='';S.modal='listen';S.awake=Date.now()+15000;log('Listening','Say a cooking command.','mic')}
const numberWords='zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
function parseDuration(t){let total=0;let m;const re=/\b((?:\d+|a|an|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty)(?:[- ](?:one|two|three|four|five|six|seven|eight|nine))?)\s*(hours?|minutes?|seconds?)\b/g;while((m=re.exec(t))){let n=0;for(const w of m[1].split(/[ -]/)){const tens={twenty:20,thirty:30,forty:40,fifty:50,sixty:60,a:1,an:1};const x=/^\d+$/.test(w)?+w:tens[w]??numberWords.indexOf(w);if(x<0)return 0;n+=x}total+=n*(m[2][0]==='h'?3600:m[2][0]==='m'?60:1)}return total>0&&total<86400?total:0}
function intent(t){if(/\b(set|change|start|adjust|update)\b/.test(t)&&/timer/.test(t)){const seconds=parseDuration(t);return seconds?{action:'set',seconds,label:'Set timer to '+timeText(seconds)}:null}
 for(const [re,action,label] of [[/\bnext\b/,'next','Next step'],[/\b(previous|back)\b/,'prev','Previous step'],[/\brepeat\b/,'repeat','Repeat'],[/\bpause\b/,'pause','Pause timer'],[/\bresume\b/,'resume','Resume timer'],[/\b(cancel|stop)\b.*timer/,'cancel','Cancel timer']])if(re.test(t))return {action,label};return null}
function execute(p){if(p.action==='set'){runTimer(p.seconds);say('Timer set for '+timeText(p.seconds))}
 else if(p.action==='cancel'){resetTimer();log('Timer cancelled','','time');say('Timer cancelled')}
 else if(p.action==='pause'&&timer.state==='running')pauseTimer();else if(p.action==='resume'&&timer.state==='paused')resumeTimer();
 else if(['next','prev','repeat'].includes(p.action)){if(p.action==='repeat')act('repeat');else move(p.action==='next'?1:-1)}
 else log('Timer is '+timer.state,'No timer change.','time')}
function speech(raw,conf=1,sim=false){const t=raw.toLowerCase().replace(/[.,!?]/g,' ').replace(/\s+/g,' ').trim();const wake=/\bhey\s+cook\s*mate\b/.exec(t);
 if(S.demoNoise||S.noise){log('Voice paused','High noise · use touch or gesture.','mic');return}
 if(S.page==='practice'&&S.practice===1&&wake&&!S.modal){S.practice=2;log(sim?'Demo · Voice recognized':'Voice recognized',raw,'mic');render();return}
 if(S.page!=='cook'){if(sim)log('Demo · Voice input','Start voice practice or cooking first.','mic');return}
 if(['confirm','unclear'].includes(S.modal)){if(/\b(yes|confirm)\b/.test(t)&&S.pending)act('confirm');else if(/\b(retry|again)\b/.test(t))act('retry');else if(/\bcancel\b/.test(t))act('close');return}
 if(S.modal&&S.modal!=='listen'){if(S.modal==='alarm'&&/stop|cancel/.test(t)&&(wake||sim))act('stop-alarm');return}
 if(!wake&&Date.now()>S.awake){if(sim)log('Wake phrase needed','Start with “Hey CookMate”.','mic');return}
 const cmd=wake?t.slice(wake.index+wake[0].length).trim():t;listen();if(!cmd){render();return}S.heard=raw;let p=intent(cmd);S.awake=0;log(sim?'Demo · Voice heard':'Voice heard',raw,'mic');
 if(!p||conf<.7||/\bor\b|\[unk\]/.test(cmd)||(/\bnext\b/.test(cmd)&&/\b(previous|back)\b/.test(cmd))){S.pending=p||(/neck|text/.test(cmd)?{action:'next',label:'Next step'}:null);S.modal='unclear'}
 else if(['set','cancel'].includes(p.action)){S.pending=p;S.modal='confirm';say(p.label+'. Confirm?')}
 else{S.modal='';execute(p)}render()}
function gesture(dir,sim=false){let prefix=sim?'Demo · ':'';if(S.page==='practice'&&S.practice===3&&!S.modal&&dir!=='palm'){S.practice=4;log(prefix+'Gesture recognized','Directional swipe','gesture');render();return}
 if(S.page==='cook'&&S.modal==='alarm'&&dir==='palm'){act('stop-alarm');log(prefix+'Palm recognized','Alarm silenced','gesture');return}
 if(S.page==='cook'&&!S.modal&&dir!=='palm'){log(prefix+'Swipe '+dir,'Hand gesture','gesture');act(dir==='right'?'next':'prev');return}
 if(sim)log('Demo · Gesture input',dir==='palm'?'Hold palm silences an active alarm.':'Swipe during gesture practice or cooking.','gesture')}
document.addEventListener('click',e=>{const b=e.target.closest('button[data-act]');if(!b||b.disabled)return;if(!audioCtx){try{audioCtx=new AudioContext();audioCtx.resume().catch(()=>{})}catch{}}act(b.dataset.act)});
document.addEventListener('submit',e=>{if(e.target.id==='demoForm'){e.preventDefault();const input=$('#transcript');speech(input.value,1,true);input.value=''}});
document.addEventListener('input',e=>{if(e.target.id==='search'){S.query=e.target.value;$('#results').innerHTML=cards(matches())}if(e.target.closest('.fields')){document.querySelectorAll('.fields input').forEach(f=>f.setCustomValidity(''));$('#ring').textContent=timeText([...document.querySelectorAll('.fields input')].reduce((s,f)=>s*60+Number(f.value),0))}});
setInterval(()=>{if(timer.state==='running'&&S.page==='cook'){const n=remaining();if($('#clock'))$('#clock').textContent=timeText(n);if(!n){timer.state='done';timer.left=0;S.pending=null;S.awake=0;S.modal='alarm';tone();alarmLoop=setInterval(()=>tone(780),1400);log('Time’s up!',R().steps[timer.origin][0],'bell');render()}}if(S.modal==='listen'&&Date.now()>S.awake){S.modal='unclear';S.pending=null;S.heard||='No command heard';render()}},200);
log('Kitchen ready','Choose a recipe to begin.','chef');render();