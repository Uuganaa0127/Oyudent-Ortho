"use strict";
const assert=require("node:assert/strict"),A=require("./tooth-ai"),T=require("./tooth"),R=require("./roots");
const voxels=Float32Array.from({length:60},(_,i)=>i);
const oriented=A.crop({dims:[3,4,5],data:voxels},{pitch:[.3,.3,.3],axes:[1,2,0],signs:[-1,1,-1],sizes:[4,5,3]},[{x:.6,y:.6}],.6);
assert.deepEqual(oriented.dims,[4,5,3]);
assert.deepEqual(Array.from(oriented.data.slice(0,5)),[11,8,5,2,23]);
assert.equal(oriented.data.at(-1),48);
const dims=[60,30,90],spec={dims,step:[.3,.3,.3],start:[0,0,0]},bytes=new Uint8Array(60*30*90);
assert.throws(()=>A.labels(spec,dims,bytes),/No tooth/);
assert.throws(()=>A.labels(spec,dims,bytes.slice(1)),/geometry/);
bytes[0]=33;
assert.throws(()=>A.labels(spec,dims,bytes),/Unknown/);
bytes[0]=0;
const bite=12,path=[{x:4,y:4,distance:0},{x:9,y:4,distance:5},{x:14,y:4,distance:10}];
for(let k=5;k<=80;k++) for(let j=8;j<20;j++) for(let i=8;i<21;i++) {
 const p=(k*30+j)*60+i;
 if(k>40) {bytes[p]=1;bytes[p+30]=9;}
 if(k<40) bytes[p]=17; // Deliberately on the wrong side.
}
const labels=A.labels(spec,dims,bytes);
assert.equal(labels.at(-.5,3,15),0);
const up=A.arch(labels,1,bite,6,path),low=A.arch(labels,-1,bite,6,path);
assert.deepEqual(up.ids,[1,9]);
assert.deepEqual(up.conflicts,[false,false]);
assert.deepEqual(low.conflicts,[true]);
const raw=A.transfer({xyz:[4,4,1, 4.2,4,1, 4.2,4.1,1, 9,4,1, 9.1,4,1, 9.2,4.1,1],faces:[0,1,2,3,4,5],heights:[1,1]},up);
assert.deepEqual([...raw.owners],[1,0]);
const {centers}=T.partition(A.surfaces(up),[0,1,2],6);
assert.ok(centers[1] && centers[2] && centers[1][0]<centers[2][0]);
const grid={span:[17.7,8.7,26.7],pitch:spec.step,sizes:dims,sample:()=>100};
const vol=A.roots(R.sample(grid,{centers,depth:6,bite,sign:1},200),up);
assert.ok(vol.ai && vol.parts[1] && vol.parts[2]);
assert.ok(vol.parts[1].tip[0]<vol.parts[2].tip[0]);
assert.ok(vol.parts[1].tip[2]>11);
console.log("AI crop, labels, review warnings, surface transfer and linked roots passed.");
const entries=[{label:1,raw:1,lower:false},{label:1,raw:9,lower:false,duplicate:true},{label:25,raw:1,lower:true,override:true}];
const inferred=A.labels(spec,dims,bytes.map(v=>v===17?3:v===9?2:v),{entries});
const corrected=A.arch(inferred,1,bite,6,path);
assert.deepEqual(corrected.ids,[1,2]);
assert.deepEqual(corrected.conflicts,[false,true]);
assert.notEqual(corrected.lookup[1],corrected.lookup[2]);
assert.deepEqual(A.arch(inferred,-1,bite,6,path).ids,[3]);
assert.deepEqual([1,8,9,16,17,24,25,32].map(A.fdi),[11,18,21,28,31,38,41,48]);
assert.throws(()=>A.labels(spec,dims,bytes,{entries:[{label:33}]}),/report/);
console.log("Separate instance owners, corrected arch selection and FDI display passed.");
