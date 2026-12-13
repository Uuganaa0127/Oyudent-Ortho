"use strict";
const assert=require("node:assert/strict");
const B=require("./bite"),G=require("./guard"),O=require("./oral"),fs=require("node:fs");
const rectangle=(x0,x1,z,y0=-5,y1=5)=>({xyz:Float32Array.of(x0,y0,z,x1,y0,z,x1,y1,z,x0,y1,z),faces:Uint32Array.of(0,1,2,0,2,3)});
function join(...parts) {
  const xyz=[],faces=[];
  for(const p of parts) {for(const i of p.faces) faces.push(xyz.length/3+i);xyz.push(...p.xyz);}
  return {xyz:Float32Array.from(xyz),faces:Uint32Array.from(faces)};
}
const flat=G.create(rectangle(-5,5,0),1,4,1,0);
const params={opening:0,minimum:.8,clearance:0,motion:{forward:2,lateral:2,drop:0}};
const broad=rectangle(-5,5,-1.1);
const uneven=join(rectangle(-5,0,-1.1),rectangle(0,3,-1.1),rectangle(3,5,-3));
const bump=z=>join(broad,rectangle(-7,-6.5,z));

assert.throws(()=>B.path({forward:NaN,lateral:1,drop:0}),/distances/);
const sequence=B.path({forward:2.5,lateral:1,drop:.6});
assert.equal(sequence.length,8);
assert.equal(sequence[3].dy,-2.5);
assert.equal(sequence[5].dx,1);
assert.equal(sequence[6].drop,.3);
assert.equal(sequence[7].dx,-1);
const asymmetry=B.adjust(flat,uneven,1,params).review;
const {unbalanced,final}=asymmetry.report.balance;
assert.ok(!unbalanced.ok && final.ok);
assert.ok(Math.abs(final.left-final.right)<10);
assert.deepEqual(asymmetry.issues,[]);
console.log("Uneven coverage",unbalanced,"after",final);
const unilateral=B.adjust(flat,join(rectangle(-5,0,-1.1),rectangle(0,5,-3)),1,params).review;
assert.ok(unilateral.issues.some(s=>s.includes("bilateral")));
const corrected=B.adjust(flat,bump(-.95),1,params).review;
assert.deepEqual(corrected.issues,[]);
assert.ok(corrected.poses[4].before<-.049 && corrected.poses[4].after>=-.0001);
assert.ok(corrected.poses[6].before>0);
const blocked=B.adjust(flat,bump(-.8),1,params).review;
assert.equal(blocked.poses[0].conflicts,0);
assert.ok(blocked.issues.includes("Left interference") && blocked.poses[4].conflicts>0);
const flip=mesh=>({...mesh,xyz:mesh.xyz.map((v,i)=>i%3===2?-v:v)});
const mirrored=B.adjust(G.create(flip(rectangle(-5,5,0)),-1,4,1,0),flip(bump(-.95)),-1,params).review;
assert.ok(mirrored.poses[6].before<-.049 && mirrored.poses[4].before>0);
const opened=B.adjust(flat,broad,1,{...params,motion:{forward:2,lateral:2,drop:.6}}).review;
assert.ok(opened.poses[2].after>=.5999);
console.log("Motion direction, separation and conflict checks passed.");
const read=key=>O.read(new Uint8Array(fs.readFileSync("examples/"+key+".stl")).buffer,"stl",true).mesh;
const pair=B.pair(read("upper"),read("lower"));
for(const key of ["upper","lower"]) {
  const sign=key==="upper"?1:-1,opponent=pair[sign===1?"lower":"upper"];
  const base=G.create(pair[key],sign,4,1.6,.4);
  const fixed=base.vertices.slice(),other=opponent.xyz.slice();
  const model=B.adjust(base,opponent,sign,{...params,opening:1.2,minimum:1.2});
  const {issues,report,poses}=model.review;
  assert.deepEqual(issues,[]);
  assert.equal(poses.length,7);
  assert.ok(report.balance.final.ok && report.minimum>=1.1999);
  for(const pose of poses) {
    assert.ok(pose.before<0 && pose.after>=-.0001 && pose.conflicts===0);
    assert.ok(pose.contacts.includes(3) && !pose.contacts.includes(2));
  }
  assert.notDeepEqual(poses[4].contacts,poses[6].contacts);
  assert.deepEqual(other,opponent.xyz);
  assert.deepEqual(fixed,base.vertices);
  for(let i=0;i<fixed.length;i++) if(i%6!==2) assert.equal(model.vertices[i],fixed[i]);
  const file=G.stl(model,pair.world);
  const output="examples/synthetic-"+key+"-motion-guard-DRAFT-NOT-FOR-WEAR.stl";
  if(process.argv.includes("--samples")) fs.writeFileSync(output,new Uint8Array(file));
  assert.deepEqual(fs.readFileSync(output),Buffer.from(file));
  const parsed=O.read(file,"stl",true);
  assert.ok(!parsed.reduced && G.check(parsed.mesh)>0);
  assert.equal(parsed.mesh.triangles.length,model.triangles.length);
  console.log(key,report.balance,report.minimum,poses.length,"positions checked");
}
