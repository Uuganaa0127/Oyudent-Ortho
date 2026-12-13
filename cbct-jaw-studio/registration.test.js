"use strict";
const assert = require("node:assert/strict");
const core=require('./core'),T=require('./tooth'),R=require('./registration'),O=require('./oral'),D=require('./dental'),S=require('./surface'),fs=require('fs')
const v=core.demo(),g=D.dentalGeometry(v,[0,1,2],[1,1,1]),auto=g.detect(1280),path=D.dentalPath(auto.points,.3),frame=T.frame(v,g,auto.bite);
const mask=D.segmentJaws(g,path,auto.bite,555,23),mesh=S.extract(v,555,q=>mask.at(...g.local(q)));
for(const lower of [true,false]){
 const buf=fs.readFileSync('examples/'+(lower?'lower':'upper')+'.stl');
 const arch=O.read(buf.buffer.slice(buf.byteOffset,buf.byteOffset+buf.byteLength),'stl',true);
 const dst=R.crowns(mesh,frame,path,lower);
 const points=arch.points;
 assert.throws(()=>R.fit(points.slice(0,40),dst,lower),/Insufficient/);
 const fit=R.fit(points.map(p=>core.move(p,[0,0,0],[26,18,-11],[62,-18,120])),dst,lower);
 const err=points.map(p=>core.norm(core.sub(frame.world(fit.transform(core.move(p,[0,0,0],[26,18,-11],[62,-18,120]))),p)));
 const mean=err.reduce((a,b)=>a+b,0)/err.length;
 assert.equal(fit.weak,false);
 assert.ok(fit.coverage>.92 && mean<.3);
 assert.ok(Math.abs(core.norm(core.sub(fit.transform(points[0]),fit.transform(points[100])))-core.norm(core.sub(points[0],points[100])))<1e-8);
 console.log(lower?"Lower":"Upper","mean synthetic transform error",mean.toFixed(3),"mm");
 const wrongScale=R.fit(points.map(p=>p.map(x=>x*2)),dst,lower);
 assert.equal(wrongScale.weak,true);
}
