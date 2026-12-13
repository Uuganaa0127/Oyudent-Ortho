"use strict";
const ToothAI=(()=>{
  const renderer=typeof module==="undefined"?Surface:require("./surface");
  const token=typeof document==="undefined"?null:document.querySelector('meta[name="local-ai"]')?.content;
  let result=null,run=0,abort,job;
  function cancel() {
    if(job) fetch("/cancel",{method:"POST",headers:{"X-Viewer":token,"X-Job":job}}).catch(()=>{});
  }
  function reset() {
    run++;result=null;
    cancel();job=null;
    abort?.abort();abort=null;
  }
  if(typeof document!=="undefined") document.addEventListener("studyreset",reset);
  // Only the oriented intensity crop is posted to this viewer's loopback origin.
  function crop(volume,grid,path,bite) {
    const bounds=[path.map(p=>p.x),path.map(p=>p.y),[bite]];
    const start=[],step=[],dims=[],increments=[];
    let initial=0;
    const strides=[1,volume.dims[0],volume.dims[0]*volume.dims[1]];
    for(let i=0;i<3;i++) {
      const pad=i===2?38:19,s=grid.pitch[i],skip=Math.max(1,Math.floor(.29/s));
      const first=Math.max(0,Math.floor((Math.min(...bounds[i])-pad)/s));
      const last=Math.min(grid.sizes[i]-1,Math.ceil((Math.max(...bounds[i])+pad)/s));
      start.push(first*s);step.push(s*skip);dims.push(Math.floor((last-first)/skip)+1);
      const index=grid.signs[i]>0?first:grid.sizes[i]-1-first;
      initial+=index*strides[grid.axes[i]];
      increments.push(skip*grid.signs[i]*strides[grid.axes[i]]);
    }
    const [nx,ny,nz]=dims;
    if(nx*ny*nz>80000000 || Math.min(...dims)<2) throw Error("Review the field of view and arch before running AI.");
    const data=new Float32Array(nx*ny*nz);
    let index=0;
    for(let z=0;z<nz;z++) for(let y=0;y<ny;y++) {
      let p=initial+increments[1]*y+increments[2]*z;
      for(let x=0;x<nx;x++,p+=increments[0]) data[index++]=volume.data[p];
    }
    return {data,start,step,dims};
  }
  function labels(spec,shape,bytes,report=null) {
    if(report && (!Array.isArray(report.entries) || !report.entries.length || report.entries.length>128 ||
      report.entries.some(e=>!Number.isInteger(e.label)||e.label<1||e.label>32||
        !Number.isInteger(e.raw)||e.raw<0||e.raw>32||e.lower!==(e.label>16)))) throw Error("Invalid correction report.");
    if(shape.length!==3 || shape.some(n=>!Number.isInteger(n)||n<2||n>640) ||
      bytes.length!==shape[0]*shape[1]*shape[2]) throw Error("AI output geometry does not match.");
    const step=shape.map((n,i)=>(spec.dims[i]-1)*spec.step[i]/(n-1)),start=spec.start;
    if(step.some(v=>Math.abs(v-.3)>.02)) throw Error("Unexpected AI label spacing.");
    const [nx,ny,nz]=shape;
    const boxes=Array.from({length:1+(report?.entries.length??32)},()=>({lo:[nx,ny,nz],hi:[-1,-1,-1],count:0}));
    for(let i=0;i<bytes.length;i++) {
      const id=bytes[i];if(!id) continue;
      if(id>=boxes.length) throw Error("Unknown tooth class.");
      const p=[i%nx,Math.floor(i/nx)%ny,Math.floor(i/(nx*ny))],b=boxes[id];
      for(let k=0;k<3;k++) {b.lo[k]=Math.min(p[k],b.lo[k]);b.hi[k]=Math.max(p[k],b.hi[k]);}
      b.count++;
    }
    if(!boxes.some(b=>b.count)) throw Error("No tooth labels returned. Check orientation, density and crop. Geometric mode remains available.");
    function at(x,y,z) {
      const i=Math.round((x-start[0])/step[0]),j=Math.round((y-start[1])/step[1]),k=Math.round((z-start[2])/step[2]);
      if(i<0||j<0||k<0||i>=nx||j>=ny||k>=nz) return 0;
      return bytes[(k*ny+j)*nx+i];
    }
    return {shape,step,start,boxes,bytes,at,report};
  }
  const fdi=id=>id?10*(1+Math.floor((id-1)/8))+1+(id-1)%8:"—";
  function arch(data,sign,bite,depth,path) {
    const {boxes,step,start,shape}=data;
    const ids=[];
    let detected=0;
    const entry=id=>data.report?.entries[id-1];
    for(let id=1;id<boxes.length;id++) {
      if((sign===1)!==((entry(id)?.label??id)<=16)) continue;
      const b=boxes[id];
      if(!b.count) continue;
      detected++;
      const minZ=start[2]+b.lo[2]*step[2]-bite,maxZ=start[2]+b.hi[2]*step[2]-bite;
      if((minZ+maxZ)*sign<=0 || Math.min(sign*minZ,sign*maxZ)>depth) continue;
      if(b.hi.some((v,k)=>(v-b.lo[k])*step[k]>50)) continue;
      ids.push(id);
    }
    const center=(id,k)=>start[k]+(boxes[id].lo[k]+boxes[id].hi[k])*step[k]/2;
    const nearest=id=>path.reduce((best,p)=>{
      const d=(p.x-center(id,0))**2+(p.y-center(id,1))**2;
      return d<best.d?{d,s:p.distance}:best;
    },{d:Infinity});
    ids.sort((a,b)=>nearest(a).s-nearest(b).s);
    if(!ids.length) throw Error("AI found no usable teeth on this arch. Check the bite and orientation or use geometric mode.");
    const lookup=new Uint8Array(boxes.length);
    ids.forEach((id,i)=>lookup[id]=i+1);
    const edges=ids.map(id=>boxes[id].lo.some((v,k)=>!v || boxes[id].hi[k]===shape[k]-1));
    const mid=path[Math.floor(path.length/2)].x;
    const conflicts=ids.map(id=>{
      const item=entry(id),label=item?.label??id;
      const side=label<=8 || label>=25?-1:1;
      const crosses=sign*(start[2]+(sign===1?boxes[id].lo[2]:boxes[id].hi[2])*step[2]-bite)<-3;
      return crosses || (center(id,0)-mid)*side < -2 || nearest(id).d>100 ||
        !!(item && (item.duplicate || item.override || item.weak || item.split || item.revised || item.rescued || item.raw!==label));
    });
    // Region indices are positional. Never present a raw network class as a confirmed tooth number.
    return {data,ids,lookup,edges,conflicts,excluded:detected-ids.length,numbers:[0,...ids.map((_,i)=>i+1)],sign,bite,depth};
  }
  // Transfer inferred classes to the registered STL, leaving uncertain faces fixed.
  function transfer(raw,info) {
    const {xyz,faces}=raw,{data,bite,lookup}=info;
    raw.owners=new Uint8Array(faces.length/3);
    const neighbors=[];
    for(let z=-3;z<=3;z++) for(let y=-3;y<=3;y++) for(let x=-3;x<=3;x++) {
      const d=x*x+y*y+z*z;
      if(d>0 && d<=9) neighbors.push([x*.5,y*.5,z*.5,d]);
    }
    neighbors.sort((a,b)=>a[3]-b[3]);
    for(let i=0;i<faces.length;i+=3) {
      if(raw.heights[i/3]>info.depth) continue;
      const mid=k=>(xyz[3*faces[i]+k]+xyz[3*faces[i+1]+k]+xyz[3*faces[i+2]+k])/3;
      const x=mid(0),y=mid(1),z=mid(2)+bite;
      let id=lookup[data.at(x,y,z)];
      if(!id) for(const [dx,dy,dz] of neighbors) {
        id=lookup[data.at(x+dx,y+dy,z+dz)];
        if(id) break;
      }
      raw.owners[i/3]=id;
    }
    return raw;
  }
  // Extract each predicted CBCT crown separately so touching labels stay distinct.
  function surfaces(info) {
    const {data,ids,bite,sign,depth}=info,{step,start,bytes,shape}=data;
    const xyz=[],faces=[],owners=[],heights=[];
    for(const [index,id] of ids.entries()) {
      const {lo,hi}=data.boxes[id],dims=lo.map((v,k)=>hi[k]-v+3);
      const mask=new Uint8Array(dims[0]*dims[1]*dims[2]);
      for(let k=lo[2];k<=hi[2];k++) {
        const distance=sign*(start[2]+step[2]*k-bite);
        if(distance>depth || distance< -2) continue;
        for(let j=lo[1];j<=hi[1];j++) for(let i=lo[0];i<=hi[0];i++) {
          if(bytes[(k*shape[1]+j)*shape[0]+i]===id) mask[((k-lo[2]+1)*dims[1]+j-lo[1]+1)*dims[0]+i-lo[0]+1]=1;
        }
      }
      const origin=lo.map((v,k)=>start[k]+(v-1)*step[k]);origin[2]-=bite;
      const part=renderer.extract({data:mask,dims,origin,basis:[[step[0],0,0],[0,step[1],0],[0,0,step[2]]]},.5,null);
      const base=xyz.length/3;
      for(const v of part.vertices) xyz.push(v);
      for(const t of part.triangles) faces.push(base+t);
      for(let t=0;t<part.triangles.length;t+=3) {owners.push(index+1);heights.push(0);}
    }
    return {xyz,faces,owners,heights};
  }
  function roots(vol,info) {
    vol.labels.fill(0);vol.history=[];vol.ai=true;
    for(let k=0;k<vol.d;k++) for(let j=0;j<vol.h;j++) for(let i=0;i<vol.w;i++) {
      const raw=info.data.at(vol.x(i),vol.y(j),vol.z(k)+info.bite);
      const id=info.lookup[raw];
      if(id && vol.centers[id]) vol.labels[k*vol.plane+j*vol.w+i]=id;
    }
    vol.cutoff=vol.suggested;
    vol.aiEdges=info.edges;
    vol.conflicts=info.conflicts;
    const lab=typeof module==="undefined"?RootLab:require("./roots");
    lab.rebuild(vol);
    return vol;
  }
  async function infer(volume,grid,path,bite,report,method="mirror") {
    if(!token || location.hostname!=="127.0.0.1") throw Error("Launch Start Offline AI.cmd to use the local model.");
    const key=++run;
    abort=new AbortController();
    const spec=crop(volume,grid,path,bite);
    job=crypto.randomUUID();
    const headers={"X-Viewer":token,"X-Job":job};
    const timer=setInterval(async()=>{
      try {
        const res=await fetch("/progress",{headers});
        const text=await res.text();
        if(key===run && job && res.ok && text!=="Ready") report(text);
      } catch {}
    },1200);
    try {
      const response=await fetch("/segment",{method:"POST",signal:abort.signal,body:spec.data,
        headers:{...headers,"X-Method":method,"X-Bite":String(bite-spec.start[2]),
          "X-Shape":spec.dims.slice().reverse().join(","),"X-Step":spec.step.slice().reverse().join(",")}});
      if(!response.ok) throw Error((await response.text()).slice(0,180));
      const shape=response.headers.get("X-Shape").split(",").reverse().map(Number);
      const bytes=new Uint8Array(await response.arrayBuffer());
      if(key!==run) throw Error("Scan changed. Discarded AI result.");
      if(method==="semantic") result=labels(spec,shape,bytes);
      else {
        const n=new DataView(bytes.buffer).getUint32(0,true);
        if(n>65536 || n+4>=bytes.length) throw Error("Invalid AI data size.");
        const metadata=JSON.parse(new TextDecoder().decode(bytes.subarray(4,n+4)));
        if(!metadata) throw Error("Missing correction report.");
        result=labels(spec,shape,bytes.subarray(n+4),metadata);
      }
      return result;
    } finally {clearInterval(timer);if(key===run) {abort=null;job=null;}}
  }
  return {available:!!token,crop,labels,arch,surfaces,transfer,roots,infer,reset,cancel,fdi,get result(){return result;}};
})();
if(typeof module!=="undefined") module.exports=ToothAI;
