/* basic.js — «기초 10문항» 고르기 (순수 함수 · 성적표와 challenge.html 이 같이 쓴다 · 2026-12-22 pedagogy-7)
   ─────────────────────────────────────────────────────────────────────────────
   자료는 appdata/basic_<과목>.json(tools/base_drill.py). 그 단원의 lvl 1 문장 가운데 이 학생에게 내도 되는 것만 고른다.
     round  이 학생이 마지막으로 본 회차 — 그 뒤에 배우는 개념은 안 낸다.
     miss   그 앞에서 안 본 회차. 정규 회차에 나오는 문장은 **이미 본 회차**에 나온 것만 낸다
            (아직 안 본 시험의 문장을 연습으로 미리 보여 주지 않는다).
     hold   아직 통과하지 못한 회차에서 틀린 개념. 재시는 같은 은행의 새 문장으로 그 개념을 다시 묻는다 —
            연습이 그 문장을 먼저 보여 주지 않게, 이 개념은 이미 본 문장만 낸다.
   같은 사실을 두 번 묻지 않는다(«A 는 B 다» 의 O 와 «A 는 B 가 아니다» 의 X 는 한 사실). 서로 다른 사실이
   10개가 안 되면 count 가 10 보다 작고, 화면은 단추를 세우지 않는다. */
(function(root){
  var NEED=10;
  function norm(s){ return String(s==null?'':s).replace(/\s+/g,'').replace(/（/g,'(').replace(/）/g,')'); }
  function nums(v){ return (v||[]).map(Number); }
  function pool(data, unit, o){
    var round=Number(o&&o.round)||0, miss=nums(o&&o.miss), hold=(o&&o.hold)||[], out=[];
    ((data&&data.units&&data.units[unit])||[]).forEach(function(q){
      if(!(q.r<=round)) return;
      (q.x||[]).forEach(function(x){
        var ok = x.n ? x.n.some(function(r){ return r<=round&&miss.indexOf(r)<0; }) : hold.indexOf(q.c)<0;
        if(ok) out.push({c:q.c, m:q.m, a:x.a, s:x.s, f:x.a==='X'?x.f:x.s, w:x.w||''});
      });
    });
    return out;
  }
  function count(data, unit, o){ var S={}; pool(data,unit,o).forEach(function(x){ S[norm(x.f)]=1; }); return Object.keys(S).length; }
  function shuffle(a, rnd){ for(var i=a.length-1;i>0;i--){ var j=Math.floor(rnd()*(i+1)), t=a[i]; a[i]=a[j]; a[j]=t; } return a; }
  /* 개념마다 하나씩 돌아가며, O 와 X 를 번갈아 반반에 가깝게. 10개를 못 채우면 [] */
  function pick(data, unit, o, rnd){
    rnd=rnd||Math.random;
    var by={}, order=[], used={}, out=[], n={O:0,X:0};
    shuffle(pool(data,unit,o), rnd).forEach(function(x){ if(!by[x.c]){ by[x.c]=[]; order.push(x.c); } by[x.c].push(x); });
    function take(want){
      for(var i=0;i<order.length;i++){ var L=by[order[i]];
        for(var k=0;k<L.length;k++){ var x=L[k]; if((want&&x.a!==want)||used[norm(x.f)]) continue;
          used[norm(x.f)]=1; n[x.a]++; out.push(x); L.splice(k,1); order.push(order.splice(i,1)[0]); return true; } }
      return false;
    }
    while(out.length<NEED){ var want=n.O===n.X?(rnd()<0.5?'O':'X'):(n.O<n.X?'O':'X'); if(!take(want)&&!take('')) break; }
    return out.length<NEED?[]:shuffle(out, rnd);
  }
  var api={NEED:NEED, norm:norm, pool:pool, count:count, pick:pick};
  root.DTBasic=api; if(typeof module!=='undefined'&&module.exports) module.exports=api;
})(typeof window!=='undefined'?window:globalThis);
