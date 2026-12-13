"use strict";
// Surface nets. Each cell intersecting the threshold contributes one vertex.
// Four adjacent cells around a crossing edge form a pair of triangles.
const Surface=(()=>{
  const edges=[];
  for(let i=0;i<8;i++) for(const bit of [1,2,4]) if(!(i&bit)) edges.push([i,i+bit,bit]);
  function extract(volume,threshold,box,limit=260) {
    const {data,dims,basis,origin}=volume;
    const shape=dims.map(n=>Math.min(limit,n));
    const [w,h,d]=shape;
    const axes=shape.map((n,i)=>Array.from({length:n},(_,j)=>Math.round(j*(dims[i]-1)/(n-1))));
    const [xs,ys,zs]=axes;
    const positions=[],faces=[],moving=[],voxel=[];
    const plane=w*h, layers=new Int32Array(plane*2);
    const values=new Float64Array(8);
    const row=dims[0],slice=row*dims[1];
    for(let k=0;k<d-1;k++) {
      const z=zs[k],dz=zs[k+1]-z;
      const block=k%2*plane;
      for(let j=0;j<h-1;j++) {
        const y=ys[j],dy=ys[j+1]-y;
        const y0=z*slice+y*row,y1=y0+dy*row,y2=y0+dz*slice,y3=y2+dy*row;
        for(let i=0;i<w-1;i++) {
          const x=xs[i],right=xs[i+1];
          values[0]=data[y0+x];values[1]=data[y0+right];
          values[2]=data[y1+x];values[3]=data[y1+right];
          values[4]=data[y2+x];values[5]=data[y2+right];
          values[6]=data[y3+x];values[7]=data[y3+right];
          let mask=0;
          for(let c=0;c<8;c++) if(values[c]>=threshold) mask|=1<<c;
          if(mask===0 || mask===255) continue;
          if(moving.length>650000) return extract(volume,threshold,box,Math.floor(limit*.72));
          let u=0,v=0,t=0,count=0;
          for(const [a,b,bit] of edges) {
            if(((mask>>a)&1)===((mask>>b)&1)) continue;
            const f=(threshold-values[a])/(values[b]-values[a]);
            u+=bit===1?f:a&1;
            v+=bit===2?f:(a>>1)&1;
            t+=bit===4?f:(a>>2)&1;
            count++;
          }
          const vx=x+u*(right-x)/count,vy=y+v*dy/count,vz=z+t*dz/count;
          // Associate a vertex with its nearest solid corner, even where the
          // interpolated surface rounds to a voxel outside the threshold.
          let nearest=Infinity,source=0;
          for(let c=0;c<8;c++) {
            if(!(mask&(1<<c))) continue;
            const px=c&1?right:x,py=c&2?y+dy:y,pz=c&4?z+dz:z;
            const distance=(px-vx)**2+(py-vy)**2+(pz-vz)**2;
            if(distance<nearest) {
              nearest=distance;
              source=pz*slice+py*row+px;
            }
          }
          voxel.push(source);
          const id=moving.length,slot=block+j*w+i;
          layers[slot]=id;
          for(let a=0;a<3;a++) positions.push(origin[a]+vx*basis[0][a]+vy*basis[1][a]+vz*basis[2][a]);
          if(typeof box==="function") moving.push(box([vx,vy,vz]));
          else moving.push(box && vx>=box[0][0]-.5 && vx<=box[1][0]+.5 &&
            vy>=box[0][1]-.5 && vy<=box[1][1]+.5 && vz>=box[0][2]-.5 && vz<=box[1][2]+.5 ? 1:0);
          const prev=block?plane:-plane;
          function face(a,b) {
            const m=layers[slot-a],n=layers[slot-a-b],o=layers[slot-b];
            if(mask&1) faces.push(id,m,n,id,n,o);
            else faces.push(id,o,n,id,n,m);
          }
          if(j && k && ((mask^(mask>>1))&1)) face(w,prev);
          if(i && k && ((mask^(mask>>2))&1)) face(prev,1);
          if(i && j && ((mask^(mask>>4))&1)) face(1,w);
        }
      }
    }
    const vertices=Float32Array.from(positions),triangles=Uint32Array.from(faces);
    const normals=new Float32Array(vertices.length);
    for(let i=0;i<triangles.length;i+=3) {
      const a=triangles[i]*3,b=triangles[i+1]*3,c=triangles[i+2]*3;
      const x=vertices[b]-vertices[a],y=vertices[b+1]-vertices[a+1],z=vertices[b+2]-vertices[a+2];
      const u=vertices[c]-vertices[a],v=vertices[c+1]-vertices[a+1],t=vertices[c+2]-vertices[a+2];
      for(let j=i;j<i+3;j++) {
        const offset=triangles[j]*3;
        normals[offset]+=y*t-z*v;
        normals[offset+1]+=z*u-x*t;
        normals[offset+2]+=x*v-y*u;
      }
    }
    // Smooth lighting across adjacent triangles without changing the geometry.
    const raw=normals.slice();
    for(let i=0;i<triangles.length;i+=3) {
      const a=triangles[i]*3,b=triangles[i+1]*3,c=triangles[i+2]*3;
      for(let j=0;j<3;j++) {
        const total=raw[a+j]+raw[b+j]+raw[c+j];
        normals[a+j]+=total-raw[a+j];
        normals[b+j]+=total-raw[b+j];
        normals[c+j]+=total-raw[c+j];
      }
    }
    for(let i=0;i<normals.length;i+=3) {
      const length=Math.hypot(normals[i],normals[i+1],normals[i+2])||1;
      for(let j=i;j<i+3;j++) normals[j]/=length;
    }
    const automatic=Uint8Array.from(moving);
    return {vertices,triangles,normals,voxel:Uint32Array.from(voxel),automatic,
      moving:automatic.slice(),projected:new Float32Array(moving.length*4)};
  }
  function fromTriangles(coordinates,faces,color) {
    const vertices=Float32Array.from(coordinates),triangles=Uint32Array.from(faces);
    const normals=new Float32Array(vertices.length);
    for(let i=0;i<faces.length;i+=3) {
      const a=faces[i]*3,b=faces[i+1]*3,c=faces[i+2]*3;
      const x=vertices[b]-vertices[a],y=vertices[b+1]-vertices[a+1],z=vertices[b+2]-vertices[a+2];
      const u=vertices[c]-vertices[a],v=vertices[c+1]-vertices[a+1],w=vertices[c+2]-vertices[a+2];
      for(let k=i;k<i+3;k++) {
        const j=faces[k]*3;
        normals[j]+=y*w-z*v;
        normals[j+1]+=z*u-x*w;
        normals[j+2]+=x*v-y*u;
      }
    }
    for(let i=0;i<normals.length;i+=3) {
      const length=Math.hypot(normals[i],normals[i+1],normals[i+2])||1;
      for(let k=i;k<i+3;k++) normals[k]/=length;
    }
    return {vertices,triangles,normals,colors:[color],moving:new Uint8Array(vertices.length/3),projected:new Float32Array(vertices.length/3*4)};
  }

  function raster(mesh,frame,depth,project,poses,light,cut=-Infinity,isolate=0,faceIds=null) {
    const {vertices,triangles,normals,moving,projected:p}=mesh;
    const {width,height,data}=frame;
    for(let i=0;i<moving.length;i++) {
      const j=i*3;
      let point=[vertices[j],vertices[j+1],vertices[j+2]];
      let n=[normals[j],normals[j+1],normals[j+2]];
      const pose=poses[moving[i]];
      if(pose) {point=pose.transform(point);n=pose.rotate(n);}
      const [x,y,z]=project(point),offset=i*4;
      p[offset]=x;p[offset+1]=y;p[offset+2]=z;
      p[offset+3]=light(n,z);
    }
    const colors=mesh.colors || [[242,226,202],[109,226,203],[210,181,255]];
    for(let i=0;i<triangles.length;i+=3) {
      const v0=triangles[i],v1=triangles[i+1],v2=triangles[i+2];
      if(isolate && moving[v0]!==isolate) continue;
      if(poses[moving[v0]]!==poses[moving[v1]] || poses[moving[v1]]!==poses[moving[v2]]) continue;
      const color=colors[moving[v0]],base=mesh.crownTone;
      const a=v0*4,b=v1*4,c=v2*4;
      const ax=p[a],ay=p[a+1],bx=p[b],by=p[b+1],cx=p[c],cy=p[c+1];
      const minX=Math.max(0,Math.ceil(Math.min(ax,bx,cx))),maxX=Math.min(width-1,Math.floor(Math.max(ax,bx,cx)));
      const minY=Math.max(0,Math.ceil(Math.min(ay,by,cy))),maxY=Math.min(height-1,Math.floor(Math.max(ay,by,cy)));
      const det=(bx-ax)*(cy-ay)-(by-ay)*(cx-ax);
      if(Math.abs(det)<1e-7 || minX>maxX || minY>maxY) continue;
      const du=(cy-ay)/det,dv=(ay-by)/det;
      for(let y=minY;y<=maxY;y++) {
        let u=(minX-ax)*du-(y-ay)*(cx-ax)/det,v=(minX-ax)*dv+(y-ay)*(bx-ax)/det;
        for(let x=minX;x<=maxX;x++,u+=du,v+=dv) {
          const w=1-u-v;
          if(u<-.00001 || v<-.00001 || w<-.00001) continue;
          const z=w*p[a+2]+u*p[b+2]+v*p[c+2],index=y*width+x;
          if(z<cut || z>=depth[index]) continue;
          depth[index]=z;
          if(faceIds) faceIds[index]=i/3;
          const intensity=w*p[a+3]+u*p[b+3]+v*p[c+3],offset=index*4;
          if(base) {
            const t=w*mesh.tone[v0]+u*mesh.tone[v1]+v*mesh.tone[v2];
            for(let j=0;j<3;j++) data[offset+j]=(base[j]+t*(color[j]-base[j]))*intensity;
          } else {
            data[offset]=color[0]*intensity;
            data[offset+1]=color[1]*intensity;
            data[offset+2]=color[2]*intensity;
          }
          data[offset+3]=255;
        }
      }
    }
  }
  // Each surface is opaque in its own buffer. Composite nearest samples only
  // once, back to front, without changing coverage when a slider moves.
  function composite(layers,output) {
    const pixels=output.data;
    for(let i=0;i<pixels.length;i+=4) {
      const index=i/4;
      let a=layers[0],b=layers[1],c=layers[2],temp;
      if(a.depth[index]<b.depth[index]) {temp=a;a=b;b=temp;}
      if(b.depth[index]<c.depth[index]) {temp=b;b=c;c=temp;}
      if(a.depth[index]<b.depth[index]) {temp=a;a=b;b=temp;}
      const top=c.frame.data[i+3]?c.opacity:0;
      const mid=b.frame.data[i+3]?b.opacity*(1-top):0;
      const back=a.frame.data[i+3]?a.opacity*(1-top-mid):0;
      const alpha=top+mid+back;
      for(let channel=i;channel<i+3;channel++) {
        pixels[channel]=alpha?(top*c.frame.data[channel]+mid*b.frame.data[channel]+back*a.frame.data[channel])/alpha:0;
      }
      pixels[i+3]=255*alpha;
    }
  }
  return {extract,fromTriangles,raster,composite};
})();
if(typeof module!=="undefined") module.exports=Surface;
