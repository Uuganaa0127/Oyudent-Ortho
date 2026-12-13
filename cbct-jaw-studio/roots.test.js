"use strict";
const assert=require("node:assert/strict");
const {dentalGeometry,dentalPath}=require("./dental");
const T=require("./tooth"),RootLab=require("./roots"),CBCT=require("./core");
const fs=require("node:fs"),path=require("node:path"),Oral=require("./oral");
const demo=CBCT.demo(),grid=dentalGeometry(demo,[0,1,2],[1,1,1]);
const auto=grid.detect(1280),curve=dentalPath(auto.points,.3),frame=T.frame(demo,grid,auto.bite);
const same=(a,b)=>assert.ok(CBCT.norm(CBCT.sub(a,b))<1e-5);
const distance=(p,q)=>CBCT.norm(CBCT.sub(p,q));
const zero=()=>[0,0,0,0,0,0];

for(const sign of [-1,1]) {
  const bytes=fs.readFileSync(path.join(__dirname,"examples",sign===1?"upper.stl":"lower.stl"));
  const scan=Oral.read(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),"stl",true);
  // Register a displaced copy of the STL to the correct CBCT frame.
  const target=[[1,2,3],[22,4,7],[4,17,9]],delta=[12,-7,9];
  const registration=Oral.fit(target.map(p=>CBCT.add(p,delta)),target);
  const raw=T.collect([scan.mesh],p=>frame.local(registration.transform(CBCT.add(p,delta))),curve,sign);
  const cuts=T.boundaries(grid,curve,auto.bite,sign,555,6);
  const {centers,model}=T.partition(raw,cuts,6);
  const obj={centers,depth:6,bite:auto.bite,sign,model,moves:centers.map(zero)};
  const r=RootLab.estimate(RootLab.sample(grid,obj,555));
  assert.equal(r.parts.filter(Boolean).length,14);
  for(let i=1;i<centers.length;i++) {
    const part=r.parts[i];
    assert.equal(part.warning,"");
    assert.ok(part.mesh.moving.every(id=>id===i));
    assert.ok(sign*part.tip[2]>17 && sign*part.tip[2]<23);
    assert.ok(distance(part.tip.slice(0,2),centers[i].slice(0,2))<4);
  }
  const id=7,part=r.parts[id],pivot=centers[id];
  const index=model.moving.indexOf(id)*3;
  const crown=Array.from(model.vertices.slice(index,index+3));
  const root=Array.from(part.mesh.vertices.slice(0,3));
  obj.moves[id]=[1,2,-1,10,15,-4];
  const before=r.labels.slice();
  for(const progress of [0,.25,.5,1]) {
    const poses=RootLab.poses(obj,progress);
    assert.ok(poses.every((pose,i)=>i===id || pose===null));
    if(!progress) {assert.equal(poses[id],null);continue;}
    const transform=poses[id].transform;
    for(const p of [crown,root,part.tip])
      same(transform(p),CBCT.move(p,pivot,[1,2,-1].map(x=>x*progress),[10,15,-4].map(x=>x*progress)));
    assert.ok(Math.abs(distance(transform(crown),transform(root))-distance(crown,root))<1e-6);
  }
  assert.deepEqual(r.labels,before);
  obj.moves[id]=[0,0,0,0,10,0];
  const rotation=RootLab.poses(obj,1)[id];
  same(rotation.transform(pivot),pivot);
  assert.ok(distance(rotation.transform(part.tip),part.tip)>2);
  const at=r.labels.indexOf(id);
  RootLab.change(r,[[at,id+1]]);
  assert.equal(r.labels[at],id+1);
  RootLab.undo(r);assert.deepEqual(r.labels,before);
  RootLab.estimate(r,1e6);
  assert.equal(r.parts.filter(Boolean).length,0);
  console.log(sign<0?"Lower":"Upper","14 linked demo regions, rigid transforms, unchanged neighbors and undo passed.");
}

// Nonuniform spacing with two divergent branches attached to one crown.
function phantom(slices) {
  return {pitch:[.35,.42,.65],span:[24,25,(slices-1)*.65],sizes:[70,61,slices],
    sample(x,y,k) {
      const z=k*.65;
      if(z>20) return -300;
      const dx=Math.abs(x-12),dy=y-12;
      const dense=z<9?dx*dx+dy*dy<8:(dx-2)**2+dy*dy<1.7;
      return dense?1100:50;
    }};
}
const obj={centers:[null,[12,12,3]],depth:6,bite:0,sign:1};
const roots=RootLab.estimate(RootLab.sample(phantom(50),obj,500));
const label=(x,y,k)=>roots.labels[k*roots.plane+Math.round(y/roots.step)*roots.w+Math.round(x/roots.step)];
assert.equal(label(10,12,14),1);
assert.equal(label(14,12,14),1);
assert.equal(label(12,12,14),0);
assert.equal(roots.parts[1].warning,"");
RootLab.change(roots,[[roots.plane*5+roots.w*5+5,1]]);
assert.match(roots.parts[1].warning,/Disconnected/);
RootLab.undo(roots);assert.equal(roots.parts[1].warning,"");
const crop=RootLab.estimate(RootLab.sample(phantom(22),obj,500));
assert.equal(crop.parts[1].edge,true);
assert.throws(()=>RootLab.sample(phantom(5),obj,500),/Insufficient/);
console.log("Branching, anisotropic spacing, disconnected edits, cropped volume and missing data passed.");
