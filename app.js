'use strict';
/* ============ Chess Mirror — app logic ============ */
function clamp(v,a,b){return Math.max(a,Math.min(b,v));}
function avg(a){return a.length?a.reduce((x,y)=>x+y,0)/a.length:0;}
function frac(a,f){return a.length?a.filter(f).length/a.length:0;}
function median(a){if(!a.length)return 0;const s=[...a].sort((x,y)=>x-y);return s[Math.floor(s.length/2)];}
const PIECE_NAMES={p:'pawn',n:'knight',b:'bishop',r:'rook',q:'queen',k:'king'};

/* ---------- chess.com api ---------- */
async function fetchJSON(url){let r;try{r=await fetch(url);}catch(e){r=await fetch('https://api.allorigins.win/raw?url='+encodeURIComponent(url));}
  if(!r.ok)throw new Error('HTTP '+r.status+' for '+url);return r.json();}
async function loadGames(username,onProg){
  const u=username.trim().toLowerCase();
  const profile=await fetchJSON('https://api.chess.com/pub/player/'+u);
  let stats={};try{stats=await fetchJSON('https://api.chess.com/pub/player/'+u+'/stats');}catch(e){}
  const archives=((await fetchJSON('https://api.chess.com/pub/player/'+u+'/games/archives')).archives)||[];
  let games=[];
  const months=archives.slice(-8).reverse();
  for(const a of months){
    if(onProg)onProg('fetching games, month '+a.split('/player/')[1]);
    let ms={games:[]};try{ms=await fetchJSON(a);}catch(e){await new Promise(res=>setTimeout(res,400));}
    games=games.concat(ms.games.filter(g=>g.rules==='chess'&&g.pgn));
    if(games.length>=400)break;
  }
  games=games.slice(0,400);
  return {profile,stats,games};
}

/* ---------- clocks ---------- */
function parseClk(pgn){
  const out=[];const re=/\[%clk\s+([\d:.]+)\]/g;let m;
  while((m=re.exec(pgn))){
    const parts=m[1].split(':');let s=0;
    for(const p of parts)s=s*60+parseFloat(p);
    out.push(s);
  }
  return out;
}
function baseTime(tc){const n=parseFloat(tc);return isNaN(n)?300:n;}

/* ---------- extraction ---------- */
function phaseOf(fenBefore,plyIdx){
  let n=0;const board=fenBefore.split(' ')[0];
  for(const ch of board){const c=ch.toLowerCase();if(c>='a'&&c<='z'&&c!=='k')n++;}
  if(plyIdx<20)return 'opening';
  if(n<=8)return 'endgame';
  return 'middle';
}
function extractUserMoves(games,username){
  const out=[];
  const u=username.trim().toLowerCase();
  games.forEach((g,gi)=>{
    const white=((g.white&&g.white.username)||'').toLowerCase()===u;
    const black=((g.black&&g.black.username)||'').toLowerCase()===u;
    if(!white&&!black)return;
    let hist=null;
    try{const t=new Chess();if(!t.load_pgn(g.pgn,{strict:false}))return;hist=t.history({verbose:true});}catch(e){return;}
    if(!hist||!hist.length)return;
    const clks=parseClk(g.pgn);
    const base=baseTime(g.time_control||'300');
    const sim=new Chess();
    const fens=[sim.fen()];
    for(let i=0;i<hist.length;i++){sim.move(hist[i].san);fens.push(sim.fen());}
    for(let i=0;i<hist.length;i++){
      const moverWhite=(i%2===0);
      if(moverWhite!==white)continue;
      const mv=hist[i];const san=mv.san;
      const castle=(san==='O-O'||san==='O-O-O');
      let timeSec=null;
      if(clks.length>=hist.length){
        const after=clks[i];const before=(i===0?base:clks[i-1]);
        timeSec=clamp(before-after,0,600);
      }
      out.push({
        game:gi,
        fenBefore:fens[i],
        fenAfter:fens[i+1],
        san:san,
        uci:mv.from+mv.to+(mv.promotion||''),
        piece:PIECE_NAMES[mv.piece]||mv.piece,
        capture:!!mv.captured,
        castle:castle,
        check:san.indexOf('+')>=0,
        promo:!!mv.promotion,
        phase:phaseOf(fens[i],i),
        timeSec:timeSec
      });
    }
  });
  return out;
}

/* ---------- profile ---------- */
const PHASES=['opening','middle','endgame'];
function topOpenLines(games,username,minCount){
  const u=username.trim().toLowerCase();
  const c={};
  games.forEach(g=>{
    const white=((g.white&&g.white.username)||'').toLowerCase()===u;
    const black=((g.black&&g.black.username)||'').toLowerCase()===u;
    if(!white&&!black)return;
    let game=null;try{game=new Chess();if(!game.load_pgn(g.pgn,{strict:false}))return;}catch(e){return;}
    const hist=game.history();
    let line=[];
    for(let i=0;i<hist.length&&line.length<6;i++){
      if((i%2===0)===white)line.push(hist[i]);
      if(line.length>=6)break;
    }
    if(line.length>=3)c[line.join(' ')]=(c[line.join(' ')]||0)+1;
  });
  return Object.keys(c).filter(k=>c[k]>=minCount).sort((a,b)=>c[b]-c[a]).slice(0,6).map(k=>({line:k,n:c[k]}));
}
function buildProfile(username,games,recs){
  const P={username:username,games:games.length,moves:recs.length};
  P.acl=Math.round(avg(recs.map(r=>r.loss||0)));
  P.blunderRate=+frac(recs,r=>(r.loss||0)>300).toFixed(3);
  P.bigBlunderRate=+frac(recs,r=>(r.loss||0)>500).toFixed(3);
  const bl=recs.filter(r=>(r.loss||0)>300).map(r=>r.loss||0);
  P.avgBlunder=Math.round(bl.length?avg(bl):300);
  P.captureRate=+frac(recs,r=>r.capture).toFixed(3);
  P.checkRate=+frac(recs,r=>r.check).toFixed(3);
  P.pieceFreq={};
  recs.forEach(r=>{P.pieceFreq[r.piece]=(P.pieceFreq[r.piece]||0)+1;});
  for(const ph of PHASES){
    const rs=recs.filter(r=>r.phase===ph);
    P['moves_'+ph]=rs.length;
    P['cap_'+ph]=+frac(rs,r=>r.capture).toFixed(3);
    P['bl_'+ph]=+frac(rs,r=>(r.loss||0)>300).toFixed(3);
    const ts=rs.filter(r=>r.timeSec!=null).map(r=>r.timeSec);
    P['time_'+ph]=ts.length?Math.round(avg(ts)):null;
  }
  const times=recs.filter(r=>r.timeSec!=null).map(r=>r.timeSec);
  P.avgTime=times.length?+avg(times).toFixed(1):null;
  /* castling */
  const byGame={};
  recs.forEach(r=>{if(!byGame[r.game])byGame[r.game]=[];byGame[r.game].push(r);});
  const castles=[];let noCastle=0;
  Object.keys(byGame).forEach(k=>{
    const idx=byGame[k].findIndex(r=>r.castle);
    if(idx>=0)castles.push(idx+1);else noCastle++;
  });
  P.castleAvg=castles.length?+avg(castles).toFixed(1):null;
  P.neverCastle=+((noCastle/Object.keys(byGame).length)||0).toFixed(2);
  /* queen early */
  let qEarly=0,withQ=0;
  Object.keys(byGame).forEach(k=>{
    const idx=byGame[k].findIndex(r=>r.piece==='queen');
    if(idx>=0){withQ++;if(idx<12)qEarly++;}
  });
  P.queenEarly=withQ?+(qEarly/withQ).toFixed(2):0;
  /* openings */
  P.openLines=topOpenLines(games,username,2);
  P.firstMove=(function(){
    const c={};
    topOpenLines(games,username,1).forEach(o=>{const f=o.line.split(' ')[0];c[f]=(c[f]||0)+o.n;});
    const ks=Object.keys(c);if(!ks.length)return null;
    ks.sort((a,b)=>c[b]-c[a]);return ks[0];
  })();
  /* aggression composite */
  const capN=clamp(P.captureRate/0.35,0,1);
  const chkN=clamp(P.checkRate/0.15,0,1);
  const qN=clamp(P.queenEarly/0.8,0,1);
  P.aggression=+((0.45*capN+0.25*chkN+0.30*qN)).toFixed(2);
  /* archetype */
  if(P.blunderRate>=0.12&&P.aggression>=0.5)P.archetype='The Gambler';
  else if(P.blunderRate<0.05&&P.aggression<0.35)P.archetype='The Fortress';
  else if(P.captureRate<0.18)P.archetype='The Grinder';
  else if(P.queenEarly>=0.6)P.archetype='Queen Rusher';
  else if(P.avgTime&&P.avgTime>25)P.archetype='The Thinker';
  else if(P.avgTime&&P.avgTime<6)P.archetype='Speed Demon';
  else P.archetype='The All-Rounder';
  return P;
}

/* ---------- engine wrapper (browser) ---------- */
function Engine(){
  const wasmOK=typeof WebAssembly==='object'&&WebAssembly.validate(Uint8Array.of(0x0,0x61,0x73,0x6d,0x01,0x00,0x00,0x00));
  const w=new Worker(wasmOK?'stockfish.wasm.js':'stockfish.js');
  w.onerror=(e)=>{console.log('sf-error>',e.message||e.filename||'load failed');if(waiter){const t=waiter;waiter=null;matchRe=null;t('worker error: '+(e.message||'load failed'));}};
  let waiter=null,matchRe=null,infos=[],collecting=false;
  w.onmessage=(e)=>{
    const raw=e.data;
    const line=typeof raw==='string'?raw:(raw&&raw.line?raw.line:String(raw));
    if(collecting&&/^info/.test(line))infos.push(line);
    if(waiter&&matchRe&&matchRe.test(line)){const t=waiter;waiter=null;matchRe=null;t(line);}
  };
  const cmd=s=>w.postMessage(s);
  function wait(re,ms){
    ms=ms||60000;
    return new Promise((resolve,reject)=>{
      const to=setTimeout(()=>{waiter=null;matchRe=null;reject(new Error('engine timeout'));},ms);
      waiter=line=>{clearTimeout(to);waiter=null;matchRe=null;resolve(line);};
      matchRe=re;
    });
  }
  function parseCp(m){
    if(m[1]==='mate'){const n=parseInt(m[2]);return n>0?9000-n:-(9000-n);}
    return clamp(parseInt(m[2]),-1500,1500);
  }
  function parseScore(list){
    let last=null;
    for(const l of list){const m=/score (cp|mate) (-?\d+)/.exec(l);if(m)last=m;}
    return last?parseCp(last):0;
  }
  function parseMulti(list,multi){
    const bypv={};
    for(const l of list){
      const mp=/multipv (\d+)/.exec(l);const idx=mp?parseInt(mp[1]):1;
      const sc=/score (cp|mate) (-?\d+)/.exec(l);
      const pv=/pv ([a-h][1-8][a-h][1-8][qrbn]?)/.exec(l);
      if(sc&&pv)bypv[idx]={cp:parseCp(sc),uci:pv[1]};
    }
    return Object.keys(bypv).sort((a,b)=>a-b).map(k=>bypv[k]);
  }
  return {
    async init(){
      cmd('uci');await wait(/uciok/,20000);
      cmd('isready');await wait(/readyok/,10000);
    },
    async evalFen(fen,depth){
      infos=[];collecting=true;
      cmd('position fen '+fen);cmd('go depth '+depth);
      await wait(/^bestmove/,14000);collecting=false;
      return parseScore(infos);
    },
    async topMoves(fen,depth,multi){
      infos=[];collecting=true;
      cmd('position fen '+fen);
      cmd('setoption name MultiPV value '+multi);
      cmd('go depth '+depth);
      await wait(/^bestmove/);collecting=false;
      cmd('setoption name MultiPV value 1');
      return parseMulti(infos,multi);
    },
    quit(){try{cmd('quit');w.terminate();}catch(e){}}
  };
}

/* ---------- analysis driver (browser) ---------- */
async function analyzeAll(games,username,onProg,depth){
  depth=depth||8;
  const recs=extractUserMoves(games,username);
  if(!recs.length)throw new Error('no moves found for '+username);
  const fenSet=new Set();
  recs.forEach(r=>{fenSet.add(r.fenBefore);fenSet.add(r.fenAfter);});
  let list=Array.from(fenSet);
  const caps={6:1800,8:2800,12:3800};
  const cap=caps[depth]||2800;
  if(list.length>cap){
    const step=list.length/cap;
    const smp=[];for(let i=0;i<cap;i++)smp.push(list[Math.floor(i*step)]);
    list=smp;
  }
  const mob=/Mobi|Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  const NW=mob?2:Math.min(4,Math.max(1,Math.floor((navigator.hardwareConcurrency||4)/2))||2);
  const engs=[];
  await Promise.all(Array.from({length:NW},async()=>{
    const e=new Engine();await e.init();engs.push(e);
  }));
  const chunks=engs.map(()=>[]);
  list.forEach((fen,i)=>chunks[i%NW].push(fen));
  const map={};
  let doneN=0;
  await Promise.all(engs.map(async(eng,ci)=>{
    let stuck=0;
    const evalOne=async(fen)=>{
      try{return await eng.evalFen(fen,depth);}catch(e){
        try{eng.quit();}catch(_){}
        eng=new Engine();await eng.init();
        return await eng.evalFen(fen,depth);
      }
    };
    const fens=chunks[ci];
    for(let k=0;k<fens.length;k++){
      try{map[fens[k]]=await evalOne(fens[k]);}
      catch(e){
        map[fens[k]]=null;stuck++;
        if(stuck>6)break;
      }
      doneN++;
      if(doneN%20===0||doneN===list.length){
        onProg(doneN/list.length,'analyzing position '+doneN+' of '+list.length);
      }
    }
  }));
  engs.forEach(e=>{try{e.quit();}catch(_){}});
  window.cmEngine=null;
  recs.forEach(r=>{r.loss=clamp((map[r.fenBefore]!=null?map[r.fenBefore]:0)+(map[r.fenAfter]!=null?map[r.fenAfter]:0),0,1200);});
  const P=buildProfile(username,games,recs);
  P.recCount=recs.length;
  return P;
}

/* ---------- clone move choice ---------- */
function styleScoreFor(c,P,phase){
  let s=1;
  const pf=P.pieceFreq||{};
  const tot=Object.keys(pf).reduce((a,k)=>a+pf[k],0)||1;
  s*=clamp(((pf[c.piece]||tot*0.04)/tot)/(1/6),0.2,2.4);
  const capP=P['cap_'+phase];
  if(capP!=null)s*=clamp((c.capture?capP:(1-capP))/(c.capture?0.25:0.75),0.25,2.4);
  if(c.castle)s*=2.2;
  if(c.check)s*=clamp((P.checkRate||0.08)/0.08,0.4,2);
  if(c.piece==='queen'&&phase!=='endgame')s*=clamp(0.6+(P.queenEarly||0.3),0.6,1.4);
  if(c.towardKing)s*=1+0.8*(P.aggression!=null?P.aggression:0.4);
  return clamp(s,0.05,3.2);
}
function pickCloneMove(cands,P,phase){
  if(cands.length===1)return cands[0];
  const sorted=[...cands].sort((a,b)=>b.cp-a.cp);
  const best=sorted[0].cp;
  const second=sorted[1].cp;
  const gap=best-second;
  const alpha=1/(1+Math.exp(-(gap-140)/70));
  let idx=0,bs=-1e9;
  cands.forEach((c,i)=>{
    const evalN=Math.exp((c.cp-best)/120);
    const s=alpha*evalN+(1-alpha)*styleScoreFor(c,P,phase);
    if(s>bs){bs=s;idx=i;}
  });
  const p=Math.min(0.22,(P.blunderRate!=null?P.blunderRate:0.08)*0.55);
  if(Math.random()<p&&gap<320&&cands.length>1){
    const err=Math.min(450,(P.avgBlunder||300));
    const bad=cands.filter(c=>best-c.cp<=err);
    if(bad.length>1){
      let bi=cands.indexOf(bad[0]),bss=-1;
      bad.forEach(c=>{
        const ss=styleScoreFor(c,P,phase)+Math.random()*0.2;
        if(ss>bss){bss=ss;bi=cands.indexOf(c);}
      });
      idx=bi;
    }
  }
  return cands[idx];
}
function bookMove(P,playedSans){
  if(!P.openLines||!P.openLines.length)return null;
  for(const o of P.openLines){
    const parts=o.line.split(' ');
    if(playedSans.length<parts.length&&parts.slice(0,playedSans.length).join(' ')===playedSans.join(' ')){
      return parts[playedSans.length];
    }
  }
  return null;
}

/* ---------- board ui + app flow (browser only) ---------- */
const GLYPH={p:'♟',n:'♞',b:'♝',r:'♜',q:'♛',k:'♚'};
const board={sel:null,flipped:false,squares:[]};
function buildBoard(){
  const el=document.getElementById('board');
  el.innerHTML='';
  board.squares=[];
  for(let i=0;i<64;i++){
    const row=Math.floor(i/8),col=i%8;
    const r=board.flipped?row:7-row;
    const f=board.flipped?7-col:col;
    const d=document.createElement('div');
    const dark=(r+f)%2===0;
    d.className='sq '+(dark?'dark':'light');
    d.dataset.sq=String.fromCharCode(97+f)+(r+1);
    d.addEventListener('click',()=>onSquare(d));
    el.appendChild(d);board.squares.push(d);
  }
  renderBoard(null);
}
function squareEl(sq){return board.squares.find(d=>d.dataset.sq===sq);}
function renderBoard(hl){
  if(!window.cmGame)return;
  board.squares.forEach(d=>{
    const sq=d.dataset.sq;
    const pc=window.cmGame.get(sq);
    d.innerHTML='';
    d.classList.remove('sel','hl','last');
    if(pc){const s=document.createElement('span');s.textContent=GLYPH[pc.type];s.className=pc.color==='w'?'wp':'bp';d.appendChild(s);}
    if(hl&&hl.includes(sq))d.classList.add('hl');
  });
  const last=window.cmLastMove;
  if(last){const a=squareEl(last.from),b=squareEl(last.to);if(a)a.classList.add('last');if(b)b.classList.add('last');}
}
function onSquare(d){
  const g=window.cmGame;
  if(!g||window.cmThinking||window.cmOver)return;
  if(g.game_over())return;
  const turn=g.turn()==='w'?'w':'b';
  if(turn!==window.cmPlayerColor)return;
  const sq=d.dataset.sq;
  const p=g.get(sq);
  if(board.sel){
    const mv=g.move({from:board.sel,to:sq,promotion:'q'});
    if(mv){window.cmLastMove=mv;board.sel=null;renderBoard();afterPlayerMove();return;}
  }
  if(p&&p.color===turn){board.sel=sq;renderBoard();highlightLegal(sq);return;}
  board.sel=null;renderBoard();
}
function highlightLegal(sq){
  const g=window.cmGame;
  const targets=g.moves({square:sq,verbose:true}).map(m=>m.to);
  renderBoard(targets);
  squareEl(sq).classList.add('sel');
}
function phaseNow(){
  const g=window.cmGame;
  const fen=g.fen();let n=0;
  for(const ch of fen.split(' ')[0]){const c=ch.toLowerCase();if(c>='a'&&c<='z'&&c!=='k')n++;}
  const hist=g.history().length;
  if(hist<20)return 'opening';
  if(n<=8)return 'endgame';
  return 'middle';
}
async function cloneTurn(){
  const g=window.cmGame,P=window.cmProfile;
  let eng=window.cmEngine;
  if(!eng){eng=window.cmEngine=new Engine();await eng.init();}
  if(g.game_over()){endGame();return;}
  window.cmThinking=true;setStatus('your clone is thinking...');
  const t0=Date.now();
  try{
    const hist=g.history();
    const played=hist.filter((_,i)=>(i%2===0)===(window.cmPlayerColor==='b')).slice(-8);
    const book=bookMove(P,played);
    if(book&&Math.random()<0.65&&g.move(book)){
      window.cmLastMove=g.history({verbose:true}).slice(-1)[0];
      renderBoard();
      const wait=clamp((P.avgTime||8)*0.5,400,2500)-(Date.now()-t0);
      if(wait>0)await new Promise(r=>setTimeout(r,wait));
      finishCloneMove();return;
    }
    const cands=await eng.topMoves(g.fen(),11,4);
    if(!cands||!cands.length){finishCloneMove();return;}
    let pick=cands[0];
    for(const c of cands){const mv=g.move(c.uci,{sloppy:true});if(!mv)continue;g.undo();c.san=mv.san;}
    const valid=cands.filter(c=>c.san);
    if(valid.length)pick=pickCloneMove(valid,P,phaseNow());
    g.move(pick.uci,{sloppy:true});
    window.cmLastMove=g.history({verbose:true}).slice(-1)[0];
    renderBoard();
    const wait=clamp((P.avgTime||8)*0.5,400,2500)-(Date.now()-t0);
    if(wait>0)await new Promise(r=>setTimeout(r,wait));
    finishCloneMove();
  }catch(e){window.cmThinking=false;setStatus('engine hiccup, moving on');finishCloneMove();}
}
function finishCloneMove(){
  window.cmThinking=false;
  document.getElementById('movelist').textContent=window.cmGame.history().join(' ');
  if(window.cmGame.game_over()){endGame();return;}
  setStatus('your move');
}
function afterPlayerMove(){
  document.getElementById('movelist').textContent=window.cmGame.history().join(' ');
  if(window.cmGame.game_over()){endGame();return;}
  cloneTurn();
}
function endGame(){
  window.cmOver=true;
  const g=window.cmGame;
  let msg='draw';
  if(g.in_checkmate()){msg=(g.turn()===window.cmPlayerColor)?'your clone wins':'you win';}
  setStatus(msg+' — new game?');
}
function setStatus(t){document.getElementById('status').textContent=t;}

/* ---------- screens ---------- */
function show(id){
  ['setup','loading','profile','play'].forEach(s=>{
    const el=document.getElementById('screen-'+s);
    if(el)el.style.display=(s===id)?'block':'none';
  });
}
function fmtRatings(stats){
  const out=[];
  ['chess_rapid','chess_blitz','chess_bullet'].forEach(k=>{
    const s=stats[k];if(!s||!s.last)return;
    const r=s.record||{};
    out.push({mode:k.replace('chess_',''),rating:s.last.rating,rec:(r.win||0)+'W '+(r.loss||0)+'L '+(r.draw||0)+'D'});
  });
  return out;
}
async function findPlayer(){
  const u=document.getElementById('user').value.trim();
  if(!u)return;
  const msg=document.getElementById('setup-msg');
  msg.textContent='loading '+u+'...';
  try{
    const data=await loadGames(u);
    window.cmData=data;
    const rs=fmtRatings(data.stats);
    document.getElementById('found').innerHTML=
      '<b>'+data.profile.name+'</b> ('+data.profile.username+') · '+data.games.length+' games loaded'+
      '<br>'+rs.map(r=>r.mode+' '+r.rating+' ('+r.rec+')').join(' · ');
    msg.textContent='';
    document.getElementById('btn-build').disabled=false;
  }catch(e){msg.textContent='could not load '+u+' ('+e.message+')';}
}
async function buildClone(){
  const data=window.cmData;
  show('loading');
  const bar=document.getElementById('bar'),lbl=document.getElementById('load-lbl');
  lbl.textContent='feeding the games in...';
  try{
    let P=null;
    try{P=JSON.parse(localStorage.getItem('cm_'+data.profile.username)||'null');}catch(e){P=null;}
    if(P&&P.username===data.profile.username){
      lbl.textContent='welcome back, clone is ready';
      window.cmProfile=P;
      renderProfile(P);
      show('profile');
      return;
    }
    const depth=parseInt(document.getElementById('depth').value);
    P=await analyzeAll(data.games,data.profile.username,(f,t)=>{bar.style.width=(f*100)+'%';lbl.textContent=t;},depth);
    window.cmProfile=P;
    try{localStorage.setItem('cm_'+P.username,JSON.stringify(P));}catch(e){}
    renderProfile(P);
    show('profile');
  }catch(e){
    lbl.textContent='analysis failed: '+e.message;
  }
}
function renderProfile(P){
  const el=document.getElementById('profile-cards');
  const pct=x=>Math.round(x*100)+'%';
  const card=(t,v)=>'<div class="card"><div class="ct">'+t+'</div><div class="cv">'+v+'</div></div>';
  el.innerHTML=
    '<div class="arch">'+P.archetype+'</div>'+
    '<div class="cards">'+
    card('games learned',P.games)+' '+
    card('moves studied',P.moves)+
    card('avg move quality (lower = more human)','~'+P.acl+' cp lost/move')+
    card('blunders',''+pct(P.blunderRate)+' of moves')+
    card('capture rate',pct(P.captureRate))+
    card('aggression',pct(P.aggression))+
    card('queen out early',P.queenEarly>=0?Math.round(P.queenEarly*100)+'% of games':'n/a')+
    card('castling',P.castleAvg!=null?'around move '+P.castleAvg:'rarely')+
    card('avg think time',P.avgTime!=null?P.avgTime+'s':'n/a')+
    card('favorite opener as white',P.firstMove||'n/a')+
    '</div>'+
    (P.openLines&&P.openLines.length?'<div class="op"><b>signature openings</b><br>'+P.openLines.map(o=>o.line+' <span class=n>('+o.n+'x)</span>').join('<br>')+'</div>':'');
}
async function startPlay(color){
  window.cmPlayerColor=color;
  board.flipped=(color==='b');
  show('play');
  buildBoard();
  window.cmGame=new Chess();
  window.cmLastMove=null;window.cmOver=false;window.cmThinking=false;
  document.getElementById('movelist').textContent='';
  setStatus('starting up the clone...');
  if(!window.cmEngine){window.cmEngine=new Engine();await window.cmEngine.init();}
  renderBoard();
  if(color==='b')cloneTurn();else setStatus('your move — you are white');
}
function newGame(color){
  window.cmPlayerColor=color;
  board.flipped=(color==='b');
  show('play');
  buildBoard();
  window.cmGame=new Chess();
  window.cmLastMove=null;window.cmOver=false;window.cmThinking=false;
  document.getElementById('movelist').textContent='';
  renderBoard();
  if(color==='b')cloneTurn();else setStatus('your move — you are white');
}
function boot(){
  show('setup');
  document.getElementById('btn-find').addEventListener('click',findPlayer);
  document.getElementById('btn-build').addEventListener('click',buildClone);
  document.getElementById('btn-white').addEventListener('click',()=>newGame('w'));
  document.getElementById('btn-black').addEventListener('click',()=>newGame('b'));
  document.getElementById('btn-again').addEventListener('click',()=>{show('play');});
  buildBoard();
}
if(typeof document!=='undefined'&&document.getElementById('cm-root')){boot();}
if(typeof module!=='undefined'&&module.exports){
  module.exports={parseClk,extractUserMoves,buildProfile,phaseOf,styleScoreFor,pickCloneMove,bookMove,topOpenLines,loadGames};
}
