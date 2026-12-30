// Аудио: обрезка и склейка MP3 без перекодирования. Отдельный модуль, PDF-часть он не трогает.
// Блок создаётся один раз и остаётся в памяти: при переходе на другой экран правки не теряются.
export function createAudioTool() {
const el=document.createElement('div');el.className='audio';
el.innerHTML=`<p class="muted">MP3 обрабатывается только на телефоне. Исходный файл не меняется.</p>
<button id="open" class="pri wide">Открыть mp3</button><input id="file" type="file" accept=".mp3,audio/mpeg" hidden>
<section id="ed" hidden>
<div id="name" class="muted"></div>
<canvas id="over" aria-label="Весь файл"></canvas>
<canvas id="zoom" aria-label="Крупный вид: тяните пальцем для перемотки"></canvas>
<div id="time">0:00.0</div>
<div class="arow"><button id="zout">− Масштаб</button><button id="zin">+ Масштаб</button></div>
<div class="arow"><button data-j="-5">−5 с</button><button data-j="-0.1">−0,1</button><button data-j="0.1">+0,1</button><button data-j="5">+5 с</button></div>
<div class="arow"><button id="mA">[ Начало куска</button><button id="mB" disabled>Конец куска ]</button></div>
<div class="arow"><button id="cancel" hidden>Снять выделение</button></div>
<div id="sel" class="acut" hidden></div>
<div class="arow"><button id="undo" disabled>Отменить последнее действие</button></div>
<h3>Склейка</h3>
<div id="glue">
<div class="arow"><label class="filebtn">Приклеить в начало<input class="add" data-at="start" type="file" accept=".mp3,audio/mpeg" hidden></label><label class="filebtn">Приклеить в конец<input class="add" data-at="end" type="file" accept=".mp3,audio/mpeg" hidden></label></div>
<div class="arow"><button id="hear" hidden>Слушать склейку</button></div>
</div>
<h3>Результат</h3>
<div id="sum" class="muted"></div>
<div id="folder" class="muted"></div>
<div class="arow"><button id="saveas" hidden disabled>Сохранить в другое место</button><button id="redir" hidden>Сменить папку</button><button id="share" hidden disabled>Поделиться</button></div>
<div class="actionbar"><div class="inner"><div id="barmsg" role="status"></div>
<div class="arow bar3"><button id="play" class="pri">Слушать</button><button id="speed" aria-label="Скорость прослушивания">1×</button><button id="save" class="pri" disabled>Сохранить mp3</button></div></div></div>
</section>`;

const $=id=>el.querySelector('#'+id);
const PPS=50; // точек волны в секунду
let file,head,hb,tags,vbr,off,len,n=0,fd=0,dur=0,joins=[],peaks=null;
let names=[],srcHandle=null,history=[],lastJoin=0;
let selA=null,selB=null,pos=0,win=30,playing=false,map=[],url=null,stopAt=null,loadId=0;
const audio=new Audio();

/* ---------- разбор mp3 по кадрам ---------- */
const BR1=[0,32,40,48,56,64,80,96,112,128,160,192,224,256,320],BR2=[0,8,16,24,32,40,48,56,64,80,96,112,128,144,160];
function hdr(d,p){
  if(p+4>d.length||d[p]!==255||(d[p+1]&224)!==224)return null;
  const ver=(d[p+1]>>3)&3,layer=(d[p+1]>>1)&3,bi=d[p+2]>>4,si=(d[p+2]>>2)&3;
  if(ver===1||layer!==1||bi===0||bi===15||si===3)return null;
  const br=(ver===3?BR1:BR2)[bi],sr=[44100,48000,32000][si]/(ver===3?1:ver===2?2:4);
  return{ver,br,sr,mono:(d[p+3]>>6)===3,crc:!(d[p+1]&1),spf:ver===3?1152:576,size:Math.floor((ver===3?144:72)*br*1000/sr)+((d[p+2]>>1)&1)};
}
const txt=(d,p)=>String.fromCharCode(d[p],d[p+1],d[p+2],d[p+3]);
function parse(d){
  let start=0,end=d.length;
  while(txt(d,start).startsWith('ID3')){
    const s=((d[start+6]&127)<<21)|((d[start+7]&127)<<14)|((d[start+8]&127)<<7)|(d[start+9]&127);
    start+=10+s+((d[start+5]&16)?10:0);
  }
  const id3=Math.min(start,d.length);
  let v1=end;
  if(end>=128&&txt(d,end-128).startsWith('TAG'))v1=end-=128;
  const o=[],l=[];let p=start,first=null,synced=false,rates=new Set();
  while(p+4<=end){
    const h=hdr(d,p);
    let ok=h&&p+h.size<=end&&(!first||(h.ver===first.ver&&h.sr===first.sr));
    if(ok&&!synced){const q=p+h.size;if(q+4<=end){const g=hdr(d,q);ok=g&&g.ver===h.ver&&g.sr===h.sr;}}
    if(!ok){p++;synced=false;continue;}
    let info=false;
    if(!first){
      first=h;
      const x=p+4+(h.crc?2:0)+(h.ver===3?(h.mono?17:32):(h.mono?9:17));
      info=['Xing','Info'].includes(txt(d,x))||txt(d,p+36)==='VBRI';
    }
    if(!info){o.push(p);l.push(h.size);rates.add(h.br);}
    p+=h.size;synced=true;
  }
  if(o.length<3)throw new Error('Это не mp3 или файл повреждён.');
  return{o:Uint32Array.from(o),l:Uint32Array.from(l),first,vbr:rates.size>1,id3,v1};
}

/* ---------- открытие и склейка ---------- */
// часть = только звуковые кадры одного файла, без тегов
async function load(f){
  const d=new Uint8Array(await f.arrayBuffer()),r=parse(d),pieces=[];
  let from=r.o[0],to=from;
  for(let i=0;i<r.o.length;i++){
    if(r.o[i]!==to){pieces.push(f.slice(from,to));from=r.o[i];}
    to=r.o[i]+r.l[i];
  }
  pieces.push(f.slice(from,to));
  return{name:f.name,blob:new Blob(pieces,{type:'audio/mpeg'}),l:r.l,head:r.first,vbr:r.vbr,
    hb:d.slice(r.o[0],r.o[0]+4),dur:r.o.length*r.first.spf/r.first.sr,
    tags:{pre:f.slice(0,r.id3),post:f.slice(r.v1)}};
}
function setFrames(lens){
  len=lens;n=len.length;off=new Uint32Array(n);
  for(let k=1;k<n;k++)off[k]=off[k-1]+len[k-1];
}
function refresh(){
  dur=n*fd;pos=Math.min(pos,dur);win=Math.max(Math.min(3,dur),Math.min(win,dur));
  $('name').textContent=names.join(' + ')+' · '+fmt(dur);
  $('hear').hidden=!joins.length;
  update();
}
// всё состояние для «Отменить»: массивы не меняются на месте, поэтому копии дешёвые
const snap=()=>({file,off,len,n,vbr,peaks,joins,names,pos,lastJoin});
function busy(on){el.classList.toggle('busy',on);}
// пики ровно по PPS точек на секунду части
async function wave(part){
  try{
    const Ctx=window.OfflineAudioContext||window.webkitOfflineAudioContext;
    const buf=await new Ctx(1,1,8000).decodeAudioData(await part.blob.arrayBuffer());
    const p=new Float32Array(Math.max(1,Math.round(part.dur*PPS))),step=buf.length/p.length;
    for(let c=0;c<buf.numberOfChannels;c++){
      const s=buf.getChannelData(c);
      for(let i=0;i<s.length;i++){const k=Math.min(p.length-1,(i/step)|0),a=Math.abs(s[i]);if(a>p[k])p[k]=a;}
    }
    return p;
  }catch(e){return null;}
}
const joinPeaks=(a,b)=>{const p=new Float32Array(a.length+b.length);p.set(a);p.set(b,a.length);return p;};
const noWave='Волну построить не удалось (возможно, файл слишком большой). Резать можно на слух.';
const canPick=name=>!!window[name]&&window.self===window.top;

async function openFile(f,handle){
  const id=++loadId;
  stop();say('Читаю файл…');busy(true);
  try{
    const part=await load(f);
    if(id!==loadId)return;
    file=part.blob;head=part.head;hb=part.hb;tags=part.tags;vbr=part.vbr;
    names=[part.name];mainName=part.name;srcHandle=handle;history=[];joins=[];peaks=null;selA=selB=null;pos=0;
    fd=head.spf/head.sr;setFrames(part.l);win=Math.min(30,n*fd);
    $('ed').hidden=false;$('share').hidden=!canShare();
    refresh();say('Строю звуковую волну…');
    peaks=await wave(part);draw();
    say(peaks?'Найдите лишний кусок и отметьте его начало и конец. Волну можно тянуть пальцем.':noWave);
  }catch(err){say(err.message||'Не получилось открыть файл.');}
  finally{busy(false);}
}
$('open').onclick=async()=>{
  if(canPick('showOpenFilePicker')){
    try{
      const[h]=await window.showOpenFilePicker({types:[{description:'MP3',accept:{'audio/mpeg':['.mp3']}}]});
      await openFile(await h.getFile(),h);return;
    }catch(e){if(e.name==='AbortError')return;}
  }
  $('file').click();
};
$('file').onchange=e=>{const f=e.target.files[0];e.target.value='';if(f)openFile(f,null);};
el.querySelectorAll('.add').forEach(inp=>inp.onchange=async e=>{
  const f=e.target.files[0],atStart=inp.dataset.at==='start';e.target.value='';if(!f)return;
  stop();busy(true);
  let note='';
  try{
    say('Читаю второй файл…');
    let part=await load(f);
    if(part.head.ver!==head.ver||part.head.sr!==head.sr||part.head.mono!==head.mono){
      part=await convert(part);
      note='Параметры файлов различались, поэтому «'+f.name+'» перекодирован. ';
    }
    say('Склеиваю…');
    const added=await wave(part);
    history.push(snap());
    const time=part.l.length*fd,old=dur,l=new Uint32Array(n+part.l.length),o=new Uint32Array(l.length);
    let q=atStart?0:file.size;const own=Array.from(part.l,x=>{const v=q;q+=x;return v;});
    if(atStart){
      l.set(part.l);l.set(len,part.l.length);
      o.set(own);o.set(off.map(x=>x+part.blob.size),own.length);
      file=new Blob([part.blob,file]);
      joins=[time,...joins.map(t=>t+time)];lastJoin=time;
      if(peaks&&added)peaks=joinPeaks(added,peaks);else peaks=null;
      names=[part.name,...names];pos=time;
    }else{
      l.set(len);l.set(part.l,n);
      o.set(off);o.set(own,n);
      file=new Blob([file,part.blob]);
      joins=[...joins,old];lastJoin=old;
      if(peaks&&added)peaks=joinPeaks(peaks,added);else peaks=null;
      names=[...names,part.name];pos=old;
    }
    vbr=vbr||part.vbr||part.head.br!==head.br;
    selA=selB=null;len=l;off=o;n=l.length;win=Math.min(30,n*fd);refresh();
    say(note+'Файлы склеены. Жёлтая черта на волне – место стыка.');
  }catch(err){say('Не получилось приклеить: '+(err.message||'файл не читается.'));}
  finally{busy(false);}
});
$('hear').onclick=()=>preview(lastJoin,lastJoin);
$('undo').onclick=()=>{
  const h=history.pop();if(!h)return;
  stop();({file,off,len,n,vbr,peaks,joins,names,pos,lastJoin}=h);
  selA=selB=null;refresh();say('Последнее действие отменено.');
};
// перекодировать файл под параметры уже открытой записи
async function convert(part){
  say('Параметры отличаются – подгоняю второй файл…');
  const Ctx=window.OfflineAudioContext||window.webkitOfflineAudioContext;
  const buf=await new Ctx(1,1,head.sr).decodeAudioData(await part.blob.arrayBuffer());
  const ch=head.mono?1:2,kbps=head.sr>=32000?192:128;
  const L=buf.getChannelData(0),R=buf.numberOfChannels>1?buf.getChannelData(1):L;
  const enc=new lamejs.Mp3Encoder(ch,head.sr,kbps),out=[],B=1152;
  const l=new Int16Array(B),r=new Int16Array(B);
  const pcm=v=>Math.max(-32768,Math.min(32767,Math.round(v*32767)));
  for(let i=0,k=0;i<buf.length;i+=B,k++){
    const m=Math.min(B,buf.length-i);
    for(let j=0;j<m;j++){
      if(ch===1)l[j]=pcm((L[i+j]+R[i+j])/2);
      else{l[j]=pcm(L[i+j]);r[j]=pcm(R[i+j]);}
    }
    const x=ch===1?enc.encodeBuffer(l.subarray(0,m)):enc.encodeBuffer(l.subarray(0,m),r.subarray(0,m));
    if(x.length)out.push(new Uint8Array(x));
    if(k%200===0){say('Подгоняю второй файл: '+Math.round(i/buf.length*100)+'%');await new Promise(q=>setTimeout(q));}
  }
  const end=enc.flush();if(end.length)out.push(new Uint8Array(end));
  return load(new File(out,part.name,{type:'audio/mpeg'}));
}
/* ---------- кадры ---------- */
function blobOf(ranges){
  const parts=[];
  for(const[a,b]of ranges){
    let s=off[a],e=s;
    for(let i=a;i<b;i++){
      if(off[i]!==e){parts.push(file.slice(s,e));s=off[i];}
      e=off[i]+len[i];
    }
    parts.push(file.slice(s,e));
  }
  return new Blob(parts,{type:'audio/mpeg'});
}
const frame=t=>Math.max(0,Math.min(n,Math.round(t/fd)));

/* ---------- проигрывание ---------- */
const SPEEDS=[1,1.5,2];let speed=0,awake=false,lock=null;
$('speed').onclick=()=>{
  speed=(speed+1)%SPEEDS.length;audio.defaultPlaybackRate=audio.playbackRate=SPEEDS[speed];
  $('speed').textContent=String(SPEEDS[speed]).replace('.',',')+'×';
};
// экран не гаснет, пока идёт прослушивание (если браузер это разрешает)
async function keepAwake(on){
  awake=on;
  try{
    if(on&&!lock&&navigator.wakeLock){
      const l=await navigator.wakeLock.request('screen');
      if(!awake||lock){l.release();return;}
      lock=l;l.addEventListener('release',()=>{if(lock===l)lock=null;});
    }else if(!on&&lock){const l=lock;lock=null;await l.release();}
  }catch(e){}
}
function playRanges(ranges,until=null){
  stop();
  ranges=ranges.filter(([a,b])=>b>a);
  if(!ranges.length)return;
  let t=0;map=ranges.map(([a,b])=>{const m={t,src:a*fd,d:(b-a)*fd};t+=m.d;return m;});
  url=URL.createObjectURL(blobOf(ranges));
  audio.src=url;audio.playbackRate=SPEEDS[speed];keepAwake(true);stopAt=until;playing=true;
  audio.play().catch(()=>{stop();say('Браузер не смог воспроизвести файл.');});
  $('play').textContent='Пауза';
  requestAnimationFrame(tick);
}
function play(){if(pos>=dur-.05)pos=0;playRanges([[Math.min(n-1,frame(pos)),n]]);}
// 3 секунды до места реза и 3 после, кусок [a,b) пропущен
function preview(a,b){
  const ia=frame(a),ib=frame(b),around=Math.round(3/fd),from=Math.max(0,ia-around),to=Math.min(n,ib+around);
  pos=ia>from?from*fd:ib*fd;
  playRanges([[from,ia],[ib,to]]);
}
function srcTime(t){
  let m=map[0];for(const x of map){if(x.t<=t)m=x;else break;}
  return m.src+Math.min(t-m.t,m.d);
}
function tick(){
  if(!playing)return;
  if(audio.currentTime>0){pos=Math.min(dur,srcTime(audio.currentTime));}
  if(stopAt!==null&&audio.currentTime>=stopAt)stop();
  draw();if(playing)requestAnimationFrame(tick);
}
function stop(){
  playing=false;audio.pause();keepAwake(false);
  if(url){audio.removeAttribute('src');audio.load();URL.revokeObjectURL(url);url=null;}
  $('play').textContent='Слушать';
}
audio.onended=()=>{if(playing){const m=map[map.length-1];pos=m.src+m.d;stop();draw();}};
$('play').onclick=()=>{playing?stop():play();draw();};
function seek(t){stop();pos=Math.max(0,Math.min(dur,t));draw();}
el.querySelectorAll('[data-j]').forEach(b=>b.onclick=()=>{
  const was=playing;seek(pos+Number(b.dataset.j));if(was)play();
});

/* ---------- выделение и обрезка ---------- */
function order(){if(selA!==null&&selB!==null&&selB<selA)[selA,selB]=[selB,selA];}
$('mA').onclick=()=>{
  stop();selA=pos;if(selB!==null&&selB<=selA)selB=null;update();
  if(selB===null)say('Теперь найдите конец лишнего куска и нажмите «Конец куска».');
};
$('mB').onclick=()=>{stop();selB=pos;order();update();say('Прослушайте результат и нажмите «Обрезать».');};
$('cancel').onclick=()=>{stop();selA=selB=null;update();};
function cutNow(){
  stop();
  const ia=frame(selA),ib=frame(selB),a=ia*fd,b=ib*fd;
  if(ib<=ia||b-a<.1){say('Кусок слишком короткий.');return;}
  if(n-(ib-ia)<3){say('Нельзя вырезать всю запись.');return;}
  history.push(snap());
  const l=new Uint32Array(n-(ib-ia)),o=new Uint32Array(l.length);
  l.set(len.subarray(0,ia));l.set(len.subarray(ib),ia);
  o.set(off.subarray(0,ia));o.set(off.subarray(ib),ia);
  if(peaks){
    const x=Math.round(a*PPS),y=Math.round(b*PPS);
    peaks=joinPeaks(peaks.subarray(0,x),peaks.subarray(Math.min(y,peaks.length)));
  }
  const move=t=>t<=a?t:t-(b-a);
  joins=joins.filter(t=>t<=a||t>=b).map(move);
  lastJoin=lastJoin>a&&lastJoin<b?(joins.length?joins[joins.length-1]:0):move(lastJoin);
  len=l;off=o;n=l.length;pos=a;selA=selB=null;
  refresh();say('Кусок '+fmt(b-a)+' вырезан. Можно отмечать следующий или сохранить файл.');
}
function keepOnly(){
  stop();
  const ia=frame(selA),ib=frame(selB),a=ia*fd,b=ib*fd;
  if(b-a<.1||ib-ia<3){say('Кусок слишком короткий.');return;}
  history.push(snap());
  len=len.slice(ia,ib);off=off.slice(ia,ib);n=len.length;
  if(peaks)peaks=peaks.slice(Math.round(a*PPS),Math.min(peaks.length,Math.round(b*PPS)));
  joins=joins.filter(t=>t>a&&t<b).map(t=>t-a);
  lastJoin=joins.length?joins[joins.length-1]:0;
  pos=0;selA=selB=null;
  refresh();say('Оставлен только выделенный кусок: '+fmt(b-a)+'. Вернуть всё можно кнопкой «Отменить».');
}
function hearSelection(){
  const a=frame(selA),b=frame(selB);pos=a*fd;playRanges([[a,b]]);
}
function update(){
  const box=$('sel'),ready=selA!==null&&selB!==null;
  box.textContent='';box.hidden=!ready;
  if(ready){
    const h=document.createElement('b');h.textContent='Выделено: '+fmt(selA)+' – '+fmt(selB)+' ('+fmt(selB-selA)+')';box.append(h);
    for(const[label,get,set]of[['Начало',()=>selA,v=>selA=v],['Конец',()=>selB,v=>selB=v]]){
      const r=document.createElement('div');r.className='edge';
      const sp=document.createElement('span');sp.textContent=label+': '+fmt(get());r.append(sp);
      for(const d of[-.1,.1])r.append(mk(d<0?'−0,1':'+0,1',()=>{stop();set(Math.max(0,Math.min(dur,get()+d)));order();update();}));
      box.append(r);
    }
    let r=document.createElement('div');r.className='arow';
    r.append(mk('Прослушать выделенное',hearSelection),mk('Прослушать без куска',()=>preview(selA,selB)));box.append(r);
    r=document.createElement('div');r.className='arow';
    const c=mk('Обрезать',cutNow);c.className='red';r.append(c);box.append(r);
    r=document.createElement('div');r.className='arow';r.append(mk('Оставить только выделенное',keepOnly));box.append(r);
  }
  $('mB').disabled=selA===null;
  $('cancel').hidden=selA===null;
  $('undo').disabled=!history.length;
  let bytes=tags.pre.size+tags.post.size;for(let i=0;i<n;i++)bytes+=len[i];
  $('sum').textContent=history.length?'Длительность: '+fmt(dur)+' · Размер: ~'+mb(bytes)+'. Сохранится как «'+outName()+'».':'Сейчас: '+fmt(dur)+' · '+mb(bytes)+'. Сначала обрежьте кусок или приклейте файл.';
  $('save').disabled=$('saveas').disabled=$('share').disabled=!history.length;
  draw();
}
const mb=b=>b<1048576?Math.round(b/1024)+' КБ':(b/1048576).toFixed(1).replace('.',',')+' МБ';
function mk(t,f){const b=document.createElement('button');b.textContent=t;b.onclick=f;return b;}
function fmt(t){
  const d=Math.round(t*10),s=Math.floor(d/10),h=Math.floor(s/3600),m=Math.floor(s/60)%60;
  const ss=String(s%60).padStart(2,'0')+'.'+d%10;
  return h?h+':'+String(m).padStart(2,'0')+':'+ss:m+':'+ss;
}
function say(t){$('barmsg').textContent=t;}

/* ---------- рисование ---------- */
function ctxOf(c){
  const r=window.devicePixelRatio||1,w=c.clientWidth,h=c.clientHeight;
  if(c.width!==Math.round(w*r)){c.width=Math.round(w*r);c.height=Math.round(h*r);}
  const g=c.getContext('2d');g.setTransform(r,0,0,r,0,0);g.clearRect(0,0,w,h);return[g,w,h];
}
function paint(c,from,span){
  const[g,w,h]=ctxOf(c),css=getComputedStyle(document.documentElement),col=k=>css.getPropertyValue(k).trim();
  const X=t=>(t-from)/span*w;
  const band=(a,b,color,al)=>{g.globalAlpha=al;g.fillStyle=color;g.fillRect(X(a),0,Math.max(2,X(b)-X(a)),h);g.globalAlpha=1;};
  if(selA!==null)band(Math.min(selA,selB??pos),Math.max(selA,selB??pos),col('--danger'),selB===null?.16:.3);
  let top=.01;if(peaks)for(const x of peaks)if(x>top)top=x;
  g.fillStyle=col('--wave');
  for(let x=0;x<w;x+=3){
    const t=from+x/w*span;if(t<0||t>=dur)continue;
    let v=.04;
    if(peaks){const i=Math.floor(t*PPS),j=Math.max(i+1,Math.floor((t+3*span/w)*PPS));for(let k=i;k<j&&k<peaks.length;k++)if(peaks[k]/top>v)v=peaks[k]/top;}
    g.fillRect(x,h/2-v*h*.44,2,v*h*.88);
  }
  g.fillStyle='#e8a800';for(const t of joins)g.fillRect(X(t)-1,0,3,h);
  g.fillStyle=col('--danger');for(const t of[selA,selB])if(t!==null)g.fillRect(X(t)-1,0,3,h);
  return[g,w,h,X,col];
}
function draw(){
  if(!n||$('ed').hidden||!el.isConnected)return;
  {const[g,w,h,X,col]=paint($('over'),0,dur);
   g.strokeStyle=col('--accent');g.lineWidth=1.5;g.strokeRect(X(pos-win/2),1,Math.max(3,win/dur*w),h-2);
   g.fillStyle=col('--text');g.fillRect(X(pos)-1,0,2,h);}
  {const[g,w,h,,col]=paint($('zoom'),pos-win/2,win);
   g.fillStyle=col('--accent');g.fillRect(w/2-1,0,3,h);
   g.fillStyle=col('--muted');g.font='12px system-ui';g.fillText('на экране '+(win<60?Math.round(win)+' с':fmt(win)),8,16);}
  $('time').textContent=fmt(pos);
}
addEventListener('resize',draw);
matchMedia('(prefers-color-scheme:dark)').addEventListener('change',draw);

/* ---------- жесты ---------- */
const zoomBy=k=>{win=Math.max(Math.min(3,dur),Math.min(dur,win*k));draw();};
$('zin').onclick=()=>zoomBy(.5);$('zout').onclick=()=>zoomBy(2);
{
  const c=$('zoom'),pts=new Map();let moved=0;
  c.onpointerdown=e=>{c.setPointerCapture(e.pointerId);if(!pts.size)moved=0;else moved=99;pts.set(e.pointerId,e.clientX);stop();};
  c.onpointermove=e=>{
    if(!pts.has(e.pointerId))return;
    const old=pts.get(e.pointerId);
    if(pts.size===2){
      const other=[...pts].find(([k])=>k!==e.pointerId)[1];
      const a=Math.abs(old-other),b=Math.abs(e.clientX-other);
      if(a>10&&b>10)zoomBy(a/b);
    }else{moved+=Math.abs(e.clientX-old);seek(pos-(e.clientX-old)/c.clientWidth*win);}
    pts.set(e.pointerId,e.clientX);
  };
  c.onpointerup=e=>{
    if(pts.size===1&&moved<6){const r=c.getBoundingClientRect();seek(pos+((e.clientX-r.left)/r.width-.5)*win);}
    pts.delete(e.pointerId);
  };
  c.onpointercancel=e=>pts.delete(e.pointerId);
  const o=$('over');let down=false;
  const go=e=>{const r=o.getBoundingClientRect();seek((e.clientX-r.left)/r.width*dur);};
  o.onpointerdown=e=>{down=true;o.setPointerCapture(e.pointerId);go(e);};
  o.onpointermove=e=>{if(down)go(e);};
  o.onpointerup=o.onpointercancel=()=>down=false;
}

/* ---------- сохранение ---------- */
// служебный первый кадр, чтобы плееры показывали верную длительность и перематывали
function infoFrame(ranges){
  const src=hb,v1=head.ver===3,side=v1?(head.mono?17:32):(head.mono?9:17);
  let bi=1,size=0;
  for(;bi<15;bi++){size=Math.floor((v1?144:72)*(v1?BR1:BR2)[bi]*1000/head.sr);if(size>=4+side+116)break;}
  const f=new Uint8Array(size),dv=new DataView(f.buffer);
  f.set([255,src[1]|1,(bi<<4)|(src[2]&12),src[3]]);
  const sizes=[];for(const[a,b]of ranges)for(let i=a;i<b;i++)sizes.push(len[i]);
  const total=sizes.reduce((s,x)=>s+x,size);
  let p=4+side;
  f.set([...(vbr?'Xing':'Info')].map(c=>c.charCodeAt(0)),p);
  dv.setUint32(p+4,7);dv.setUint32(p+8,sizes.length);dv.setUint32(p+12,total);p+=16;
  let bytes=size,k=0;
  for(let i=0;i<100;i++){
    const t=Math.floor(i*sizes.length/100);while(k<t)bytes+=sizes[k++];
    f[p+i]=Math.min(255,Math.floor(bytes/total*256));
  }
  return f;
}
function result(){
  const r=[[0,n]];
  return new Blob([tags.pre,infoFrame(r),blobOf(r),tags.post],{type:'audio/mpeg'});
}
// имя всегда по файлу, который открыли первым
let mainName='';
const outName=()=>'Обрез '+mainName;
/* Папка «Диктофон суды»: пользователь выбирает её один раз, дальше пишем прямо туда */
const FOLDER='Диктофон суды',MP3=[{description:'MP3',accept:{'audio/mpeg':['.mp3']}}];
let dir=null;
function store(mode,fn){
  return new Promise((ok,no)=>{
    const o=indexedDB.open('mp3-rezak',1);
    o.onupgradeneeded=()=>o.result.createObjectStore('kv');
    o.onerror=()=>no(o.error);
    o.onsuccess=()=>{const db=o.result,t=db.transaction('kv',mode),r=fn(t.objectStore('kv'));t.oncomplete=()=>{db.close();ok(r.result);};t.onerror=()=>no(t.error);};
  });
}
function showFolder(){
  const can=canPick('showDirectoryPicker');
  $('folder').textContent=can?(dir?'Папка сохранения: «'+dir.name+'».':'При первом сохранении выберите: Documents → «'+FOLDER+'».')
    :'Здесь браузер не даёт выбрать папку: файл попадёт в «Загрузки».';
  $('redir').hidden=!(can&&dir);
  $('saveas').hidden=!canPick('showSaveFilePicker');
}
if(canPick('showDirectoryPicker'))store('readonly',s=>s.get('dir')).then(d=>{dir=d||null;showFolder();}).catch(()=>{});
showFolder();
$('redir').onclick=()=>{dir=null;store('readwrite',s=>s.delete('dir')).catch(()=>{});showFolder();say('Нажмите «Сохранить mp3» и выберите новую папку.');};
async function write(handle,data){const w=await handle.createWritable();await w.write(data);await w.close();}
async function freeName(d,name){
  for(let i=1;;i++){
    const x=i===1?name:name.replace(/(\.mp3)?$/i,' ('+i+')$1');
    try{await d.getFileHandle(x);}catch(e){if(e.name==='NotFoundError')return x;if(e.name!=='TypeMismatchError')throw e;}
  }
}
function download(data,filename){
  const a=document.createElement('a'),u=URL.createObjectURL(data);
  a.href=u;a.download=filename;document.body.append(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(u),60000);
}
// окно «Сохранить как»: в нём можно перейти в любую папку телефона
async function saveAs(data,filename){
  if(canPick('showSaveFilePicker')){
    try{
      const h=await window.showSaveFilePicker({suggestedName:filename,types:MP3,startIn:'documents'});
      await write(h,data);say('Сохранено: '+h.name+'.');return;
    }catch(e){if(e.name==='AbortError'){say('Сохранение отменено.');return;}}
  }
  await download(data,filename);
  say('Файл «'+filename+'» отправлен в «Загрузки» (Download). Перенесите его в «'+FOLDER+'» через «Файлы».');
}
async function saveToFolder(data,filename){
  try{
    if(!dir){
      dir=await window.showDirectoryPicker({mode:'readwrite',startIn:'documents',id:'mp3rezak'});
      store('readwrite',s=>s.put(dir,'dir')).catch(()=>{});showFolder();
    }else if(await dir.queryPermission({mode:'readwrite'})!=='granted'&&await dir.requestPermission({mode:'readwrite'})!=='granted'){
      say('Нет доступа к папке. Нажмите «Сохранить в другое место».');return;
    }
    const name=await freeName(dir,filename);
    await write(await dir.getFileHandle(name,{create:true}),data);
    say('Сохранено в папку «'+dir.name+'»: '+name+'.');
  }catch(e){
    if(e.name==='AbortError'){say('Папка не выбрана, файл не сохранён. Можно нажать «Сохранить в другое место».');return;}
    dir=null;showFolder();await saveAs(data,filename);
  }
}
let saving=false;
async function doSave(how){
  if(saving)return;
  saving=true;stop();
  try{await how(result(),outName());}
  catch(e){say('Сохранить не получилось'+(e&&e.message?': '+e.message:'.'));}
  finally{saving=false;}
}
$('save').onclick=()=>doSave(canPick('showDirectoryPicker')?saveToFolder:saveAs);
$('saveas').onclick=()=>doSave(saveAs);
function canShare(){
  try{return !!navigator.canShare&&navigator.canShare({files:[new File(['x'],'a.mp3',{type:'audio/mpeg'})]});}catch(e){return false;}
}
$('share').onclick=async()=>{
  stop();
  try{await navigator.share({files:[new File([result()],outName(),{type:'audio/mpeg'})]});}
  catch(e){if(e.name!=='AbortError')say('Поделиться не получилось – используйте «Сохранить».');}
};

return{el,show:()=>draw(),leave:()=>stop()};
}
