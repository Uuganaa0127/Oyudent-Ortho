"use strict";

// Sparse blocks keep the original volume untouched. Zero means use the estimate.
// Store both sides of each change so undo also restores previous manual labels.
function createCorrections(scan) {
  const blocks=new Map(),undo=[],redo=[];
  const pitch=scan.basis.map(axis=>Math.hypot(...axis));
  const [w,h]=scan.dims;
  let count=0,historySize=0,stroke=null;
  function get(index) {
    return blocks.get(index>>>12)?.[index&4095] || 0;
  }
  function put(index,code) {
    const key=index>>>12;
    if(!blocks.has(key)) blocks.set(key,new Uint8Array(4096));
    const block=blocks.get(key),offset=index&4095;
    count+=Number(code!==0)-Number(block[offset]!==0);
    block[offset]=code;
  }
  function begin(axis,radius,sphere,label) {
    stroke={axis,radius,sphere,code:label+1,previous:null,changes:[]};
  }
  function stamp(point) {
    const {axis,radius,sphere,code,changes}=stroke;
    const extent=pitch.map((s,i)=>!sphere && i===axis?0:radius/s);
    const lo=point.map((p,i)=>Math.max(0,Math.ceil(p-extent[i])));
    const hi=point.map((p,i)=>Math.min(scan.dims[i]-1,Math.floor(p+extent[i])));
    for(let z=lo[2];z<=hi[2];z++) for(let y=lo[1];y<=hi[1];y++) {
      const yz=((z-point[2])*pitch[2])**2+((y-point[1])*pitch[1])**2;
      if(yz>radius*radius) continue;
      for(let x=lo[0];x<=hi[0];x++) {
        if(yz+((x-point[0])*pitch[0])**2>radius*radius) continue;
        const index=(z*h+y)*w+x,old=get(index);
        if(old===code) continue;
        // The import limit of 160M voxels leaves four bits for the two labels.
        changes.push(index*16+old*4+code);
        put(index,code);
      }
    }
  }
  function paint(q) {
    if(!stroke) return;
    if(!q) {stroke.previous=null;return;}
    const start=stroke.previous || q;
    const distance=Math.hypot(...q.map((n,i)=>(n-start[i])*pitch[i]));
    const steps=Math.max(1,Math.ceil(distance/stroke.radius*1.5));
    for(let t=1;t<=steps;t++) stamp(q.map((n,i)=>start[i]+(n-start[i])*t/steps));
    stroke.previous=q.slice();
  }
  function finish() {
    if(!stroke) return false;
    const {changes}=stroke;
    stroke=null;
    if(!changes.length) return false;
    redo.length=0;
    undo.push(Uint32Array.from(changes));
    historySize+=changes.length;
    while(undo.length>1 && (historySize>4000000 || undo.length>60)) historySize-=undo.shift().length;
    return true;
  }
  function replay(forward) {
    const from=forward?redo:undo,to=forward?undo:redo;
    if(!from.length) return;
    const changes=from.pop();
    for(const change of changes) put(change>>>4,forward?change&3:(change>>>2)&3);
    to.push(changes);
    historySize+=forward?changes.length:-changes.length;
  }
  function clear() {
    if(!count) return;
    begin(0,1,false,-1);
    for(const [key,block] of blocks) for(let i=0;i<block.length;i++) {
      if(block[i]) stroke.changes.push((key*4096+i)*16+block[i]*4);
    }
    blocks.clear();
    count=0;
    finish();
  }
  function label(q) {
    return get((Math.round(q[2])*h+Math.round(q[1]))*w+Math.round(q[0]))-1;
  }
  function apply(mesh) {
    const sums=[null,[0,0,0],[0,0,0]],counts=[0,0,0];
    for(let i=0;i<mesh.moving.length;i++) {
      const code=count?get(mesh.voxel[i]):0;
      const id=code?code-1:mesh.automatic[i];
      mesh.moving[i]=id;
      if(!id) continue;
      counts[id]++;
      for(let a=0;a<3;a++) sums[id][a]+=mesh.vertices[i*3+a];
    }
    return sums.map((sum,id)=>counts[id]?sum.map(v=>v/counts[id]):null);
  }
  return {begin,paint,finish,replay,clear,label,apply,
    get painting(){return !!stroke;},get count(){return count;},
    get canUndo(){return !!undo.length;},get canRedo(){return !!redo.length;}};
}
if(typeof module!=="undefined") module.exports=createCorrections;
