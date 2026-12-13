"use strict";
// Work in millimetres along the oriented acquisition axes, preserving obliquity.
function dentalGeometry(scan,axes,signs) {
  const {dims,basis,data}=scan;
  const sizes=axes.map(a=>dims[a]);
  const pitch=axes.map(a=>Math.hypot(...basis[a]));
  const span=pitch.map((s,i)=>s*(sizes[i]-1));
  const strides=[1,dims[0],dims[0]*dims[1]];
  const step=axes.map((a,i)=>strides[a]*signs[i]);
  const base=axes.reduce((n,a,i)=>n+(signs[i]<0?(dims[a]-1)*strides[a]:0),0);
  const [width,height,depth]=span;
  const [sx,sy,sz]=pitch;
  function voxel(x,y,z) {
    const q=[];
    [x,y,z].forEach((v,i)=>q[axes[i]]=(signs[i]<0?span[i]-v:v)/pitch[i]);
    return q;
  }
  function local(q) {
    return axes.map((a,i)=>(signs[i]<0?sizes[i]-1-q[a]:q[a])*pitch[i]);
  }
  function sample(x,y,k) {
    if(x<0 || y<0 || x>width || y>height || k<0 || k>=sizes[2]) return NaN;
    const i=x/sx,j=y/sy,a=Math.floor(i),b=Math.floor(j),u=i-a,v=j-b;
    const offset=base+a*step[0]+b*step[1]+k*step[2];
    const dx=a<sizes[0]-1?step[0]:0,dy=b<sizes[1]-1?step[1]:0;
    return (1-v)*((1-u)*data[offset]+u*data[offset+dx])+v*((1-u)*data[offset+dy]+u*data[offset+dx+dy]);
  }
  function detect(dense) {
    // Seek two bands of dense tooth material around a local minimum.
    const counts=new Float64Array(sizes[2]);
    const strideX=Math.max(1,Math.round(1/sx)),strideY=Math.max(1,Math.round(1/sy));
    for(let k=0;k<sizes[2];k++) {
      for(let y=0;y<sizes[1]*.72;y+=strideY) {
        const row=base+k*step[2]+y*step[1];
        for(let x=0;x<sizes[0];x+=strideX) if(data[row+x*step[0]]>=dense) counts[k]++;
      }
    }
    let peak=0,center=Math.floor(sizes[2]/2);
    const gap=Math.max(1,Math.round(3.5/sz));
    for(let k=gap;k<counts.length-gap;k++) {
      const score=Math.min(counts[k-gap],counts[k+gap])-.75*counts[k];
      if(score>peak) {peak=score;center=k;}
    }
    const bite=(center-.5)*sz;
    // Estimate the tooth-bearing arc from the dense axial projection.
    const cloud=[];
    const k0=Math.max(0,center-gap*2),k1=Math.min(sizes[2]-1,center+gap*2);
    for(let j=0;j<sizes[1]*.82;j+=strideY) for(let i=0;i<sizes[0];i+=strideX) {
      let hits=0;
      const offset=base+i*step[0]+j*step[1];
      for(let k=k0;k<=k1;k++) if(data[offset+k*step[2]]>=dense) hits++;
      if(hits>=Math.max(1,.15*(k1-k0))) cloud.push([i*sx,j*sy]);
    }
    const quantile=(axis,p)=>cloud.map(q=>q[axis]).sort((a,b)=>a-b)[Math.floor((cloud.length-1)*p)];
    const found=cloud.length>60 && peak>5;
    const cx=found?(quantile(0,.02)+quantile(0,.98))/2:width/2;
    const cy=found?quantile(1,.93):height*.54;
    const rx=found?(quantile(0,.97)-quantile(0,.03))/2:width*.31;
    const ry=found?cy-quantile(1,.07):height*.34;
    const points=Array.from({length:9},(_,i)=>{
      const angle=(i-4)*.426;
      let x=cx+rx*Math.sin(angle),y=cy-ry*Math.cos(angle);
      if(found) {
        let sum=0,tx=0,ty=0;
        for(const [px,py] of cloud) {
          const weight=Math.exp(-((px-x)**2+(py-y)**2)/42);
          sum+=weight;tx+=px*weight;ty+=py*weight;
        }
        if(sum>.5) {x=tx/sum;y=ty/sum;}
      }
      return [Math.max(0,Math.min(width,x)),Math.max(0,Math.min(height,y))];
    });
    return {points,bite:Math.max(0,bite),found};
  }
  return {voxel,local,sample,span,pitch,sizes,detect,axes,signs};
}

// Resample a smooth interpolation of the editable points at equal arc lengths.
function dentalPath(points,resolution) {
  const line=[];
  let length=0;
  for(let i=0;i<points.length-1;i++) {
    const a=points[Math.max(0,i-1)],b=points[i],c=points[i+1],d=points[Math.min(points.length-1,i+2)];
    for(let j=i?1:0;j<=48;j++) {
      const t=j/48;
      const [x,y]=b.map((v,k)=>v+.5*t*((c[k]-a[k])+t*((2*a[k]-5*v+4*c[k]-d[k])+t*(3*(v-c[k])+d[k]-a[k]))));
      const prev=line.at(-1);
      if(prev) length+=Math.hypot(x-prev.x,y-prev.y);
      line.push({x,y,length});
    }
  }
  const count=Math.max(2,Math.min(1600,Math.ceil(length/resolution)+1));
  let pos=1;
  const path=Array.from({length:count},(_,i)=>{
    const distance=i*length/(count-1);
    while(pos<line.length-1 && line[pos].length<distance) pos++;
    const a=line[pos-1],b=line[pos],t=(distance-a.length)/(b.length-a.length||1);
    return {x:a.x+t*(b.x-a.x),y:a.y+t*(b.y-a.y),distance};
  });
  path.forEach((p,i)=>{
    const a=path[Math.max(0,i-1)],b=path[Math.min(path.length-1,i+1)];
    const size=Math.hypot(b.x-a.x,b.y-a.y)||1;
    p.nx=(a.y-b.y)/size;
    p.ny=(b.x-a.x)/size;
  });
  return path;
}

// Seed connected mineralized regions near the curve. The bite plane separates
// touching crowns. Constrain posterior growth to the sides of the volume.
function segmentJaws(grid,path,bite,threshold,upperHeight) {
  const [width,height,depth]=grid.span;
  const spacing=Math.max(.72,width/185,height/185,depth/185);
  const [w,h,d]=grid.span.map(v=>Math.floor(v/spacing)+1);
  const plane=w*h,total=plane*d;
  const labels=new Uint8Array(total),queue=new Int32Array(total);
  let tail=0;
  const left=path[0],right=path.at(-1);
  const center=(left.x+right.x)/2;
  const distance=new Float32Array(plane).fill(Infinity);
  for(let t=0;t<path.length;t+=2) {
    const p=path[t],r=Math.ceil(19/spacing);
    const cx=Math.round(p.x/spacing),cy=Math.round(p.y/spacing);
    for(let y=Math.max(0,cy-r);y<=Math.min(h-1,cy+r);y++) for(let x=Math.max(0,cx-r);x<=Math.min(w-1,cx+r);x++) {
      const i=y*w+x;
      distance[i]=Math.min(distance[i],(x*spacing-p.x)**2+(y*spacing-p.y)**2);
    }
  }
  for(let y=0;y<h;y++) for(let x=0;x<w;x++) {
    const px=x*spacing,py=y*spacing,offset=y*w+x;
    const end=px<center?left:right;
    const posterior=py>end.y+2 && py<end.y+44 && Math.abs(px-end.x)<15;
    const near=distance[offset]<17**2;
    if(!near && !posterior) continue;
    for(let z=0;z<d;z++) {
      const delta=z*spacing-bite;
      if(delta< -46 || delta>(posterior?32:upperHeight)) continue;
      const k=Math.round(z*spacing/grid.pitch[2]);
      if(!(grid.sample(px,py,k)>=threshold)) continue;
      const label=delta<=0 || posterior?1:2;
      const index=z*plane+offset;
      const seed=distance[offset]<8**2 && Math.abs(delta)<16 && !posterior;
      labels[index]=seed?label:label+2;
      if(seed) queue[tail++]=index;
    }
  }
  const offsets=[-1,1,-w,w,-plane,plane];
  for(let head=0;head<tail;head++) {
    const i=queue[head],label=labels[i];
    for(const step of offsets) {
      const j=i+step;
      if(labels[j]!==label+2) continue;
      if(Math.abs(step)===1 && Math.floor(i/w)!==Math.floor(j/w)) continue;
      if(Math.abs(step)===w && Math.floor(i/plane)!==Math.floor(j/plane)) continue;
      labels[j]=label;
      queue[tail++]=j;
    }
  }
  const counts=[0,0,0],sums=[null,[0,0,0],[0,0,0]];
  for(let i=0;i<total;i++) {
    const label=labels[i];
    if(label>2) labels[i]=0;
    else if(label) {
      counts[label]++;
      sums[label][0]+=i%w;
      sums[label][1]+=Math.floor(i/w)%h;
      sums[label][2]+=Math.floor(i/plane);
    }
  }
  const centers=sums.map((q,i)=>q && counts[i]?grid.voxel(...q.map(v=>v*spacing/counts[i])):null);
  function at(x,y,z) {
    const i=Math.round(x/spacing),j=Math.round(y/spacing),k=Math.round(z/spacing);
    if(i<0||j<0||k<0||i>=w||j>=h||k>=d) return 0;
    const index=k*plane+j*w+i;
    if(labels[index]) return labels[index];
    // Include the boundary of the threshold surface between grid samples.
    for(const step of offsets) {
      if(Math.abs(step)===1 && (i===0||i===w-1)) continue;
      if(Math.abs(step)===w && (j===0||j===h-1)) continue;
      if(labels[index+step]) return labels[index+step];
    }
    return 0;
  }
  return {at,centers,counts};
}
if(typeof module!=="undefined") module.exports={dentalGeometry,dentalPath,segmentJaws};
