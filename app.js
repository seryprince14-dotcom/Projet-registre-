const $ = (s, root=document) => root.querySelector(s);
const $$ = (s, root=document) => [...root.querySelectorAll(s)];
const STORE_KEY = "SGRregistre.workspace.v2";
const DEFAULT_STATE = { meetings: [], tasks: [], globalChat: [] };
let state = loadState(), activeView = "home", currentMeeting = null, detailTab = "summary";
let recording = null, recordingStartedAt = 0, recordingTicker = null, currentGlobalBusy = false, currentDetailBusy = false;
let aiConfigured = false;

function loadState(){
  try {
    const saved=localStorage.getItem(STORE_KEY);
    if(saved)return {...DEFAULT_STATE,...JSON.parse(saved)};
    // Migration douce de l'ancien SGR REGISTRE (clé cr-reunions-v1).
    const legacy=JSON.parse(localStorage.getItem("cr-reunions-v1")||"null");
    if(legacy){
      const meetings=(legacy.notes||[]).map(n=>({
        id:String(n.id||crypto.randomUUID?.()||Date.now()+Math.random()),title:n.title||"Réunion importée",
        transcript:n.transcript||"",duration:Number(n.dur||0),source:"import",createdAt:Number(n.date||Date.now()),
        favorite:!!n.fav,summary:n.resume||"",topics:[],decisions:n.decisions||[],actions:n.actions||[],
        questions:[],risks:[],chat:n.chat||[]
      }));
      const tasks=(legacy.todos||[]).map((t,i)=>({id:String(i)+Date.now(),text:t.text||String(t),done:!!t.done}));
      const migrated={meetings,tasks,globalChat:[]};
      localStorage.setItem(STORE_KEY,JSON.stringify(migrated));
      return migrated;
    }
    return structuredClone(DEFAULT_STATE);
  } catch { return structuredClone(DEFAULT_STATE); }
}
function saveState(){ try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch { toast("Stockage local saturé. Exportez vos réunions.", "error"); } }
function esc(s=""){ return String(s).replace(/[&<>"']/g, c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }
function fmtDate(t){ return new Date(t).toLocaleString("fr-FR",{day:"2-digit",month:"short",year:"numeric",hour:"2-digit",minute:"2-digit"}); }
function fmtDuration(s=0){ const h=Math.floor(s/3600),m=Math.floor(s%3600/60),sec=s%60; return h?`${h} h ${m} min`:`${m} min ${sec} s`; }
function toast(message,type=""){ const el=document.createElement("div");el.className="toast "+type;el.textContent=message;$("#toastRegion").append(el);setTimeout(()=>el.remove(),4300); }
function empty(text){ return `<div class="empty-state">${esc(text)}</div>`; }
function getMeeting(id){ return state.meetings.find(m=>m.id===id); }
function updateStats(){
  $("#statMeetings").textContent=state.meetings.length;
  $("#statMinutes").textContent=Math.round(state.meetings.reduce((a,m)=>a+(m.duration||0),0)/60);
  $("#statTasks").textContent=state.tasks.filter(t=>!t.done).length;
  $("#statStatus").textContent=aiConfigured?"Connecté":"À configurer";
}
async function api(url, body, isForm=false){
  const response=await fetch(url,{method:"POST",body:isForm?body:JSON.stringify(body),headers:isForm?{}:{"Content-Type":"application/json"}});
  let data;
  if(response.headers.get("content-type")?.includes("application/json")) data=await response.json();
  else if(!response.ok) data={detail:await response.text()};
  if(!response.ok) throw new Error(data?.detail||`Erreur serveur ${response.status}`);
  return data ?? response;
}
async function checkHealth(){
  try{
    const h=await fetch("/api/health").then(r=>r.json());
    aiConfigured=!!h.ai_configured;
    $("#connection").classList.toggle("offline",!aiConfigured);
    $("#connection").innerHTML=`<span class="status-dot"></span>${aiConfigured?"IA connectée":"Clé API à configurer"}`;
    updateStats();
  }catch{
    $("#connection").classList.add("offline");
    $("#connection").innerHTML='<span class="status-dot"></span>Serveur indisponible';
  }
}
function navigate(view){
  activeView=view;
  $$(".view").forEach(v=>v.classList.toggle("active",v.id===`view-${view}`));
  $$(".nav-item[data-view]").forEach(b=>b.classList.toggle("active",b.dataset.view===view));
  const names={home:"Vue d'ensemble",meetings:"Mes réunions",assistant:"Assistant IA",tasks:"Actions & tâches",library:"Bibliothèque"};
  $("#pageTitle").textContent=names[view]||"Espace de travail";
  $("#sidebar").classList.remove("open");
  if(view==="home")renderHome();
  if(view==="meetings")renderMeetings();
  if(view==="tasks")renderTasks();
  if(view==="library")renderLibrary();
}
function renderHome(){
  updateStats();
  const recent=state.meetings.slice(0,5);
  $("#recentMeetings").innerHTML=recent.length?recent.map(meetingRow).join(""):empty("Vos réunions apparaîtront ici après votre premier enregistrement.");
  $$(".meeting-row").forEach(el=>el.onclick=()=>openMeeting(el.dataset.id));
}
function meetingRow(m){
  return `<div class="meeting-row" data-id="${esc(m.id)}"><span class="meeting-symbol">◷</span><div class="meeting-row-main"><b>${esc(m.title)}</b><small>${fmtDate(m.createdAt)} · ${fmtDuration(m.duration||0)}</small></div><span class="row-arrow">↗</span></div>`;
}
function renderMeetings(){
  const q=($("#meetingSearch")?.value||"").toLowerCase();
  const filter=$("#meetingFilter")?.value||"all";
  const rows=state.meetings.filter(m=>(filter!=="fav"||m.favorite)&&(m.title+" "+m.transcript).toLowerCase().includes(q));
  $("#allMeetings").innerHTML=rows.length?rows.map(m=>`<article class="meeting-card" data-id="${esc(m.id)}"><div class="meeting-card-head"><span class="meeting-symbol">◷</span><button class="favorite-star" data-fav="${esc(m.id)}" aria-label="Favori">${m.favorite?"★":"☆"}</button></div><b>${esc(m.title)}</b><small>${fmtDate(m.createdAt)}</small><p>${esc(m.summary||m.transcript?.slice(0,180)||"Analyse en attente…")}</p><div class="card-meta"><span>${fmtDuration(m.duration||0)}</span><span>${(m.transcript||"").length.toLocaleString("fr-FR")} caractères</span></div></article>`).join(""):empty("Aucune réunion ne correspond à votre recherche.");
  $$(".meeting-card").forEach(el=>el.onclick=()=>openMeeting(el.dataset.id));
  $$("[data-fav]").forEach(btn=>btn.onclick=e=>{e.stopPropagation();const m=getMeeting(btn.dataset.fav);if(m){m.favorite=!m.favorite;saveState();renderMeetings();}});
}
function renderTasks(){
  const filter=$("#taskFilter")?.value||"open";
  const tasks=state.tasks.filter(t=>filter==="all"||(filter==="done"?t.done:!t.done));
  $("#taskList").innerHTML=tasks.length?tasks.map(t=>`<div class="task-row ${t.done?"done":""}" data-task="${esc(t.id)}"><input type="checkbox" ${t.done?"checked":""} aria-label="Marquer comme terminée"><span>${esc(t.text)}</span><button aria-label="Supprimer">×</button></div>`).join(""):empty(filter==="done"?"Aucune tâche terminée.":"Aucune tâche en attente.");
  $$(".task-row").forEach(el=>{
    const t=state.tasks.find(x=>x.id===el.dataset.task);
    $("input",el).onchange=()=>{t.done=$("input",el).checked;saveState();renderTasks();updateStats();};
    $("button",el).onclick=()=>{state.tasks=state.tasks.filter(x=>x!==t);saveState();renderTasks();updateStats();};
  });
}
function renderLibrary(){
  $("#libraryItems").innerHTML=state.meetings.length?state.meetings.map(m=>`<article class="meeting-card" data-id="${esc(m.id)}"><div class="meeting-card-head"><span class="meeting-symbol">▤</span><span class="eyebrow">COMPTE RENDU</span></div><b>${esc(m.title)}</b><small>${fmtDate(m.createdAt)}</small><p>${esc(m.summary||"Transcription disponible")}</p></article>`).join(""):empty("Aucun document importé pour le moment.");
  $$(".meeting-card").forEach(el=>el.onclick=()=>openMeeting(el.dataset.id));
}
function openOverlay(id){const el=$("#"+id);el.classList.add("show");el.setAttribute("aria-hidden","false");}
function closeOverlay(id){const el=$("#"+id);el.classList.remove("show");el.setAttribute("aria-hidden","true");}
function newMeeting(){openOverlay("recordModal");}
function createMeeting(title,transcript,duration=0,source="microphone"){
  const meeting={id:crypto.randomUUID?crypto.randomUUID():String(Date.now()),title,transcript,duration,source,createdAt:Date.now(),favorite:false,summary:"",topics:[],decisions:[],actions:[],questions:[],risks:[],chat:[]};
  state.meetings.unshift(meeting);saveState();renderHome();renderMeetings();renderLibrary();updateStats();
  if(transcript.trim()) analyzeMeeting(meeting);
  openMeeting(meeting.id);
  return meeting;
}
async function analyzeMeeting(meeting){
  meeting.summary="Analyse IA en cours…";
  try{
    const result=await api("/api/analyze",{text:meeting.transcript});
    Object.assign(meeting,{summary:result.resume||"",topics:result.sujets||[],decisions:result.decisions||[],actions:result.actions||[],questions:result.questions_ouvertes||[],risks:result.risques||[]});
    for(const action of meeting.actions){if(!state.tasks.some(t=>t.text===action))state.tasks.unshift({id:crypto.randomUUID?crypto.randomUUID():String(Date.now()+Math.random()),text:action,done:false,meetingId:meeting.id});}
    saveState();toast("Analyse de la réunion terminée.");renderTasks();updateStats();
  }catch(e){meeting.summary="Analyse indisponible : "+e.message;toast(e.message,"error");}
  saveState();if(currentMeeting===meeting&&detailTab==="summary")showDetailTab("summary");renderHome();renderMeetings();
}
function openMeeting(id){
  currentMeeting=getMeeting(id);if(!currentMeeting)return;
  $("#detailTitle").textContent=currentMeeting.title;
  $("#detailMeta").textContent=`${fmtDate(currentMeeting.createdAt)} · ${fmtDuration(currentMeeting.duration||0)} · ${currentMeeting.source==="import"?"Import":"Enregistrement"}`;
  $("#toggleFavorite").textContent=currentMeeting.favorite?"★":"♡";
  openOverlay("detailModal");showDetailTab("summary");
}
function showDetailTab(tab){
  detailTab=tab;
  $$(".tab-button").forEach(b=>b.classList.toggle("active",b.dataset.detailTab===tab));
  const m=currentMeeting;if(!m)return;
  $("#exportBar").hidden=tab==="chat";
  const list=(items)=>items?.length?`<ul>${items.map(x=>`<li>${esc(typeof x==="string"?x:JSON.stringify(x))}</li>`).join("")}</ul>`:"<p>Aucun élément identifié.</p>";
  if(tab==="summary"){
    $("#detailContent").innerHTML=`<div class="summary-block"><h3>Résumé exécutif</h3><p>${esc(m.summary||"Analyse en attente…")}</p></div><div class="summary-block"><h3>Sujets abordés</h3>${list(m.topics)}</div><div class="summary-block"><h3>Décisions</h3>${list(m.decisions)}</div><div class="summary-block"><h3>Actions à mener</h3>${list(m.actions)}</div><div class="summary-block"><h3>Questions ouvertes</h3>${list(m.questions)}</div><div class="summary-block"><h3>Risques et points de vigilance</h3>${list(m.risks)}</div>`;
  }else if(tab==="transcript"){
    $("#detailContent").innerHTML=`<textarea class="transcript-text" id="transcriptEditor" style="width:100%;min-height:42vh">${esc(m.transcript)}</textarea><div style="display:flex;justify-content:flex-end;margin-top:10px"><button class="primary-button" id="saveTranscript">Enregistrer et réanalyser</button></div>`;
    $("#saveTranscript").onclick=()=>{m.transcript=$("#transcriptEditor").value;saveState();analyzeMeeting(m);};
  }else{
    $("#detailContent").innerHTML=`<div class="detail-chat"><div class="chat-messages" id="meetingChatMessages"></div><form class="chat-composer" id="meetingChatForm"><textarea id="meetingChatInput" rows="1" placeholder="Interrogez cette réunion…" required></textarea><button class="send-button" type="submit">↑</button></form></div>`;
    renderChatMessages(m.chat,"meetingChatMessages");
    $("#meetingChatForm").onsubmit=e=>{e.preventDefault();sendChat($("#meetingChatInput").value,m);};
  }
}
function renderChatMessages(messages,containerId,filesByMessage={}){
  const box=$("#"+containerId);if(!box)return;
  if(!messages?.length){box.innerHTML='<div class="welcome-message"><div class="welcome-mark">✳</div><h2>Interrogez cette réunion</h2><p>Demandez une explication, une décision, un chiffre ou un fichier de suivi.</p></div>';return;}
  box.innerHTML=messages.map((m,i)=>`<div class="chat-line ${m.role}"><div class="chat-bubble">${esc(m.content)}${(m.files||filesByMessage[i])?.length?`<div class="chat-files">${(m.files||filesByMessage[i]).map(f=>`<a class="file-link" href="${esc(f.url)}" download>↓ ${esc(f.filename)}</a>`).join("")}</div>`:""}</div></div>`).join("");
  box.scrollTop=box.scrollHeight;
}
async function sendChat(text,meeting=null){
  const q=text.trim();if(!q)return;
  if(meeting&&currentDetailBusy)return;
  if(!meeting&&currentGlobalBusy)return;
  const messages=meeting?(meeting.chat||(meeting.chat=[])):state.globalChat;
  const busyKey=meeting?"meetingChatInput":"globalInput";
  const input=$("#"+busyKey);if(input)input.value="";
  messages.push({role:"user",content:q});
  const container=meeting?"meetingChatMessages":"globalMessages";
  if(meeting)renderChatMessages(messages,container);
  else renderGlobalChat();
  if(meeting){if(currentDetailBusy)return;currentDetailBusy=true;}else{if(currentGlobalBusy)return;currentGlobalBusy=true;}
  const loading=document.createElement("div");loading.className="chat-line assistant";loading.innerHTML='<div class="chat-bubble">SGR registre réfléchit…</div>';$("#"+container)?.append(loading);
  try{
    const data=await api("/api/chat",{document:meeting?meeting.transcript:"",meeting:meeting?{title:meeting.title,summary:meeting.summary,decisions:meeting.decisions,actions:meeting.actions}:null,messages});
    messages.push({role:"assistant",content:data.reply||"Je n'ai pas de réponse."});
    if(data.files?.length){messages[messages.length-1].files=data.files;}
    if(data.tasks?.length){for(const task of data.tasks)state.tasks.unshift({id:crypto.randomUUID?crypto.randomUUID():String(Date.now()+Math.random()),text:task,done:false,meetingId:meeting?.id||null});toast(`${data.tasks.length} tâche(s) ajoutée(s).`);renderTasks();updateStats();}
    if(data.sources?.length&&meeting){messages[messages.length-1].content+="\n\nSources : "+data.sources.map(s=>`bloc ${s.chunk}`).join(", ");}
    saveState();
  }catch(e){messages.push({role:"assistant",content:"Je n'ai pas pu traiter la demande : "+e.message});}
  if(meeting){currentDetailBusy=false;renderChatMessages(messages,container);}
  else{currentGlobalBusy=false;renderGlobalChat();}
}
function renderGlobalChat(){
  const box=$("#globalMessages");if(!state.globalChat.length){box.innerHTML=`<div class="welcome-message"><div class="welcome-mark">✳</div><h2>Que puis-je faire pour vous ?</h2><p>Je peux analyser vos réunions, expliquer un passage, calculer, créer des documents ou des tableaux Excel.</p><div class="prompt-chips"><button data-prompt="Aide-moi à organiser mes priorités de la semaine.">Organiser mes priorités</button><button data-prompt="Explique-moi comment fonctionne un système RAG.">Expliquer un concept</button><button data-prompt="Crée un tableau Excel de suivi de projet avec des tâches, responsables, priorités et échéances.">Créer un fichier Excel</button></div></div>`;$$("[data-prompt]",box).forEach(b=>b.onclick=()=>sendChat(b.dataset.prompt));return;}
  box.innerHTML=state.globalChat.map(m=>`<div class="chat-line ${m.role}"><div class="chat-bubble">${esc(m.content)}${m.files?.length?`<div class="chat-files">${m.files.map(f=>`<a class="file-link" href="${esc(f.url)}" download>↓ ${esc(f.filename)}</a>`).join("")}</div>`:""}</div></div>`).join("");
  box.scrollTop=box.scrollHeight;
}
async function exportMeeting(format){
  if(!currentMeeting)return;
  try{
    const response=await fetch(`/api/export/${format}`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({...currentMeeting,title:currentMeeting.title})});
    if(!response.ok){const d=await response.json().catch(()=>({}));throw new Error(d.detail||"Export impossible");}
    const blob=await response.blob(),url=URL.createObjectURL(blob),a=document.createElement("a");
    a.href=url;a.download=`${currentMeeting.title.replace(/[\\/:*?"<>|]/g,"-")}.${format}`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);toast(`Export ${format.toUpperCase()} prêt.`);
  }catch(e){toast(e.message,"error");}
}
function formatClock(seconds){const h=Math.floor(seconds/3600),m=Math.floor(seconds%3600/60),s=seconds%60;return [h,m,s].map(x=>String(x).padStart(2,"0")).join(":");}
function chooseMime(){for(const t of ["audio/webm;codecs=opus","audio/webm","audio/mp4"])if(window.MediaRecorder?.isTypeSupported(t))return t;return "";}
function setRecordUi(active){$("#recordCore").parentElement.classList.toggle("recording",active);$("#recordButton").classList.toggle("active",active);$("#recordButton").textContent=active?"■ Arrêter et traiter":"● Démarrer";$("#recordStatus").textContent=active?"Enregistrement en cours…":"Prêt à enregistrer";}
function idb(mode,fn){return new Promise((res,rej)=>{const o=indexedDB.open("sgr-audio",1);o.onupgradeneeded=()=>o.result.createObjectStore("seg",{keyPath:"id"});o.onerror=()=>rej(o.error);o.onsuccess=()=>{const db=o.result,tx=db.transaction("seg",mode),r=fn(tx.objectStore("seg"));tx.oncomplete=()=>{db.close();res(r.result);};tx.onerror=tx.onabort=()=>{db.close();rej(tx.error);};};});}
const segPut=r=>idb("readwrite",s=>s.put(r)).catch(()=>toast("Sauvegarde locale impossible.","error"));
const segAll=async sid=>(await idb("readonly",s=>s.getAll())).filter(r=>!sid||r.session===sid).sort((a,b)=>a.index-b.index);
const segClear=async sid=>{for(const r of await segAll(sid))await idb("readwrite",s=>s.delete(r.id));};
let wakeLock=null;
async function keepAwake(){try{wakeLock=await navigator.wakeLock?.request("screen");}catch{}}
document.addEventListener("visibilitychange",()=>{if(recording&&document.visibilityState==="visible")keepAwake();});
addEventListener("beforeunload",e=>{if(recording){e.preventDefault();e.returnValue="";}});
async function transcribeSegment(rec){
  if(rec.text!==undefined)return true;
  try{
    const form=new FormData();form.append("file",rec.blob,`segment-${rec.index}.${rec.ext}`);
    const result=await api("/api/transcribe",form,true);
    rec.text=(result.text||"").trim();delete rec.blob;await segPut(rec);return true;
  }catch(e){toast(`Segment ${rec.index} conservé, non transcrit : ${e.message}`,"error");return false;}
}
async function completeSession(sid,duration){
  const records=await segAll(sid);let missing=0;
  for(const r of records)if(!await transcribeSegment(r))missing++;
  if(missing&&!confirm(`${missing} segment(s) non transcrit(s). Créer le compte rendu incomplet et les abandonner ? (Annuler les garde pour réessayer à la prochaine ouverture.)`))return;
  const transcript=records.map(r=>r.text).filter(Boolean).join("\n\n");
  if(transcript)createMeeting("Réunion du "+new Date().toLocaleDateString("fr-FR"),transcript,duration,"recording");
  else toast("Aucune parole détectée.","error");
  await segClear(sid);
}
async function recoverSessions(){
  try{
    const ids=[...new Set((await segAll()).map(r=>r.session))];
    for(const sid of ids){toast("Récupération d'un enregistrement interrompu…");await completeSession(sid,(await segAll(sid)).length*30);}
  }catch{}
}
async function beginRecording(){
  if(recording)return;
  if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder){toast("Capture audio impossible : utilisez un navigateur récent en HTTPS.","error");return;}
  const session={id:String(Date.now()),active:false,streams:[],audioContext:null,stream:null,recorder:null,queue:Promise.resolve(),segmentIndex:0,startTime:Date.now()};
  $("#recordButton").disabled=true;
  try{
    // Sans suppression de bruit ni d'écho : ces filtres effacent les voix éloignées.
    const mic=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:false,noiseSuppression:false,autoGainControl:true,channelCount:1}});
    session.streams.push(mic);session.stream=mic;
    if($("#captureTab").checked){
      const shared=await navigator.mediaDevices.getDisplayMedia({video:true,audio:true});
      session.streams.push(shared);
      if(!shared.getAudioTracks().length)throw new Error("Aucun son partagé. Activez « Partager l'audio ».");
      session.audioContext=new (window.AudioContext||window.webkitAudioContext)();
      const destination=session.audioContext.createMediaStreamDestination();
      session.streams.forEach(x=>session.audioContext.createMediaStreamSource(new MediaStream(x.getAudioTracks())).connect(destination));
      session.stream=destination.stream;
      shared.getVideoTracks()[0].onended=()=>{if(recording===session)finishRecording();};
    }
    mic.getAudioTracks()[0].onended=()=>{if(recording===session){toast("Micro interrompu par le téléphone.","error");finishRecording();}};
    session.active=true;session.startTime=Date.now();recording=session;
    await keepAwake();
    $("#liveTranscript").textContent="Enregistrement démarré. Gardez l'application ouverte.";
    setRecordUi(true);startAudioSegment(session);
    recordingTicker=setInterval(()=>{$("#recordTimer").textContent=formatClock(Math.floor((Date.now()-session.startTime)/1000));},500);
  }catch(e){
    session.streams.forEach(x=>x.getTracks().forEach(t=>t.stop()));
    session.audioContext?.close().catch(()=>{});
    recording=null;setRecordUi(false);toast(e.message||"Impossible de démarrer la capture.","error");
  }finally{$("#recordButton").disabled=false;}
}
function startAudioSegment(session){
  const mimeType=chooseMime();
  const recorder=new MediaRecorder(session.stream,mimeType?{mimeType,audioBitsPerSecond:64000}:{audioBitsPerSecond:64000});
  session.recorder=recorder;const chunks=[],index=++session.segmentIndex;
  recorder.ondataavailable=e=>{
    if(e.data?.size)chunks.push(e.data);
    // Rotation pilotée par le flux audio : les minuteries sont bridées en arrière-plan.
    if(chunks.length>=6&&recorder.state==="recording")recorder.stop();
  };
  recorder.onstop=()=>{
    if(session.cancelled)return;
    const type=recorder.mimeType||"audio/webm",blob=new Blob(chunks,{type});
    if(session.active)startAudioSegment(session);
    if(blob.size){
      const rec={id:`${session.id}-${index}`,session:session.id,index,blob,ext:type.includes("mp4")?"mp4":"webm"};
      const saved=segPut(rec);
      session.queue=session.queue.then(async()=>{
        await saved;$("#chunkStatus").textContent=`Transcription du segment ${index}…`;
        if(await transcribeSegment(rec)){$("#chunkStatus").textContent=`${index} segment(s) traité(s)`;$("#liveTranscript").textContent=(await segAll(session.id)).map(r=>r.text).filter(Boolean).join("\n\n");}
      }).catch(()=>{});
    }
    session.stopResolve?.();
  };
  recorder.start(5000);
}
async function finishRecording(){
  const session=recording;if(!session||!session.active)return;
  session.active=false;clearInterval(recordingTicker);
  const duration=Math.round((Date.now()-session.startTime)/1000);
  setRecordUi(false);$("#recordStatus").textContent="Finalisation de la transcription…";$("#recordButton").disabled=true;
  if(session.recorder?.state==="recording")await new Promise(resolve=>{session.stopResolve=resolve;session.recorder.stop();});
  session.streams.forEach(x=>x.getTracks().forEach(t=>t.stop()));
  session.audioContext?.close().catch(()=>{});
  await session.queue;await wakeLock?.release().catch(()=>{});
  try{await completeSession(session.id,duration);}catch(e){toast(e.message,"error");}
  recording=null;$("#recordButton").disabled=false;$("#recordTimer").textContent="00:00:00";$("#recordStatus").textContent="Prêt à enregistrer";closeOverlay("recordModal");
}
function cancelRecording(){
  const session=recording;if(!session||!session.active)return;
  session.active=false;session.cancelled=true;clearInterval(recordingTicker);
  if(session.recorder?.state==="recording")session.recorder.stop();
  session.streams.forEach(x=>x.getTracks().forEach(t=>t.stop()));
  session.audioContext?.close().catch(()=>{});wakeLock?.release().catch(()=>{});
  session.queue.then(()=>segClear(session.id));
  recording=null;setRecordUi(false);$("#recordTimer").textContent="00:00:00";
}
function initInstall(){
  if("serviceWorker" in navigator)navigator.serviceWorker.register("/sw.js").catch(()=>{});
  if(matchMedia("(display-mode: standalone)").matches||navigator.standalone)return;
  const bar=document.createElement("div");
  bar.style.cssText="position:fixed;left:12px;right:12px;bottom:calc(12px + env(safe-area-inset-bottom,0px));z-index:9999;padding:14px;border-radius:14px;background:#193546;color:#fff;display:flex;gap:10px;align-items:center;box-shadow:0 6px 24px #0006";
  bar.innerHTML='<span style="flex:1">Installez l\'application SGR Registre</span><button class="primary-button">Installer</button><button class="secondary-button">Plus tard</button>';
  const [ok,later]=bar.querySelectorAll("button");let deferred=null;
  later.onclick=()=>bar.remove();
  ok.onclick=async()=>{if(deferred){deferred.prompt();await deferred.userChoice;bar.remove();}else bar.firstChild.textContent=/iphone|ipad/i.test(navigator.userAgent)?"Safari : Partager, puis « Sur l'écran d'accueil ».":"Menu ⋮ du navigateur, puis « Installer l'application ».";};
  addEventListener("beforeinstallprompt",e=>{e.preventDefault();deferred=e;});
  addEventListener("appinstalled",()=>bar.remove());
  document.body.append(bar);
}
function pickFiles(){ $("#fileInput").click(); }
async function importFile(file){
  if(!file)return;
  try{
    const lower=file.name.toLowerCase();
    if(lower.endsWith(".pdf")){
      const form=new FormData();form.append("file",file);
      const data=await api("/api/pdf",form,true);
      createMeeting(file.name.replace(/\.pdf$/i,""),data.text,0,"import");
    }else if(/\.(txt|md)$/i.test(lower)){
      const text=await file.text();createMeeting(file.name.replace(/\.[^.]+$/,""),text,0,"import");
    }else if(file.type.startsWith("audio/")||/\.(wav|mp3|m4a|webm|mp4|ogg|flac|aac)$/i.test(lower)){
      toast("Transcription du fichier audio en cours…");
      const form=new FormData();form.append("file",file);
      const data=await api("/api/transcribe",form,true);
      createMeeting(file.name.replace(/\.[^.]+$/,""),data.text,Math.round(data.duration||0),"import");
    }else throw new Error("Format non pris en charge. Importez un audio, un PDF textuel ou un fichier TXT.");
    toast("Fichier importé.");
  }catch(e){toast(e.message,"error");}
}
function addTask(){
  const text=prompt("Quelle tâche souhaitez-vous ajouter ?");
  if(text?.trim()){state.tasks.unshift({id:crypto.randomUUID?crypto.randomUUID():String(Date.now()),text:text.trim(),done:false});saveState();renderTasks();updateStats();}
}
function initEvents(){
  $$(".nav-item[data-view]").forEach(b=>b.onclick=()=>navigate(b.dataset.view));
  $$("[data-go]").forEach(b=>b.onclick=()=>navigate(b.dataset.go));
  $("#newMeeting").onclick=$("#heroRecord").onclick=$("#quickAudio").onclick=$("#meetingsRecord").onclick=newMeeting;
  $("#quickAsk").onclick=$("#heroAssistant").onclick=()=>navigate("assistant");
  $("#quickImport").onclick=$("#libraryImport").onclick=$("#browseFiles").onclick=pickFiles;
  $("#fileInput").onchange=e=>{importFile(e.target.files[0]);e.target.value="";};
  $("#recordButton").onclick=()=>recording?finishRecording():beginRecording();
  
  $$("[data-close]").forEach(b=>b.onclick=()=>{if(b.dataset.close==="recordModal"&&recording){if(!confirm("Abandonner cet enregistrement ?"))return;cancelRecording();}closeOverlay(b.dataset.close);});
  $$(".overlay").forEach(o=>o.addEventListener("click",e=>{if(e.target===o){if(o.id==="recordModal"&&recording)return;closeOverlay(o.id);}}));
  $("#detailBack").onclick=()=>closeOverlay("detailModal");
  $("#toggleFavorite").onclick=()=>{if(currentMeeting){currentMeeting.favorite=!currentMeeting.favorite;saveState();$("#toggleFavorite").textContent=currentMeeting.favorite?"★":"♡";renderMeetings();}};
  $("#deleteMeeting").onclick=()=>{if(!currentMeeting||!confirm("Supprimer définitivement cette réunion de ce navigateur ?"))return;state.meetings=state.meetings.filter(m=>m!==currentMeeting);state.tasks=state.tasks.filter(t=>t.meetingId!==currentMeeting.id);saveState();closeOverlay("detailModal");renderHome();renderMeetings();renderTasks();updateStats();};
  $$(".tab-button").forEach(b=>b.onclick=()=>showDetailTab(b.dataset.detailTab));
  $$("[data-export]").forEach(b=>b.onclick=()=>exportMeeting(b.dataset.export));
  $("#meetingSearch").oninput=renderMeetings;$("#meetingFilter").onchange=renderMeetings;$("#taskFilter").onchange=renderTasks;
  $("#addTask").onclick=addTask;
  $("#globalForm").onsubmit=e=>{e.preventDefault();const q=$("#globalInput").value;$("#globalInput").value="";sendChat(q);};
  $("#globalInput").onkeydown=e=>{if(e.key==="Enter"&&!e.shiftKey&&!e.isComposing){e.preventDefault();$("#globalForm").requestSubmit();}};
  $("#clearGlobalChat").onclick=()=>{if(confirm("Effacer cette conversation ?")){state.globalChat=[];saveState();renderGlobalChat();}};
  $("#mobileMenu").onclick=()=>$("#sidebar").classList.toggle("open");
  $("#themeToggle").onclick=()=>{document.body.classList.toggle("dark");localStorage.setItem("SGRregistre.dark",document.body.classList.contains("dark")?"1":"0");};
  $("#dropZone").ondragover=e=>{e.preventDefault();$("#dropZone").style.borderColor="var(--green)";};
  $("#dropZone").ondragleave=()=>$("#dropZone").style.borderColor="";
  $("#dropZone").ondrop=e=>{e.preventDefault();$("#dropZone").style.borderColor="";[...e.dataTransfer.files].forEach(importFile);};
  document.addEventListener("keydown",e=>{if(e.key==="Escape")$$(".overlay.show").filter(o=>!(o.id==="recordModal"&&recording)).forEach(o=>closeOverlay(o.id));});
}
function boot(){
  if(localStorage.getItem("SGRregistre.dark")==="1")document.body.classList.add("dark");
  initEvents();navigate("home");renderGlobalChat();checkHealth();initInstall();recoverSessions();
}
boot();
