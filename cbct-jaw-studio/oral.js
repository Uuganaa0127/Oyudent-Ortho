"use strict";
const Oral = (() => {
  const {add, sub, norm, teeth} = typeof module === "undefined" ? CBCT : require("./core.js");
  const scale = (p,k) => p.map(v => v*k);
  const dot = (a,b) => a.reduce((s,x,i) => s+x*b[i],0);
  const cross = ([a,b,c],[d,e,f]) => [b*f-c*e,c*d-a*f,a*e-b*d];
  const unit = p => scale(p,1/norm(p));
  const decoder = new TextDecoder();
  const check = (ok,message) => { if (!ok) throw Error(message); };

  // Large binary STLs previously lost their triangles and could never build a
  // guard. Cluster nearby vertices, preserving the original registration sample.
  function compact(view) {
    for(const step of [.16,.25,.4,.65,1]) {
      const index=new Map(),points=[],faces=[],seen=new Set();
      let overflow=false;
      for(let at=84;at<view.byteLength;at+=50) {
        const ids=[];
        for(let p=at+12;p<at+48;p+=12) {
          const x=view.getFloat32(p,true),y=view.getFloat32(p+4,true),z=view.getFloat32(p+8,true);
          const key=Math.round(x/step)+","+Math.round(y/step)+","+Math.round(z/step);
          if(!index.has(key)) {index.set(key,points.length/3);points.push(x,y,z);}
          ids.push(index.get(key));
        }
        if(index.size>170000) {overflow=true;break;}
        const [a,b,c]=ids;
        if(a===b || b===c || c===a) continue;
        const id=ids.sort((i,j)=>i-j).join(",");
        if(seen.has(id)) continue;
        seen.add(id);faces.push(a,b,c);
        if(faces.length>450000) {overflow=true;break;}
      }
      if(!overflow && faces.length>=90) {
        const renderer=typeof module==="undefined"?Surface:require("./surface.js");
        return renderer.fromTriangles(points,faces,[253,238,212]);
      }
    }
    return null;
  }

  function read(buffer,extension,keepSurface=false) {
    const view = new DataView(buffer);
    const points = [];
    const limit=150000*3;
    const binary=extension==="stl" && buffer.byteLength>=84 && 84+50*view.getUint32(80,true)===buffer.byteLength;
    // Bound memory for the optional solid STL comparison. Larger scans keep the point preview.
    let raw=keepSurface && extension==="stl" && (!binary || view.getUint32(80,true)*3<=limit)
      ?new Float32Array(binary?view.getUint32(80,true)*9:limit*3):null;
    let count = 0;
    // Keep a reproducible uniform sample, even for scans ordered by surface patch.
    let seed = 17;
    function vertex(x,y,z) {
      check([x,y,z].every(v => Number.isFinite(v) && Math.abs(v)<1e7),"Invalid oral scan coordinates.");
      if(raw && count===limit) raw=null;
      if(raw) raw.set([x,y,z],count*3);
      count++;
      if (count<=30000) points.push([x,y,z]);
      else {
        seed = (Math.imul(1664525,seed)+1013904223)>>>0;
        const index = Math.floor(seed/4294967296*count);
        if (index<points.length) points[index]=[x,y,z];
      }
    }
    if (binary) {
      for (let facet=84;facet<buffer.byteLength;facet+=50) {
        for (let i=facet+12;i<facet+48;i+=12) {
          vertex(view.getFloat32(i,true),view.getFloat32(i+4,true),view.getFloat32(i+8,true));
        }
      }
    } else if (extension==="ply") {
      const header=decoder.decode(buffer.slice(0,65536)).match(/^ply\r?\n[\s\S]*?\nend_header\r?\n/);
      check(header,"Invalid PLY header.");
      const lines=header[0].split(/\r?\n/);
      const format=lines.find(line=>line.startsWith("format "))?.split(/\s+/)[1];
      const first=lines.findIndex(line=>line.startsWith("element "));
      check(first>=0 && lines[first].startsWith("element vertex "),"PLY must list vertices first.");
      const n=Number(lines[first].split(/\s+/)[2]);
      check(Number.isInteger(n) && n>=3 && n<=10000000,"Invalid PLY vertex count.");
      const types={char:"Int8",uchar:"Uint8",short:"Int16",ushort:"Uint16",int:"Int32",
        uint:"Uint32",float:"Float32",double:"Float64",float32:"Float32",float64:"Float64",
        int8:"Int8",uint8:"Uint8",int16:"Int16",uint16:"Uint16",int32:"Int32",uint32:"Uint32"};
      const fields=[];
      let stride=0;
      for (const line of lines.slice(first+1)) {
        if (line.startsWith("element ")) break;
        if (!line.startsWith("property ")) continue;
        const [,type,name]=line.split(/\s+/);
        const key=types[type];
        check(typeof key==="string","Unsupported PLY vertex property.");
        fields.push({name,key,offset:stride});
        stride+=Number(key.match(/\d+/)[0])/8;
      }
      const indices=["x","y","z"].map(key=>fields.findIndex(f=>f.name===key));
      check(!indices.includes(-1),"PLY coordinates are missing.");
      const start=new TextEncoder().encode(header[0]).length;
      if (format==="ascii") {
        const rows=decoder.decode(buffer.slice(start)).matchAll(/[^\r\n]+/g);
        for (let i=0;i<n;i++) {
          const row=rows.next().value?.[0].trim().split(/\s+/);
          check(row && row.length>=fields.length,"Incomplete PLY data.");
          vertex(...indices.map(index=>Number(row[index])));
        }
      } else {
        check(["binary_little_endian","binary_big_endian"].includes(format) &&
          start+n*stride<=buffer.byteLength,"Unsupported or truncated PLY data.");
        const little=format==="binary_little_endian";
        const xyz=indices.map(index=>fields[index]);
        for (let i=0;i<n;i++) vertex(...xyz.map(f=>view["get"+f.key](start+i*stride+f.offset,little)));
      }
    } else {
      check(["stl","obj"].includes(extension),"Choose an STL, OBJ or PLY file.");
      const source=decoder.decode(buffer);
      const prefix=extension==="obj"?"v":"vertex";
      for (const [line] of source.matchAll(/[^\r\n]+/g)) {
        const trimmed=line.trimStart();
        if (!trimmed.startsWith(prefix)) continue;
        const [type,x,y,z]=trimmed.split(/\s+/,4);
        if (type===prefix) vertex(Number(x),Number(y),Number(z));
      }
      if (extension==="stl") check(count%3===0,"Incomplete STL triangles.");
    }
    check(count>=3,"No readable oral scan surface found.");
    let mesh,reduced=false;
    if(!raw && binary && keepSurface) {
      mesh=compact(view);
      reduced=!!mesh;
    }
    if(raw) {
      const faces=new Uint32Array(count),vertices=[],index=new Map();
      for(let i=0;i<count;i++) {
        const x=raw[3*i],y=raw[3*i+1],z=raw[3*i+2],key=x+","+y+","+z;
        if(!index.has(key)) {
          index.set(key,vertices.length/3);
          vertices.push(x,y,z);
        }
        faces[i]=index.get(key);
      }
      const renderer=typeof module==="undefined"?Surface:require("./surface.js");
      mesh=renderer.fromTriangles(vertices,faces,[253,238,212]);
    }
    const min=[Infinity,Infinity,Infinity], max=[-Infinity,-Infinity,-Infinity];
    const include=(v,i)=>{
      min[i]=Math.min(min[i],v);
      max[i]=Math.max(max[i],v);
    };
    if(mesh) mesh.vertices.forEach((v,i)=>include(v,i%3));
    else for (const point of points) point.forEach(include);
    const extent=norm(sub(max,min));
    check(extent>0,"The scan has no spatial extent.");
    return {points,center:scale(add(min,max),0.5),extent,mesh,reduced};
  }

  // Least-squares proper rotation for three paired points in two oriented planes.
  function frame([a,b,c]) {
    const direction=sub(b,a), other=sub(c,a), normal=cross(direction,other);
    check(norm(normal)>0.01*Math.max(norm(direction),norm(other))**2,
      "Choose three separated points that form a wide triangle.");
    const x=unit(direction), z=unit(normal);
    return {origin:scale(add(add(a,b),c),1/3),axes:[x,cross(z,x),z]};
  }
  function fit(source,target) {
    check(source.length===3 && target.length===3,"Select three matching pairs.");
    const from=frame(source), to=frame(target);
    const local=(p,f)=>f.axes.map(axis=>dot(sub(p,f.origin),axis));
    let cosine=0, sine=0;
    source.forEach((p,i)=>{
      const [x,y]=local(p,from), [u,v]=local(target[i],to);
      cosine+=x*u+y*v;
      sine+=x*v-y*u;
    });
    const theta=Math.atan2(sine,cosine), c=Math.cos(theta), s=Math.sin(theta);
    function transform(p) {
      const [x,y,z]=local(p,from);
      const q=[c*x-s*y,s*x+c*y,z];
      return to.axes.reduce((point,axis,i)=>add(point,scale(axis,q[i])),to.origin);
    }
    const errors=source.map((p,i)=>norm(sub(transform(p),target[i])));
    return {transform,rms:norm(errors)/Math.sqrt(3)};
  }

  function demo(lower) {
    const points=[];
    const rounded=x=>Math.sign(x)*Math.sqrt(Math.abs(x));
    for(const {x,y,z,rx,ry,rz,angle} of teeth(lower)) {
      const c=Math.cos(angle),s=Math.sin(angle);
      for(let k=0;k<34;k++) for(let j=0;j<56;j++) {
        const a=j*Math.PI/28,b=(k/33-.5)*Math.PI;
        const u=rx*rounded(Math.cos(b)*Math.cos(a));
        const v=ry*rounded(Math.cos(b)*Math.sin(a));
        points.push([x+u*c-v*s,y+u*s+v*c,z+rz*rounded(Math.sin(b))]);
      }
    }
    return {points,center:[0,-17,lower?-4.4:4.4],extent:79};
  }
  return {read,fit,demo};
})();
if (typeof module!=="undefined") module.exports=Oral;
