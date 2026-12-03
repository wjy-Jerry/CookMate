let cameraStream=null,micStream=null,model=null,modelLoad=null,camEpoch=0,micEpoch=0,cameraBusy=false,micBusy=false;
let recognition=null,noiseInterval=0,meterSource=null,trail=[],palmSince=0,blockedUntil=0,palmUsed=false;
function deviceNote(msg){$('#deviceNote').hidden=!msg;$('#deviceNote').textContent=msg}
function syncDevices(){
 $('#camControl').innerHTML=icon('camera')+' '+(cameraBusy?'Starting camera…':S.camera?'Turn camera off':'Enable camera');
 $('#micControl').innerHTML=icon('mic')+' '+(micBusy?'Starting mic…':S.mic?'Turn mic off':'Enable microphone');
 $('#camControl').disabled=cameraBusy;$('#micControl').disabled=micBusy;
 $('#standby').hidden=S.camera;$('#camBadge').textContent=S.camera?'LIVE':'OFFLINE';$('#camBadge').classList.toggle('on',S.camera);
 $('#frameLabel').textContent=S.camera?(S.inFrame?'●   HAND IN FRAME':'○   LOOKING FOR HAND'):'●   STANDBY';
}
function refreshModes(){if(S.page==='cook'){const f=$('.modefoot');if(f){f.querySelector('.modes').outerHTML=modes();f.querySelector('p').textContent=S.noise||S.demoNoise?'High noise detected · Use tap or gesture.':S.heard?'Heard “'+S.heard+'”':'Say “Hey CookMate” to wake voice control.'}}
 if($('#miniStatus'))$('#miniStatus').textContent=gestureStatus();syncDevices()}
function loadHands(){if(window.Hands)return Promise.resolve();if(!modelLoad)modelLoad=new Promise((res,rej)=>{const script=document.createElement('script');script.src='vendor/hands/hands.js';script.onload=res;script.onerror=()=>{modelLoad=null;rej(new Error('Hand tracker could not load.'))};document.head.append(script)});return modelLoad}
function track(results){
 if(!cameraStream)return;const c=$('#landmarks'),v=$('#video'),ctx=c.getContext('2d');if(c.width!==v.videoWidth||c.height!==v.videoHeight){c.width=v.videoWidth;c.height=v.videoHeight}ctx.clearRect(0,0,c.width,c.height);
 const pts=results.multiHandLandmarks?.[0];if(S.inFrame!==!!pts){S.inFrame=!!pts;refreshModes()}if(!pts){trail=[];palmSince=0;palmUsed=false;return}
 ctx.strokeStyle='#c7efa1';ctx.lineWidth=Math.max(2,c.width/280);
 for(const chain of [[0,1,2,3,4],[0,5,6,7,8],[5,9,13,17,0],[9,10,11,12],[13,14,15,16],[17,18,19,20]]){ctx.beginPath();chain.forEach((i,j)=>ctx[j?'lineTo':'moveTo'](pts[i].x*c.width,pts[i].y*c.height));ctx.stroke()}
 const t=performance.now(),x=1-pts[9].x,y=pts[9].y;trail=trail.filter(p=>t-p.t<600);trail.push({x,y,t});const first=trail[0],dx=x-first.x;
 const open=[8,12,16,20].every(i=>Math.hypot(pts[i].x-pts[0].x,pts[i].y-pts[0].y)>1.18*Math.hypot(pts[i-2].x-pts[0].x,pts[i-2].y-pts[0].y));
 if(S.modal==='alarm'&&open&&Math.abs(dx)<.07){palmSince||=t;if(t-palmSince>=1000&&!palmUsed){palmUsed=true;gesture('palm')}}else{palmSince=0;palmUsed=false}
 if(t>blockedUntil&&t-first.t>=90&&Math.abs(dx)>.19&&Math.abs(dx)>1.6*Math.abs(y-first.y)){gesture(dx>0?'right':'left');blockedUntil=t+950;trail=[]}}
function stopCamera(){camEpoch++;cameraStream?.getTracks().forEach(t=>t.stop());cameraStream=null;$('#video').srcObject=null;$('#landmarks').getContext('2d').clearRect(0,0,$('#landmarks').width,$('#landmarks').height);S.camera=false;S.inFrame=false;trail=[];palmSince=0;cameraBusy=false;syncDevices()}
async function toggleCamera(){if(cameraBusy)return;if(cameraStream){stopCamera();deviceNote('');log('Camera off','Gesture input is unavailable.','camera');render();return}
 cameraBusy=true;syncDevices();deviceNote('');const id=++camEpoch;
 try{const st=await navigator.mediaDevices.getUserMedia({video:{facingMode:'user',width:{ideal:640},height:{ideal:480}},audio:false});if(id!==camEpoch){st.getTracks().forEach(t=>t.stop());return}cameraStream=st;const v=$('#video');v.srcObject=st;await v.play();await loadHands();
 if(!model){model=new Hands({locateFile:file=>'vendor/hands/'+file});model.setOptions({maxNumHands:1,modelComplexity:0,minDetectionConfidence:.6,minTrackingConfidence:.6});model.onResults(track)}
 await model.send({image:v});if(id!==camEpoch)return;S.camera=true;cameraBusy=false;syncDevices();render();log('Camera connected','Swipe across the mirrored view.','camera');
 st.getVideoTracks()[0].onended=()=>{if(id===camEpoch){stopCamera();deviceNote('Camera disconnected. Reconnect it or use Demo inputs.');render()}};
 async function frame(){if(id!==camEpoch)return;try{if(v.readyState>=2)await model.send({image:v});if(id===camEpoch)requestAnimationFrame(frame)}catch(e){if(id===camEpoch){stopCamera();deviceNote('Hand tracking stopped. Enable the camera to retry.');render()}}}requestAnimationFrame(frame)
 }catch(e){stopCamera();deviceNote('Camera unavailable ('+(e.name||'error')+'). Check camera access, or use Demo inputs.');log('Camera unavailable','Touch and demo gestures are available.','camera');render()}}
function stopMic(){micEpoch++;recognition?.remove();recognition=null;processor?.disconnect();if(processor)processor.onaudioprocess=null;processor=null;clearInterval(noiseInterval);meterSource?.disconnect();meterSource=null;micStream?.getTracks().forEach(t=>t.stop());micStream=null;S.mic=S.voice=S.noise=micBusy=false;S.awake=0;if(S.modal==='listen')S.modal='';syncDevices()}
function noiseMeter(st){audioCtx||=new AudioContext();audioCtx.resume().catch(()=>{});const analyser=audioCtx.createAnalyser();analyser.fftSize=1024;meterSource=audioCtx.createMediaStreamSource(st);meterSource.connect(analyser);const buf=new Float32Array(analyser.fftSize);let high=0,low=0;
 noiseInterval=setInterval(()=>{analyser.getFloatTimeDomainData(buf);const rms=Math.sqrt(buf.reduce((s,v)=>s+v*v,0)/buf.length);if(rms>.10&&!window.speechSynthesis?.speaking){high++;low=0}else{low++;high=0}const noisy=high>=10?true:low>=7?false:S.noise;if(noisy!==S.noise){S.noise=noisy;if(noisy&&S.modal==='listen'){closeModal();render()}refreshModes();log(noisy?'High noise detected':'Noise level recovered',noisy?'Use touch or gesture.':'Voice can listen again.','mic')}},200)}
async function toggleMic(){if(micBusy)return;if(micStream){stopMic();deviceNote('');log('Microphone off','','mic');render();return}
 micBusy=true;syncDevices();deviceNote('');const id=++micEpoch;
 try{micStream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:false,autoGainControl:false},video:false});S.mic=true;noiseMeter(micStream);micStream.getAudioTracks()[0].onended=()=>{if(id===micEpoch){stopMic();deviceNote('Microphone disconnected.');render()}};
 deviceNote('Loading local English speech recognition…');
 await startOfflineVoice(id);if(id!==micEpoch)return;
 deviceNote('');S.voice=true;
 micBusy=false;syncDevices();log('Microphone connected','Kitchen noise monitoring is on.','mic');render()
 }catch(e){stopMic();deviceNote('Microphone or local speech model unavailable ('+e.name+'). Check permission or use Demo inputs.');log('Microphone unavailable','Touch and demo voice are available.','mic');render()}}
window.addEventListener('pagehide',()=>{stopCamera();stopMic();stopAlarm()});syncDevices();