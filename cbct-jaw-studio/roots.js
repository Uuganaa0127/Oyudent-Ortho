"use strict";
// Estimates are expressed in the same oriented millimetre frame as ToothLab.
// Each voxel has a single owner. A multi-rooted region can have several branches.
const RootLab=(()=>{
  const surface=typeof module==="undefined"?Surface:require("./surface.js");
  const teeth=typeof module==="undefined"?ToothLab:require("./tooth.js");
  function sample(grid,obj,threshold) {
    const {centers,depth,bite,sign}=obj,sites=centers.slice(1).filter(Boolean);
    if(!sites.length) throw Error("Assign at least one crown before estimating roots.");
    const min=[0,1].map(k=>Math.max(0,Math.min(...sites.map(p=>p[k]))-12));
    const max=[0,1].map(k=>Math.min(grid.span[k],Math.max(...sites.map(p=>p[k]))+12));
    const step=Math.max(.34,Math.min(.6,...grid.pitch.slice(0,2)),(max[0]-min[0])/255,(max[1]-min[1])/255);
    const [w,h]=max.map((x,k)=>1+Math.floor((x-min[k])/step));
    const stride=Math.max(1,Math.ceil(.3/grid.pitch[2])),dz=stride*grid.pitch[2];
    const first=Math.round((bite+sign*Math.max(1,depth-1))/grid.pitch[2]);
    const layers=[];
    for(let k=first;k>=0 && k<grid.sizes[2] && layers.length<110;k+=sign*stride) {
      if(sign*(k*grid.pitch[2]-bite)>32) break;
      layers.push(k);
    }
    if(w<3 || h<3 || layers.length<3) throw Error("Insufficient CBCT coverage beyond the crown. Check bite level and field of view.");
    const d=layers.length,plane=w*h,values=new Float32Array(plane*d);
    const x=i=>min[0]+i*step,y=j=>min[1]+j*step,z=k=>grid.pitch[2]*layers[k]-bite;
    const owner=new Uint8Array(plane),distance=new Float32Array(plane).fill(Infinity);
    for(let j=0;j<h;j++) for(let i=0;i<w;i++) {
      const p=j*w+i;
      for(let id=1;id<centers.length;id++) {
        const c=centers[id];
        if(!c) continue;
        const r=(x(i)-c[0])**2+(y(j)-c[1])**2;
        if(r<distance[p]) {distance[p]=r;owner[p]=id;}
      }
    }
    const neck=[];
    let low=Infinity,high=-Infinity;
    for(let k=0;k<d;k++) for(let j=0;j<h;j++) for(let i=0;i<w;i++) {
      const p=j*w+i,v=grid.sample(x(i),y(j),layers[k]);
      values[k*plane+p]=v;
      if(!Number.isFinite(v)) continue;
      low=Math.min(low,v);high=Math.max(high,v);
      if(k*dz<=2.5 && distance[p]<12 && v>=threshold) neck.push(v);
    }
    if(!Number.isFinite(low)) throw Error("No readable CBCT slices near these crowns.");
    neck.sort((a,b)=>a-b);
    const reference=neck[Math.floor(neck.length*.75)]??threshold;
    const suggested=threshold+.55*(reference-threshold);
    return {w,h,d,step,dz,plane,owner,distance,centers,values,low,high,suggested,
      x,y,z,layers,sign,depth,labels:new Uint8Array(values.length),history:[],parts:[]};
  }

  function estimate(vol,cutoff=vol.suggested) {
    const {w,h,d,plane,owner,distance,step,dz,labels,values,centers}=vol;
    if(!Number.isFinite(cutoff)) throw Error("Enter a finite density cutoff.");
    labels.fill(0);vol.history=[];vol.cutoff=cutoff;
    const queue=new Int32Array(plane),counts=new Uint32Array(centers.length);
    const last=new Int32Array(centers.length).fill(-1);
    const adjacent=[1,-1,w,-w,w-1,w+1,1-w,-1-w];
    // Continue a label only from dense, crown-connected voxels on the
    // preceding plane. Growth stays inside its territory and near its last section.
    for(let k=0;k<d;k++) {
      const at=k*plane,previous=at-plane;
      const reach=Math.min(6.5,5.2+k*dz*.09);
      let tail=0;
      for(let p=w+1;p<plane-w-1;p++) {
        const col=p%w,id=owner[p];
        if(!col || col===w-1 || !id || !(values[at+p]>=cutoff) || distance[p]>reach**2) continue;
        let connected=k===0?distance[p]<=3.2**2:labels[previous+p]===id;
        if(k && !connected) for(const offset of adjacent) if(labels[previous+p+offset]===id) {connected=true;break;}
        if(connected) {labels[at+p]=id;queue[tail++]=p;}
      }
      // Bounded in-plane expansion across locally connected material.
      let head=0;
      const steps=Math.ceil((k?Math.min(1,dz):3)/step);
      for(let pass=0;pass<steps && head<tail;pass++) {
        const end=tail;
        while(head<end) {
          const p=queue[head++],id=labels[at+p];
          for(const off of adjacent) {
            const q=p+off;
            if(q<w || q>=plane-w || q%w===0 || q%w===w-1 || owner[q]!==id ||
              labels[at+q] || distance[q]>reach**2 || !(values[at+q]>=cutoff)) continue;
            labels[at+q]=id;queue[tail++]=q;
          }
        }
      }
      for(let j=0;j<tail;j++) {
        const id=labels[at+queue[j]];
        counts[id]++;last[id]=k;
      }
    }
    // Suppress short neck fragments. Do not add geometry where the scan
    // cannot support a root. The unmodified density planes remain available.
    const reject=counts.map((count,id)=>Number(count*step*step*dz<10 ||
      last[id]<1 || Math.abs(vol.z(last[id]))<vol.depth+2.5));
    for(let p=0;p<labels.length;p++) if(reject[labels[p]]) labels[p]=0;
    rebuild(vol);
    return vol;
  }

  // Relax the display surface only. The section overlay, point readout
  // and edits all continue to use the unsmoothed label volume.
  function displayMesh(binary,depth,id) {
    const raw=surface.extract(binary,.5,null,320);
    const {vertices,triangles}=raw;
    const degree=new Uint32Array(vertices.length/3),sum=new Float32Array(vertices.length);
    for(let pass=0;pass<2;pass++) {
      degree.fill(0);sum.fill(0);
      for(let i=0;i<triangles.length;i+=3) for(let j=0;j<3;j++) {
        const a=triangles[i+j],b=triangles[i+(j+1)%3];
        degree[a]++;degree[b]++;
        for(let k=0;k<3;k++) {
          sum[a*3+k]+=vertices[b*3+k];
          sum[b*3+k]+=vertices[a*3+k];
        }
      }
      for(let i=0;i<degree.length;i++) if(degree[i]) for(let k=3*i;k<3*i+3;k++)
        vertices[k]+=.38*(sum[k]/degree[i]-vertices[k]);
    }
    const mesh=surface.fromTriangles(vertices,triangles,[221,171,119]);
    mesh.moving.fill(id);
    mesh.tone=new Float32Array(degree.length);
    for(let i=0;i<degree.length;i++) mesh.tone[i]=teeth.clamp((Math.abs(vertices[i*3+2])-depth)/3,0,1);
    return mesh;
  }

  function rebuild(vol) {
    const {w,h,d,plane,step,dz,sign,labels,x,y,z,centers}=vol;
    const boxes=centers.map(()=>({lo:[w,h,d],hi:[-1,-1,-1],count:0,edge:false}));
    for(let at=0;at<labels.length;at++) {
      const id=labels[at];
      if(!id) continue;
      const box=boxes[id],i=at%w,j=Math.floor(at/w)%h,k=Math.floor(at/plane);
      box.count++;
      if(i<=1 || i>=w-2 || j<=1 || j>=h-2 || k===d-1) box.edge=true;
      box.lo[0]=Math.min(i,box.lo[0]);box.lo[1]=Math.min(j,box.lo[1]);box.lo[2]=Math.min(k,box.lo[2]);
      box.hi[0]=Math.max(i,box.hi[0]);box.hi[1]=Math.max(j,box.hi[1]);box.hi[2]=Math.max(k,box.hi[2]);
    }
    vol.parts=boxes.map(({lo,hi,count,edge},id)=>{
      if(!id || !count || !centers[id]) return null;
      const dims=hi.map((n,k)=>n-lo[k]+3);
      const [nx,ny,nz]=dims,slab=nx*ny;
      const data=new Uint8Array(slab*nz);
      // Store Z increasing superiorly for consistent outward surface normals.
      const first=sign===1?lo[2]:hi[2];
      let tip=null,best=Infinity,neckX=0,neckY=0,neckCount=0;
      for(let k=lo[2];k<=hi[2];k++) for(let j=lo[1];j<=hi[1];j++) for(let i=lo[0];i<=hi[0];i++) {
        const at=k*plane+j*w+i;
        if(labels[at]!==id) continue;
        data[(1+sign*(k-first))*slab+(1+j-lo[1])*nx+1+i-lo[0]]=1;
        if(!k) {neckX+=x(i);neckY+=y(j);neckCount++;}
        if(k===hi[2] && vol.distance[at%plane]<best) {
          best=vol.distance[at%plane];tip=[x(i),y(j),z(k)];
        }
      }
      const origin=[x(lo[0]-1),y(lo[1]-1),z(first)-dz];
      const mesh=displayMesh({data,dims,origin,basis:[[step,0,0],[0,step,0],[0,0,dz]]},vol.depth,id);
      // Flag fragments after brush edits. The padded border keeps the
      // neighborhood inside the temporary array, even at the scan edge.
      const queue=new Int32Array(count);
      queue[0]=data.indexOf(1);data[queue[0]]=0;
      let tail=1;
      for(let head=0;head<tail;head++) {
        for(let dz=-slab;dz<=slab;dz+=slab) for(let dy=-nx;dy<=nx;dy+=nx)
          for(let p=queue[head]+dz+dy-1,end=p+2;p<=end;p++) if(data[p]) {
            data[p]=0;queue[tail++]=p;
          }
      }
      const attached=neckCount>0;
      const offset=attached?Math.hypot(neckX/neckCount-centers[id][0],neckY/neckCount-centers[id][1]):Infinity;
      const warning=vol.conflicts?.[id-1]?"Review the AI assignment and check the root on each slice.":
        edge || vol.aiEdges?.[id-1]?"Touches sampling boundary. Root may be incomplete.":
        !attached?"No label on the first slice. Check the crown connection.":
        tail<count?"Disconnected mask pieces. Check the slice labels.":
        offset>2?"Crown and mask centers differ by over 2 mm at the neck. Check alignment.":"";
      return {mesh,tip,edge,attached,count,offset,warning};
    });
  }

  function change(vol,edits) {
    const undo=[];
    for(const [at,id] of edits) {
      if(!Number.isInteger(at) || at<0 || at>=vol.labels.length || !Number.isInteger(id) ||
        (id!==0 && !vol.centers[id]) || vol.labels[at]===id) continue;
      undo.push([at,vol.labels[at]]);vol.labels[at]=id;
    }
    if(undo.length) {
      if(vol.history.length>=20) vol.history.shift();
      vol.history.push(undo);rebuild(vol);
    }
  }
  function undo(vol) {
    const changes=vol.history.pop();
    if(!changes) return;
    for(const [at,id] of changes) vol.labels[at]=id;
    rebuild(vol);
  }
  function poses(obj,fraction) {
    return obj.centers.map((c,id)=>id?teeth.pose(c,obj.moves[id],fraction):null);
  }
  return {sample,estimate,rebuild,change,undo,poses};
})();
if(typeof module!=="undefined") module.exports=RootLab;
