"use strict";
const assert=require("node:assert/strict");
const B=require('./bite'),G=require('./guard'),O=require('./oral'),fs=require('fs');
const read=key=>O.read(new Uint8Array(fs.readFileSync('examples/'+key+'.stl')).buffer,'stl',true).mesh;
const upper=read("upper"),lower=read("lower");
const pair=B.pair(upper,lower);
const shifted={...lower,vertices:lower.vertices.map((v,i)=>i%3===0?v+100:v)};
assert.throws(()=>B.pair(lower,upper),/order/);
assert.throws(()=>B.pair(upper,shifted),/overlap/);
for(const key of ['upper','lower']) {
  const sign=key==='upper'?1:-1,opposing=pair[sign===1?'lower':'upper'];
  const before=opposing.xyz.slice(),base=G.create(pair[key],sign,4,1.6,.4);
  const settings={opening:1.2,minimum:1.2,clearance:0};
  const shell=B.adjust(base,opposing,sign,settings);
  const {issues,report:r}=shell.review;
  assert.deepEqual(issues,[]);
  assert.ok(r.before<-.1 && Math.abs(r.after)<.0001 && r.minimum>=1.2 && r.near>0);
  assert.ok(r.removed>0 && r.added>0);
  assert.equal(r.conflicts+r.thin,0);
  assert.deepEqual(before,opposing.xyz);
  for(let i=0;i<base.vertices.length;i++) if(i%6!==2) assert.equal(base.vertices[i],shell.vertices[i]);
  const file=G.stl(shell,pair.world);
  const output='examples/synthetic-'+key+'-paired-guard-DRAFT-NOT-FOR-WEAR.stl';
  if(process.argv.includes("--samples")) fs.writeFileSync(output,new Uint8Array(file));
  assert.deepEqual(fs.readFileSync(output),Buffer.from(file));
  const parsed=O.read(file,"stl",true);
  assert.ok(!parsed.reduced && G.check(parsed.mesh)>0);
  assert.equal(parsed.mesh.triangles.length,shell.triangles.length);
  console.log(key,r);
  if(sign===1) {
    const tight=B.adjust(base,opposing,sign,{...settings,opening:0}).review;
    assert.ok(tight.issues.length && tight.report.conflicts>0 && tight.report.thin>0);
  }
}
// Known parallel planes independently exercise a nonzero target and wall increase.
const plane=z=>({xyz:Float32Array.of(-5,-5,z,5,-5,z,5,5,z,-5,5,z),faces:Uint32Array.of(0,1,2,0,2,3)});
const flat=G.create(plane(0),1,4,1,0);
const goal={opening:0,minimum:1.2,clearance:.2};
// Covering the slope at the edge creates a real clearance conflict when
// the minimum wall is enforced. Restrict the second case to the flat area.
const edge=B.adjust(flat,plane(-1.5),1,goal).review;
assert.ok(edge.issues.length && edge.report.conflicts>0 && !edge.report.thin);
const center=plane(-1.5);
center.xyz=center.xyz.map((v,i)=>i%3===2?v:v*.6);
const thick=B.adjust(flat,center,1,goal).review;
assert.deepEqual(thick.issues,[]);
assert.ok(Math.abs(thick.report.after-.2)<.0001 && thick.report.minimum>=1.1999);
const far=B.adjust(flat,plane(-5),1,{opening:0,minimum:.8,clearance:0}).review;
assert.ok(far.issues.length && !far.report.near);
console.log("Paired guard checks passed.");
