"use strict";
const assert=require("node:assert/strict");
const {dentalGeometry,dentalPath,segmentJaws}=require("./dental.js");
const Surface=require("./surface.js");
const CBCT=require("./core.js");

// Acquisition columns point posterior, rows right, slices superior.
const rotated={dims:[5,4,3],basis:[[0,2,0],[-.5,0,0],[0,0,1.5]],
  data:Float32Array.from({length:60},(_,i)=>i)};
const grid=dentalGeometry(rotated,[1,0,2],[-1,1,1]);
assert.deepEqual(grid.local([1,2,1]),[.5,2,1.5]);
assert.deepEqual(grid.voxel(.5,2,1.5),[1,2,1]);
assert.equal(grid.sample(.5,2,1),31);
assert.equal(grid.sample(.75,3,1),29);
assert.equal(grid.sample(1.5,8,2),44);
assert.ok(Number.isNaN(grid.sample(2,8,2)));

const scan=CBCT.demo();
const dental=dentalGeometry(scan,[0,1,2],[1,1,1]);
const auto=dental.detect(1280);
assert.ok(auto.found);
assert.ok(Math.abs(auto.bite-dental.span[2]/2)<1);
const path=dentalPath(auto.points,.3);
for(let i=1;i<path.length-1;i++) {
  const p=path[i],dx=path[i+1].x-path[i-1].x,dy=path[i+1].y-path[i-1].y;
  assert.ok(Math.abs(p.nx*dx+p.ny*dy)<1e-8);
  assert.ok(Math.abs(Math.hypot(p.nx,p.ny)-1)<1e-8);
}
const mask=segmentJaws(dental,path,auto.bite,555,23);
assert.ok(mask.centers[1][2]<mask.centers[2][2]);
for(const lower of [true,false]) {
  for(const tooth of CBCT.teeth(lower)) {
    const p=[tooth.x+1.9,tooth.y,tooth.z].map((v,i)=>v-scan.origin[i]);
    assert.equal(mask.at(...p),lower?1:2);
  }
}
assert.equal(mask.at(0,0,0),0);

function layer(z,color,opacity) {
  return {depth:[z],frame:{data:[...color,255]},opacity};
}
const bone=layer(1,[255,0,0],.5),lower=layer(2,[0,255,0],1),upper=layer(3,[0,0,255],0);
const output={data:new Uint8ClampedArray(4)};
Surface.composite([bone,lower,upper],output);
assert.deepEqual([...output.data],[128,128,0,255]);
bone.opacity=0;
Surface.composite([bone,lower,upper],output);
assert.deepEqual([...output.data],[0,255,0,255]);
bone.opacity=1;
Surface.composite([upper,lower,bone],output);
assert.deepEqual([...output.data],[255,0,0,255]);
console.log("Rotated geometry, arch normals, demo jaw labels and depth compositing passed.");

const createCorrections=require("./corrections.js");
const edits=createCorrections(rotated);
const q=[1,2,1];
const tinyMesh={
  vertices:Float32Array.of(0,2,1.5,0,2,3),
  voxel:Uint32Array.of(31,51),
  automatic:Uint8Array.of(1,2),
  moving:new Uint8Array(2)
};
edits.begin(2,1.6,false,2);
edits.paint(q);
edits.finish();
edits.apply(tinyMesh);
assert.deepEqual([...tinyMesh.moving],[2,2]);
assert.equal(edits.label([1,0,1]),2);
assert.equal(edits.label([2,2,1]),-1);
assert.equal(edits.label([1,2,2]),-1);
edits.begin(2,1.6,true,0);
edits.paint(q);
edits.finish();
edits.apply(tinyMesh);
assert.deepEqual([...tinyMesh.moving],[0,0]);
edits.replay(false);
assert.equal(edits.label(q),2);
edits.replay(true);
assert.equal(edits.label(q),0);
edits.begin(2,1,false,-1);
edits.paint(q);
edits.finish();
edits.apply(tinyMesh);
assert.deepEqual([...tinyMesh.moving],[1,0]);
edits.clear();
assert.equal(edits.count,0);
edits.replay(false);
assert.equal(edits.label([1,2,2]),0);
assert.equal(createCorrections(rotated).count,0);
console.log("Manual slice edits, physical brush radius, restore, undo, redo and mesh labels passed.");
