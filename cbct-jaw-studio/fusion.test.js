"use strict";
const assert=require("node:assert/strict"),fs=require("node:fs");
const C=require("./core"),A=require("./tooth-ai"),T=require("./tooth"),O=require("./oral");
const D=require("./dental"),R=require("./roots"),F=require("./fusion"),G=require("./guard");
const v=C.demo(),grid=D.dentalGeometry(v,[0,1,2],[1,1,1]),auto=grid.detect(1280);
const path=D.dentalPath(auto.points,.3),bite=auto.bite,frame=T.frame(v,grid,bite);
const spec=A.crop(v,grid,path,bite),shape=spec.dims.map((n,i)=>Math.round((n-1)*spec.step[i]/.3)+1);
const step=shape.map((n,i)=>(spec.dims[i]-1)*spec.step[i]/(n-1));
for(const sign of [-1,1]) {
  const key=sign===1?"upper":"lower";
  const input=fs.readFileSync("examples/"+key+".stl");
  const mesh=O.read(new Uint8Array(input).buffer,"stl",true).mesh;
  const raw=T.collect([mesh],frame.local,path,sign);
  const entries=[],mask=new Uint8Array(shape[0]*shape[1]*shape[2]);
  const expected=sign===1?[7,6,5,4,3,2,1,9,10,11,12,13,14,15]:[31,30,29,28,27,26,25,17,18,19,20,21,22,23];
  // Independent idealized CBCT masks. Omit a whole tooth and leave a second
  // tooth without its root. Shift a weak label and keep a manual one.
  C.teeth(sign<0).forEach((tooth,i)=>{
    if(i===4) return;
    const label=expected[i]+(i===2?1:0);
    const entry={label,raw:label,lower:sign<0,weak:true};
    if(i===13) entry.manual=expected[i];
    const id=entries.push(entry);
    const [x,y,z]=[tooth.x,tooth.y,0].map((n,k)=>(n-v.origin[k]-spec.start[k])/step[k]);
    for(let j=Math.round(y)-15;j<=Math.round(y)+15;j++)
      for(let h=Math.round(x)-15;h<=Math.round(x)+15;h++){
        if(Math.hypot(h-x,j-y)>12.2) continue;
        for(let dz=2;dz<(i===9?14:53);dz++) mask[((Math.round(z)+sign*dz)*shape[1]+j)*shape[0]+h]=id;
      }
  });
  const original=structuredClone(entries),data=A.labels(spec,shape,mask,{entries});
  const info=A.arch(data,sign,bite,6,path);
  A.transfer(raw,info);
  F.combine(raw,info,grid,path,555);
  assert.equal(info.fusion.added,1);
  assert.deepEqual(info.fusion.gaps,[]);
  assert.equal(info.ids.length,14);
  assert.deepEqual(info.ids.map(id=>info.data.report.entries[id-1].label),expected);
  assert.deepEqual(entries,original);
  const {centers}=T.partition(raw,info.numbers,6);
  const sample=g=>A.roots(R.sample(g,{centers,depth:6,bite,sign},555),info);
  const vol=sample(grid),before=vol.labels.slice();
  assert.equal(vol.parts[5],null);
  assert.equal(vol.parts[10],null);
  F.recoverRoots(vol,info);
  assert.ok(vol.parts[5] && vol.parts[10]);
  assert.ok(before.every((id,i)=>!id || vol.labels[i]===id));
  const blank=sample({...grid,sample:()=>0});
  F.recoverRoots(blank,info);
  assert.ok(!blank.parts[5] && !blank.parts[10]);
  const blocked=A.arch(data,sign,bite,6,path);
  raw.owners.fill(0);
  F.combine(raw,blocked,grid,path,555);
  assert.ok(blocked.fusion.blocked);
  assert.equal(blocked.ids.length,13);
  // Simulate a real space by removing crown faces while retaining the
  // deeper oral surface, and blank the corresponding CBCT column.
  const target=C.teeth(sign<0)[4];
  const x=target.x-v.origin[0],y=target.y-v.origin[1];
  const gapGrid={...grid,sample:(u,w,z)=>Math.hypot(u-x,w-y)<5?0:grid.sample(u,w,z)};
  const gapRaw=T.collect([mesh],frame.local,path,sign);
  for(let j=0;j<gapRaw.heights.length;j++) {
    const part=gapRaw.component[j];
    if(part.top<3 && Math.abs(part.total/part.n-32)<3) gapRaw.heights[j]=10;
  }
  const gap=A.arch(data,sign,bite,6,path);
  A.transfer(gapRaw,gap);
  F.combine(gapRaw,gap,gapGrid,path,555);
  assert.equal(gap.fusion.added,0);
  assert.deepEqual(gap.fusion.gaps,[[4,5]]);
  const draft=fs.readFileSync("examples/synthetic-"+key+"-guard-DRAFT-NOT-FOR-WEAR.stl");
  assert.ok(G.check(O.read(new Uint8Array(draft).buffer,"stl",true).mesh)>0);
  console.log(key,"missing crown, root recovery, weak label, blank volume, poor overlap and STL checks passed.");
  if(sign===1) {
    const copies=9;
    const large=Buffer.concat([input.subarray(0,84),...Array(copies).fill(input.subarray(84))]);
    large.writeUInt32LE(input.readUInt32LE(80)*copies,80);
    const scan=O.read(new Uint8Array(large).buffer,"stl",true);
    assert.ok(scan.reduced && scan.mesh.triangles.length<=450000);
    const shell=G.create(T.collect([scan.mesh],frame.local,path,sign),sign,4,1.6,.4);
    assert.ok(G.stl(shell,frame.world).byteLength>84);
  }
}
