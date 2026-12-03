let voiceModelTask=null,processor=null;
function getVoiceModel(){if(!voiceModelTask)voiceModelTask=(async()=>{if(!window.Vosk)await new Promise((resolve,reject)=>{const js=document.createElement('script');js.src='vendor/vosk/vosk.js';js.onload=resolve;js.onerror=reject;document.head.append(js)});return new Promise((resolve,reject)=>{
 const instance=new Vosk.Model(new URL('vendor/vosk/english.tar.gz',location.href).href,-1);
 const fail=()=>{clearTimeout(timeout);instance.terminate();reject(new Error('Local speech model failed to start'))};
 const timeout=setTimeout(fail,90000);
 instance.on('error',fail);
 instance.on('load',msg=>{clearTimeout(timeout);if(msg.result)resolve(instance);else fail()})
})})().catch(err=>{voiceModelTask=null;throw err});return voiceModelTask}
async function startOfflineVoice(epoch){const model=await getVoiceModel();if(epoch!==micEpoch)return;
 const commands=['hey cook mate','next step','previous step','go back','repeat','set a timer for','change the timer to','pause the timer','resume the timer','cancel the timer','stop the timer','confirm','yes','retry','again','cancel','seconds minutes hours second minute hour','a an and','twenty thirty forty fifty sixty',numberWords.join(' '),'[unk]'];
 const rec=new model.KaldiRecognizer(audioCtx.sampleRate,JSON.stringify(commands));recognition=rec;rec.setWords(true);
 rec.on('result',({result})=>{if(epoch!==micEpoch||!result.text)return;const words=result.result||[];const conf=words.length?Math.min(...words.map(w=>w.conf??1)):1;speech(result.text,conf)});
 rec.on('partialresult',({result})=>{if(epoch===micEpoch&&S.modal==='listen'&&result.partial){S.heard=result.partial;const notice=$('#overlay .notice');if(notice)notice.textContent=S.heard}});
 processor=audioCtx.createScriptProcessor(4096,1,1);processor.onaudioprocess=e=>{if(!window.speechSynthesis?.speaking&&Date.now()>lastSpokenUntil)rec.acceptWaveform(e.inputBuffer)};
 meterSource.connect(processor);processor.connect(audioCtx.destination)
}