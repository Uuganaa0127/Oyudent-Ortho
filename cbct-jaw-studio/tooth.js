"use strict";
const ToothLab=(()=>{
  const core=typeof module==="undefined"?CBCT:require("./core.js");
  const renderer=typeof module==="undefined"?Surface:require("./surface.js");
  const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
  function frame(volume,grid,bite) {
    const start=core.world(volume,grid.voxel(0,0,bite));
    const axes=grid.axes.map((axis,i)=>volume.basis[axis].map(v=>v*grid.signs[i]/grid.pitch[i]));
    const dot=(p,q)=>p[0]*q[0]+p[1]*q[1]+p[2]*q[2];
    const local=p=>axes.map(a=>dot(a,p)-dot(a,start));
    const world=p=>start.map((v,k)=>v+p[0]*axes[0][k]+p[1]*axes[1][k]+p[2]*axes[2][k]);
    return {local,world};
  }
  // Local search along the editable CBCT arch, including the terminal molars.
  function locator(path) {
    const bins=new Map(),bin=(x,y)=>Math.floor(x/6)*100000+Math.floor(y/6);
    for(const p of path) for(let i=-2;i<=2;i++) for(let j=-2;j<=2;j++) {
      const key=bin(p.x+6*i,p.y+6*j);
      if(!bins.has(key)) bins.set(key,[]);
      bins.get(key).push(p);
    }
    return (x,y)=>{
      let best,dist=11**2;
      const list=bins.get(bin(x,y));
      if(!list) return null;
      for(const p of list) {
        const d=(p.x-x)**2+(p.y-y)**2;
        if(d<dist) {best=p;dist=d;}
      }
      return best;
    };
  }
  // Use cross-sectional density troughs, with a width prior to suppress
  // spurious splits through a single crown. Distances are along the arch.
  function boundaries(grid,path,bite,sign,threshold,depth) {
    const len=path.at(-1).distance;
    if(len<12 || len>220) throw Error("Review the arch length in Panoramic.");
    const n=Math.ceil(len/.25),step=len/n;
    const profile=Array.from({length:n+1},(_,i)=>{
      const p=path[Math.round(i*(path.length-1)/n)];
      let sum=0;
      for(let s=-8;s<=8;s+=.5) for(let d=.5;d<=depth;d+=.5) {
        const v=grid.sample(p.x+p.nx*s,p.y+p.ny*s,Math.round((bite+sign*d)/grid.pitch[2]));
        if(v>=threshold) sum+=1/(1+.1*d);
      }
      return sum;
    });
    const peak=Math.max(...profile);
    if(peak<6) throw Error("Weak crown signal. Check the arch, bite level and surface threshold.");
    const smooth=profile.map((v,i)=>(2*v+(profile[i-1]??v)+(profile[i+1]??v))/(4*peak));
    const a=smooth.findIndex(v=>v>.13),b=smooth.findLastIndex(v=>v>.13);
    if((b-a)*step<10) throw Error("Too little crown signal for automatic separation.");
    const cost=new Float64Array(n+1).fill(Infinity),prev=new Int32Array(n+1);
    cost[a]=0;
    for(let i=a+1;i<=b;i++) {
      for(let j=i-1;j>=a;j--) {
        const width=(i-j)*step;
        if(width>13) break;
        if(width<4) continue;
        const fraction=Math.abs((i+j-a-b)/(b-a));
        const expected=6.5+3*fraction;
        const valley=i===b?0:smooth[i]-.5*(smooth[Math.min(b,i+10)]+smooth[Math.max(a,i-10)]);
        const penalty=cost[j]+((width-expected)/3)**2+4*valley+.11;
        if(penalty<cost[i]) {cost[i]=penalty;prev[i]=j;}
      }
    }
    const cuts=[len];
    for(let i=prev[b];i>a;i=prev[i]) cuts.unshift(i*step);
    cuts.unshift(0);
    return cuts;
  }
  // Isolate faces in a band around the arch. Keep shared input vertices immutable.
  function collect(parts,local,path,sign,mask=0) {
    const locate=locator(path),xyz=[],faces=[],distances=[],heights=[];
    for(const part of parts) {
      const {vertices,triangles,moving}=part;
      const converted=new Float32Array(vertices.length);
      const ids=new Int32Array(vertices.length/3).fill(-1);
      for(let k=0;k<vertices.length;k+=3)
        converted.set(local([vertices[k],vertices[k+1],vertices[k+2]]),k);
      for(let i=0;i<triangles.length;i+=3) {
        const a=triangles[i],b=triangles[i+1],c=triangles[i+2];
        if(mask && moving[a]!==mask) continue;
        const mid=k=>(converted[a*3+k]+converted[b*3+k]+converted[c*3+k])/3;
        const z=sign*mid(2);
        if(z< (mask?0:-3) || z>16) continue;
        const nearest=locate(mid(0),mid(1));
        if(!nearest) continue;
        distances.push(nearest.distance);
        heights.push(z);
        for(const j of [a,b,c]) {
          if(ids[j]===-1) {
            ids[j]=xyz.length/3;
            xyz.push(converted[j*3],converted[j*3+1],converted[j*3+2]);
          }
          faces.push(ids[j]);
        }
      }
    }
    if(faces.length<90) throw Error("Too few faces near the bite. Check scan alignment, jaw and arch.");
    // A detached gum base may occupy the depth band without reaching the
    // biting surface. Identify connected pieces before estimating crowns.
    const parent=Int32Array.from({length:xyz.length/3},(_,i)=>i);
    function root(i) {
      while(i!==parent[i]) {parent[i]=parent[parent[i]];i=parent[i];}
      return i;
    }
    for(let i=0;i<faces.length;i+=3) {
      const a=root(faces[i]);
      parent[root(faces[i+1])]=a;
      parent[root(faces[i+2])]=a;
    }
    const pieces=new Map(),component=[];
    for(let i=0;i<heights.length;i++) {
      const id=root(faces[3*i]);
      if(!pieces.has(id)) pieces.set(id,{top:Infinity,base:-Infinity,start:Infinity,end:-Infinity,total:0,n:0});
      const item=pieces.get(id);
      item.top=Math.min(item.top,heights[i]);
      item.base=Math.max(item.base,heights[i]);
      item.start=Math.min(item.start,distances[i]);
      item.end=Math.max(item.end,distances[i]);
      item.total+=distances[i];item.n++;
      component.push(item);
    }
    return {xyz,faces,distances,heights,component};
  }
  function partition(raw,cuts,height) {
    const {xyz,faces,distances,heights,component}=raw;
    const groups=cuts.map(()=>new Map()),v=[],f=[],labels=[];
    for(let i=0;i<faces.length/3;i++) {
      let id=raw.overrides?.get(i) ?? raw.owners?.[i];
      if(id===undefined) {
        const piece=component[i];
        const detached=piece.n>80 && piece.end-piece.start<12 && piece.top<3.5;
        const location=detached && !raw.manual?piece.total/piece.n:distances[i];
        const whole=detached && !raw.manual && piece.base<height+3;
        const fixed=piece.top>Math.min(4,height*.8) || (!whole && heights[i]>height);
        id=fixed?0:cuts.findIndex((end,j)=>j && location<=end);
      }
      const group=groups[id];
      for(let k=0;k<3;k++) {
        const j=faces[i*3+k];
        if(!group.has(j)) {
          group.set(j,v.length/3);
          labels.push(id);
          v.push(xyz[j*3],xyz[j*3+1],xyz[j*3+2]);
        }
        f.push(group.get(j));
      }
    }
    const model=renderer.fromTriangles(v,f,[255,241,216]);
    model.moving.set(labels);
    const centers=groups.map(g=>{
      if(!g.size) return null;
      const p=[0,0,0];
      for(const i of g.values()) for(let k=0;k<3;k++) p[k]+=v[3*i+k]/g.size;
      return p;
    });
    return {model,centers};
  }
  function pose(center,values,fraction) {
    if(!center || !fraction || !values.some(Boolean)) return null;
    const [x,y,z,rx,ry,rz]=values.map(v=>v*fraction),deg=Math.PI/180;
    const a=Math.cos(rx*deg),b=Math.sin(rx*deg),c=Math.cos(ry*deg),d=Math.sin(ry*deg),e=Math.cos(rz*deg),f=Math.sin(rz*deg);
    function rotate([u,v,w]) {
      const h=a*v-b*w,t=b*v+a*w,r=c*u+d*t;
      return [e*r-f*h,f*r+e*h,c*t-d*u];
    }
    return {rotate,transform:p=>{
      const q=rotate(core.sub(p,center));
      return [center[0]+x+q[0],center[1]+y+q[1],center[2]+z+q[2]];
    }};
  }
  // Local quadratic smoothing retains broad curvature while reducing alternating
  // offsets. This is a geometric example, with no contact or biological model.
  function smooth(centers,model) {
    const fit=centers.map((p,i)=>{
      if(!p || i<4 || i+3>=centers.length || centers.slice(i-3,i+4).some(q=>!q)) return p;
      return p.map((_,k)=>[-2,3,6,7,6,3,-2].reduce((sum,c,j)=>sum+c*centers[i+j-3][k],0)/21);
    });
    const inertia=centers.map(()=>[0,0,0]);
    for(let j=0;j<model.moving.length;j++) {
      const id=model.moving[j];
      if(!id) continue;
      const x=model.vertices[j*3]-centers[id][0],y=model.vertices[j*3+1]-centers[id][1];
      inertia[id][0]+=x*x;inertia[id][1]+=x*y;inertia[id][2]+=y*y;
    }
    return centers.map((p,i)=>{
      const a=fit[i-1],b=fit[i+1];
      if(!p || i<2 || !a || !b) return [0,0,0,0,0,0];
      const v=p.map((x,k)=>fit[i]===p?((a[k]+b[k])/2-x)*.35:fit[i][k]-x);
      const [xx,xy,yy]=inertia[i];
      const tangent=Math.atan2(b[1]-a[1],b[0]-a[0]);
      const axis=.5*Math.atan2(2*xy,xx-yy);
      const angle=Math.atan2(Math.sin(2*(tangent-axis)),Math.cos(2*(tangent-axis)))*90/Math.PI;
      const yaw=Math.hypot(xx-yy,2*xy)>.09*(xx+yy) && Math.abs(angle)<35?angle:0;
      return [...v.map(x=>x*Math.min(1,5/(Math.hypot(...v)||1))),0,0,yaw].map(x=>+x.toFixed(2));
    });
  }
  return {frame,boundaries,collect,partition,pose,smooth,clamp};
})();
if(typeof module!=="undefined") module.exports=ToothLab;
