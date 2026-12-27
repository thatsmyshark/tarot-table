import { DurableObject } from "cloudflare:workers";

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname === "/ws") {
      const room = (url.searchParams.get("room") || "lobby").slice(0, 40);
      return env.ROOM.get(env.ROOM.idFromName(room)).fetch(req);
    }
    return new Response(PAGE, { headers: { "content-type": "text/html;charset=utf-8" } });
  }
};

const uid = () => crypto.randomUUID().slice(0, 8);
function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = crypto.getRandomValues(new Uint32Array(1))[0] % (i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
function fresh() {
  const make = (c) => ({ k: uid(), c, z: c < 22 ? "M" : "m", x: 0, y: 0, r: 0, u: false });
  const all = [...Array(78).keys()].map(make);
  return shuffle(all);
}

export class Room extends DurableObject {
  async load() {
    this.s ||= (await this.ctx.storage.get("s")) || { cards: fresh(), seats: [], show: [false, false] };
  }
  async fetch(req) {
    await this.load();
    const q = new URL(req.url).searchParams;
    const pid = q.get("pid") || uid();
    let seat = this.s.seats.indexOf(pid);
    if (seat < 0 && this.s.seats.length < 2) seat = this.s.seats.push(pid) - 1;
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ seat, solo: (q.get("room") || "").startsWith("solo") });
    await this.save();
    const imgs = await this.ctx.storage.list({ prefix: "img:" });
    for (const [key, d] of imgs) server.send(JSON.stringify({ t: "img", c: +key.slice(4), d }));
    this.sync();
    return new Response(null, { status: 101, webSocket: client });
  }
  save() { return this.ctx.storage.put("s", this.s); }
  sync(gone) {
    const open = this.ctx.getWebSockets().filter((w) => w !== gone);
    const here = [0, 1].map((n) => open.some((w) => w.deserializeAttachment().seat === n));
    for (const w of open) {
      const { seat, solo } = w.deserializeAttachment();
      const cards = this.s.cards.map((card) => {
        const hand = card.z[0] === "h" ? +card.z[1] : -1;
        const visible = hand >= 0 ? solo || hand === seat || this.s.show[hand] : card.u;
        return visible ? card : { ...card, c: -1 };
      });
      try { w.send(JSON.stringify({ t: "state", cards, seat, solo, show: this.s.show, here })); } catch {}
    }
  }
  async webSocketMessage(ws, raw) {
    await this.load();
    const { seat, solo } = ws.deserializeAttachment();
    if (seat < 0 && !solo) return;
    const m = JSON.parse(raw);
    const cards = this.s.cards;
    if (m.t === "img") {
      if (!(m.c >= 0 && m.c <= 78) || !/^data:image\/jpeg;base64,[A-Za-z0-9+\/=]+$/.test(m.d) || m.d.length > 400000) return;
      await this.ctx.storage.put("img:" + m.c, m.d);
      for (const w of this.ctx.getWebSockets()) w.send(raw);
      return;
    }
    if (m.t === "reset") { this.s.cards = fresh(); this.s.show = [false, false]; }
    if (m.t === "show" && seat >= 0) this.s.show[seat] = !this.s.show[seat];
    if (m.t === "shuffle" && (m.z === "M" || m.z === "m")) {
      const pile = cards.filter((c) => c.z === m.z || c.z === "d" + m.z);
      pile.forEach((c) => Object.assign(c, { z: m.z, u: false, r: 0, k: uid() }));
      this.s.cards = cards.filter((c) => !pile.includes(c)).concat(shuffle(pile));
    }
    const i = cards.findIndex((c) => c.k === m.k);
    if (i >= 0) {
      const card = cards[i];
      const locked = !solo && card.z[0] === "h" && +card.z[1] !== seat;
      if (locked) return;
      if (m.t === "rot") card.r = (card.r + (m.deg === 90 ? 90 : 180)) % 360;
      if (m.t === "flip") card.u = !card.u;
      if (m.t === "move" && ["M", "m", "dM", "dm", "t", "h0", "h1"].includes(m.z)) {
        const home = card.c < 22 ? "M" : "m";
        const z = m.z === "t" || m.z[0] === "h" ? m.z : m.z[0] === "d" ? "d" + home : home;
        if (z === home) Object.assign(card, { u: false, r: 0, k: uid() });
        else if (z[0] === "d") card.u = true;
        else if (z[0] === "h") card.u = false;
        else if (card.z !== "t") card.u = true;
        Object.assign(card, { z, x: Math.max(0, Math.min(900, +m.x || 0)), y: Math.max(0, Math.min(460, +m.y || 0)) });
        cards.splice(i, 1);
        cards.push(card);
      }
    }
    await this.save();
    this.sync();
  }
  async webSocketClose(ws) { await this.load(); this.sync(ws); }
}

const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Tarot Table</title>
<link href="https://fonts.googleapis.com/css2?family=IM+Fell+English+SC&family=Karla:wght@400;700&display=swap" rel="stylesheet">
<style>
body{margin:0;background:#141b2e;color:#efe6cf;font:15px Karla,sans-serif;padding:10px}
main{max-width:1000px;margin:auto}
header,.bar,.hand{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
h1{font:30px 'IM Fell English SC',serif;margin:0 auto 0 0}
button{background:none;color:#efe6cf;border:1px solid #c9a45c;border-radius:3px;padding:7px 12px;font:inherit;cursor:pointer}
button:hover,button:focus-visible{background:#c9a45c;color:#141b2e}
#wrap{overflow:auto;margin:8px 0}
#table{position:relative;width:1000px;height:630px;background:#243456;border:6px double #c9a45c;box-sizing:content-box}
.slot{position:absolute;width:100px;height:166px;border:1px dashed #c9a45c;text-align:center;font-size:12px}
.slot span{position:absolute;top:170px;left:0;width:100%}
.hand{min-height:176px;background:#1d2945;padding:6px;margin:6px 0}
.card{width:100px;height:166px;border-radius:7px;background:#f3ecda;color:#26201a;border:1px solid #8a6d35;box-sizing:border-box;overflow:hidden;position:relative;touch-action:none;cursor:grab;user-select:none;flex:none}
#table .card{position:absolute}
.card img{width:100%;height:100%;object-fit:cover;pointer-events:none}
.card b{position:absolute;top:0;left:0;right:0;height:26px;display:flex;align-items:center;justify-content:center;background:#f3ecda;font:11px 'IM Fell English SC',serif;text-align:center;line-height:1}
.card i{position:absolute;inset:26px 0 0;display:grid;place-items:center;font:normal 34px 'IM Fell English SC',serif;color:#7a2e3a}
.back{background:repeating-linear-gradient(45deg,#7a2e3a 0 6px,#66222e 6px 12px);border:3px solid #c9a45c}
.sel{outline:3px solid #fff}
</style></head><body><main>
<header><h1>Tarot Table</h1><span id="who">Connecting…</span><button id="invite">Copy invite link</button><button id="reset">Reset table</button></header>
<div class="bar"><button data-a="flip">Flip (F)</button><button data-a="rot">Reverse (R)</button><button data-a="side">Turn sideways</button><button data-a="art">Change this card's art</button><button id="backart">Change card back</button></div>
<div id="their"></div><div class="hand" id="h-top"></div>
<div id="wrap"><div id="table" data-z="t"></div></div>
<div class="bar"><span id="mine">Your hand</span><button id="show">Reveal my hand</button></div><div class="hand" id="h-bot"></div>
<input type="file" id="file" accept="image/*" hidden></main>
<script>
var majors='The Fool,The Magician,The High Priestess,The Empress,The Emperor,The Hierophant,The Lovers,The Chariot,Strength,The Hermit,Wheel of Fortune,Justice,The Hanged Man,Death,Temperance,The Devil,The Tower,The Star,The Moon,The Sun,Judgement,The World'.split(',');
var ranks='Ace,Two,Three,Four,Five,Six,Seven,Eight,Nine,Ten,Page,Knight,Queen,King'.split(',');
var names=majors.slice();
['Wands','Cups','Swords','Pentacles'].forEach(function(s){ranks.forEach(function(r){names.push(r+' of '+s)})});
function $(id){return document.getElementById(id)}
var q=new URLSearchParams(location.search),room=q.get('room');
if(!room){room=Math.random().toString(36).slice(2,8);history.replaceState(0,'','?room='+room)}
var pid=localStorage.getItem('pid');if(!pid){pid=Math.random().toString(36).slice(2);localStorage.setItem('pid',pid)}
var S,ws,sel,art={},drag,target;
function send(o){if(ws.readyState===1)ws.send(JSON.stringify(o))}
function connect(){
 ws=new WebSocket(location.origin.replace('http','ws')+'/ws?room='+encodeURIComponent(room)+'&pid='+pid);
 ws.onmessage=function(e){var m=JSON.parse(e.data);if(m.t==='img')art[m.c]=m.d;else S=m;if(S&&!drag)render()};
 ws.onclose=function(){$('who').textContent='Connection lost. Retrying…';setTimeout(connect,2000)};
}
function cardEl(c){
 var d=document.createElement('div');d.className='card'+(c.k===sel?' sel':'');d.dataset.k=c.k;
 var src=art[c.c<0?78:c.c];
 if(c.c<0&&!src)d.classList.add('back');
 else{
  if(src){var im=new Image();im.src=src;if(c.r===180)im.style.transform='rotate(180deg)';d.appendChild(im)}
  else{var n=document.createElement('i');n.textContent=c.c<22?c.c:names[c.c].split(' ')[0];if(c.r===180)n.style.transform='rotate(180deg)';d.appendChild(n)}
  if(c.c>=0){var b=document.createElement('b');b.textContent=names[c.c]+(c.r===180?' (reversed)':'');d.appendChild(b)}
 }
 if(c.r===90||c.r===270)d.style.transform='rotate('+c.r+'deg)';
 d.onpointerdown=down;return d;
}
function render(){
 var me=S.seat<0?0:S.seat,t=$('table');t.textContent='';
 $('who').textContent=(S.solo?'Solo practice':S.seat<0?'Watching':'You are player '+(S.seat+1))+(S.here[1-me]?', other player is here':', waiting for the other player');
 $('show').textContent=S.show[me]?'Hide my hand':'Reveal my hand';
 [['M','Major Arcana',20,30],['m','Minor Arcana',20,280],['dM','Major discard',880,30],['dm','Minor discard',880,280]].forEach(function(p){
  var pile=S.cards.filter(function(c){return c.z===p[0]});
  var s=document.createElement('div');s.className='slot';s.dataset.z=p[0];s.style.left=p[2]+'px';s.style.top=p[3]+'px';
  if(pile.length)s.appendChild(cardEl(pile[pile.length-1]));
  var l=document.createElement('span');l.textContent=p[1]+': '+pile.length;s.appendChild(l);
  if(p[0].length===1){var b=document.createElement('button');b.textContent='Shuffle '+(p[0]==='M'?'major':'minor');b.style.cssText='position:absolute;left:10px;top:'+(p[3]+192)+'px';b.onclick=function(){send({t:'shuffle',z:p[0]})};t.appendChild(b)}
  t.appendChild(s);
 });
 S.cards.forEach(function(c){if(c.z==='t'){var e=cardEl(c);e.style.left=c.x+'px';e.style.top=c.y+'px';t.appendChild(e)}});
 [['h-bot',me],['h-top',1-me]].forEach(function(h){
  var box=$(h[0]);box.textContent='';box.dataset.z='h'+h[1];
  S.cards.forEach(function(c){if(c.z==='h'+h[1])box.appendChild(cardEl(c))});
 });
 $('their').textContent="Other player's hand"+(S.show[1-me]?' (revealed)':'');
}
function down(e){
 e.preventDefault();var el=e.currentTarget,r=el.getBoundingClientRect();sel=el.dataset.k;
 drag={el:el,k:sel,sx:e.clientX,sy:e.clientY,dx:e.clientX-r.left,dy:e.clientY-r.top,moved:false};
}
addEventListener('pointermove',function(e){
 if(!drag)return;
 if(Math.abs(e.clientX-drag.sx)+Math.abs(e.clientY-drag.sy)<6&&!drag.moved)return;
 if(!drag.moved){drag.moved=true;document.body.appendChild(drag.el);drag.el.style.position='fixed';drag.el.style.pointerEvents='none';drag.el.style.zIndex=9}
 drag.el.style.left=e.clientX-drag.dx+'px';drag.el.style.top=e.clientY-drag.dy+'px';
});
addEventListener('pointerup',function(e){
 if(!drag)return;var d=drag;drag=null;
 if(d.moved){
  var under=document.elementFromPoint(e.clientX,e.clientY),z=under&&under.closest('[data-z]');d.el.remove();
  if(z){
   var r=$('table').getBoundingClientRect(),x=e.clientX-d.dx-r.left-6,y=e.clientY-d.dy-r.top-6;
   if(z.dataset.z==='t'){
    var near=S.cards.filter(function(c){return c.z==='t'&&c.k!==d.k&&Math.abs(c.x-x)<50&&y>c.y-50&&y<c.y+166});
    if(near.length){var low=near.reduce(function(a,b){return b.y>a.y?b:a});x=low.x;y=low.y+28}
   }
   send({t:'move',k:d.k,z:z.dataset.z,x:x,y:y});
  }
 }
 render();
});
function act(a){
 var c=S&&S.cards.find(function(c){return c.k===sel});if(!c)return alert('Tap a card first.');
 if(a==='art'){if(c.c<0)return alert('Turn the card face up first.');target=c.c;$('file').click()}
 else send({t:a==='flip'?'flip':'rot',k:sel,deg:a==='side'?90:180});
}
document.querySelectorAll('[data-a]').forEach(function(b){b.onclick=function(){act(b.dataset.a)}});
addEventListener('keydown',function(e){if(e.key==='f')act('flip');if(e.key==='r')act('rot')});
$('backart').onclick=function(){target=78;$('file').click()};
$('file').onchange=function(){
 var f=this.files[0];if(!f)return;var im=new Image();
 im.onload=function(){var v=document.createElement('canvas');v.width=300;v.height=500;
  var s=Math.max(300/im.width,500/im.height);v.getContext('2d').drawImage(im,(300-im.width*s)/2,(500-im.height*s)/2,im.width*s,im.height*s);
  send({t:'img',c:target,d:v.toDataURL('image/jpeg',0.8)})};
 im.src=URL.createObjectURL(f);this.value='';
};
$('show').onclick=function(){send({t:'show'})};
$('reset').onclick=function(){if(confirm('Gather all cards and reshuffle for both players?'))send({t:'reset'})};
$('invite').onclick=function(){navigator.clipboard.writeText(location.href);this.textContent='Link copied'};
connect();
</script></body></html>`;
