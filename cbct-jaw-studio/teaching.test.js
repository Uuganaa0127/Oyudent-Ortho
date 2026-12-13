"use strict";
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const T=require("./teaching.js"),Oral=require("./oral.js");
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-5,`${a} differs from ${b}`);
const same=(p,q)=>p.forEach((v,i)=>close(v,q[i]));
const hinge=T.hinge(10);
same(hinge.transform([30,29,19]),[30,29,19]);
assert.ok(hinge.transform([0,-35,-4])[2]<-4);
const arch=T.arch(true);
let changed=0;
arch.teeth.forEach((t,i)=>{
  const p=[t.x,t.y,t.z];
  const before=T.toothPose(t,i,0).transform(p);
  if(Math.hypot(...before.map((v,j)=>v-p[j]))>1e-5) changed++;
  same(T.toothPose(t,i,.5).transform(p),p.map((v,j)=>(v+before[j])/2));
  same(T.toothPose(t,i,1).transform(p),p);
  same(T.compose(T.toothPose(t,i,0),hinge).transform(p),hinge.transform(before));
});
assert.equal(changed,4);
assert.equal(T.retainer().length,arch.crowns.length);
assert.ok(T.guard().vertices.every(Number.isFinite));

// Verify each exported facet against the corresponding pose in the lesson.
for(const key of ["upper","lower","lower-before"]) {
  const bytes=fs.readFileSync(path.join(__dirname,"examples",key+".stl"));
  const buffer=bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length);
  const {mesh,points}=Oral.read(buffer,"stl",true);
  assert.ok(mesh.normals.every(Number.isFinite));
  assert.equal(points.length,30000);
  assert.equal(Oral.read(buffer,"stl").mesh,undefined);
  const source=key==="upper"?T.arch(false):arch;
  let index=0;
  [source.base,...source.crowns].forEach((part,k)=>{
    const pose=key==="lower-before"&&k?T.toothPose(source.teeth[k-1],k-1,0):null;
    for(const id of part.triangles) {
      const p=part.vertices.subarray(id*3,id*3+3);
      const offset=mesh.triangles[index++]*3;
      same(pose?pose.transform(p):p,mesh.vertices.subarray(offset,offset+3));
    }
  });
  assert.equal(index,mesh.triangles.length);
}
console.log("Teaching poses, hinge, appliances and all three example STL surfaces passed.");
