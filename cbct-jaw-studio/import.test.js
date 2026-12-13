"use strict";
// Synthetic DICOM Part 10 fixtures with patient axes rotated 90 degrees in plane.

const assert=require("node:assert/strict");
const zip=require("./vendor/fflate/umd/index.js");
const Import=require("./import.js");
const CBCT=require("./core.js");
const concat=(...items)=>Buffer.concat(items);
function us(n) {
  const b=Buffer.alloc(2); b.writeUInt16LE(n); return b;
}
function ul(n) {
  const b=Buffer.alloc(4); b.writeUInt32LE(n); return b;
}
function scan({explicit=true,positions=[30,31.5,33],series=1,enhanced=false,spacing=true,undefinedLength=false,syntax,temporal=false}={}) {
  function tag(key,vr,value) {
    const id=concat(us(key>>>16),us(key&65535));
    if(typeof value==="string") value=Buffer.from(value+(value.length%2?(vr==="UI"?"\0":" "):""));
    const undef=vr==="SQ" && undefinedLength;
    const size=ul(undef?0xffffffff:value.length);
    const header=explicit || key>>>16===2 ? concat(Buffer.from(vr),["OW","SQ"].includes(vr)?concat(us(0),size):us(value.length)) : size;
    const end=undef ? concat(us(0xfffe),us(0xe0dd),ul(0)) : Buffer.alloc(0);
    return concat(id,header,value,end);
  }
  function sq(key,...items) {
    return tag(key,"SQ",concat(...items.map(item=>concat(us(0xfffe),us(0xe000),ul(item.length),item))));
  }
  const vec=z=>tag(0x200032,"DS","10\\20\\"+z);
  const orientation=tag(0x200037,"DS","0\\1\\0\\-1\\0\\0");
  const pixelSpacing=tag(0x280030,"DS","2\\3");
  const transform=concat(tag(0x281052,"DS","-2"),tag(0x281053,"DS","2"));
  const transfer=tag(0x20010,"UI",syntax || (explicit?"1.2.840.10008.1.2.1":"1.2.840.10008.1.2"));
  const elements=[Buffer.alloc(128),Buffer.from("DICM"),tag(0x20000,"UL",ul(transfer.length)),transfer,
    tag(0x80060,"CS","CT"),tag(0x20000d,"UI","1.2.3"),tag(0x20000e,"UI","1.2.3."+series),
    tag(0x200011,"IS",String(series)),tag(0x200052,"UI","1.2.4"),
    tag(0x280002,"US",us(1)),tag(0x280004,"CS","MONOCHROME2"),
    tag(0x280008,"IS",String(positions.length)),tag(0x280010,"US",us(2)),tag(0x280011,"US",us(2)),
    tag(0x280100,"US",us(16)),tag(0x280101,"US",us(12)),tag(0x280102,"US",us(11)),tag(0x280103,"US",us(1))];
  if(enhanced) {
    elements.push(sq(0x52009229,concat(sq(0x209116,orientation),sq(0x289110,pixelSpacing))),
      sq(0x52009230,...positions.map(z=>concat(sq(0x209113,vec(z)),sq(0x289145,transform)))));
  } else {
    elements.push(orientation,vec(positions[0]),pixelSpacing,transform);
    if(spacing) elements.push(tag(0x180088,"DS","1.5"));
    if(temporal) elements.push(tag(0x280009,"AT",concat(us(0x18),us(0x1063))));
  }
  const pixels=concat(...positions.map(z=>concat(us(4095),us(1),us(2),us(z*2))));
  elements.push(tag(0x7fe00010,"OW",pixels));
  return new Uint8Array(concat(...elements));
}
const files=entries=>entries.map((bytes,i)=>new File([bytes],"file"+i));
const collect=entries=>Import.collect(files(entries),()=>{},()=>true);
const folder=[33,30,31.5].map(z=>scan({positions:[z]}));
const archive=zip.zipSync({"scan/2":folder[0],"scan/1":folder[1],"scan/3":folder[2],"notes.txt":new Uint8Array(30)});

(async()=>{
 const expected=CBCT.stack(folder.map(slice=>CBCT.read(slice)));
 assert.deepEqual(expected.dims,[2,2,3]);
 assert.deepEqual(CBCT.world(expected,[1,1,2]),[8,23,33]);
 assert.deepEqual([...expected.data],[-4,0,2,118,-4,0,2,124,-4,0,2,130]);
 for(const explicit of [false,true]) {
   for(const undefinedLength of [false,true]){
     const image=scan({enhanced:true,positions:[33,30,31.5],explicit,undefinedLength});
     const result=await collect([image]);
     assert.deepEqual(Import.volume(result.series[0]),expected);
   }
   const result=await collect([scan({explicit})]);
   assert.deepEqual(Import.volume(result.series[0]),expected);
 }
 assert.deepEqual(Import.volume((await collect([archive])).series[0]),expected);
 assert.deepEqual(Import.volume((await collect(folder)).series[0]),expected);
 assert.equal((await collect([scan(),scan({series:2})])).series.length,2);
 const mixed=await collect([archive,scan({syntax:"1.2.840.10008.1.2.4.90"})]);
 assert.match(mixed.warning,/Skipped 1/);
 assert.equal(await Import.collect(files(folder),()=>{},()=>false),null);
 await assert.rejects(collect([folder[0]]),/single slices/);
 await assert.rejects(collect([scan({syntax:"1.2.840.10008.1.2.4.90"})]),/unsupported/);
 assert.throws(()=>CBCT.read(scan({spacing:false})),/spatial/);
 assert.throws(()=>CBCT.read(scan({temporal:true})),/spatial/);
 assert.throws(()=>CBCT.read(scan().slice(0,-2)),/Truncated/);
 assert.throws(()=>CBCT.stack(CBCT.read(scan({enhanced:true,positions:[30,30,33]}))),/Duplicate/);
 assert.throws(()=>CBCT.stack(CBCT.read(scan({enhanced:true,positions:[30,31.5,34]}))),/irregular/);
 console.log("Passed single-file classic and enhanced DICOM, implicit/explicit VR, both sequence lengths, folder, ZIP, grouping, signed rescale, rotated axes, duplicate and malformed inputs.");
})().catch(e=>{console.error(e);process.exitCode=1;});
