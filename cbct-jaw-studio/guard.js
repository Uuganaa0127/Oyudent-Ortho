"use strict";
const GuardDraft=(()=>{
  const renderer=typeof module==="undefined"?Surface:require("./surface.js");
  // Take the first surface visible along the acquisition axis. The one-sided
  // envelope deliberately blocks undercuts and cannot establish retention.
  function create(raw,sign,trim,wall,gap) {
    if(![1,-1].includes(sign)||![trim,wall,gap].every(Number.isFinite)||
      trim<2 || trim>9 || wall<.8 || wall>4 || gap<0 || gap>1) throw Error("Invalid draft parameters.");
    const {xyz,faces}=raw,step=.25;
    const lo=[Infinity,Infinity],hi=[-Infinity,-Infinity];
    for(let i=0;i<xyz.length;i+=3) for(let k=0;k<2;k++) {
      lo[k]=Math.min(lo[k],xyz[i+k]);hi[k]=Math.max(hi[k],xyz[i+k]);
    }
    const pad=wall+gap+2,x0=lo[0]-pad,y0=lo[1]-pad;
    const [w,h]=lo.map((v,k)=>Math.ceil((hi[k]-v+2*pad)/step)+1);
    if(!Number.isSafeInteger(w*h)||w*h>340000 || w*h<100) throw Error("Check scan scale and alignment.");
    const n=w*h,field=new Float32Array(n),inner=new Float32Array(n),outer=new Float32Array(n);
    for(let i=0;i<faces.length;i+=3) {
      const a=3*faces[i],b=3*faces[i+1],c=3*faces[i+2];
      const ax=(xyz[a]-x0)/step,ay=(xyz[a+1]-y0)/step;
      const bx=(xyz[b]-x0)/step,by=(xyz[b+1]-y0)/step;
      const cx=(xyz[c]-x0)/step,cy=(xyz[c+1]-y0)/step;
      const det=(bx-ax)*(cy-ay)-(cx-ax)*(by-ay);
      if(Math.abs(det)<1e-9) continue;
      for(let y=Math.ceil(Math.min(ay,by,cy));y<=Math.max(ay,by,cy);y++)
        for(let x=Math.ceil(Math.min(ax,bx,cx));x<=Math.max(ax,bx,cx);x++) {
          const u=((x-ax)*(cy-ay)-(y-ay)*(cx-ax))/det,v=((bx-ax)*(y-ay)-(by-ay)*(x-ax))/det;
          if(u<-.00001||v<-.00001||u+v>1.00001) continue;
          const z=xyz[a+2]*(1-u-v)+xyz[b+2]*u+xyz[c+2]*v;
          const at=x+y*w;
          field[at]=Math.max(field[at],trim-sign*z);
        }
    }
    function inflate(radius,out) {
      const r=Math.ceil(radius/step),kernel=[];
      for(let y=-r;y<=r;y++) for(let x=-r;x<=r;x++) {
        const z2=radius**2-(x*x+y*y)*step*step;
        if(z2>=0) kernel.push([x+y*w,Math.sqrt(z2)]);
      }
      for(let i=0;i<n;i++) if(field[i]>0) for(const [off,delta] of kernel)
        out[i+off]=Math.max(out[i+off],field[i]+delta);
    }
    inflate(gap,inner);
    inflate(wall+gap,outer);
    // Make a single planar footprint. Bridge diagonal grid contacts before
    // pairing its boundary edges, avoiding non-manifold point junctions.
    const filled=Uint8Array.from(outer,x=>x>0);
    let more=true;
    while(more) {
      more=false;
      for(let i=w+1;i<n-w-1;i++) if(!filled[i] &&
        ((filled[i-1] && filled[i-w] && !filled[i-w-1]) ||
         (filled[i+1] && filled[i-w] && !filled[i-w+1]))) {
        filled[i]=1;outer[i]=wall;more=true;
      }
    }
    const start=filled.indexOf(1),total=filled.reduce((a,b)=>a+b,0);
    if(total<180) throw Error("Insufficient surface at this trim. Check alignment and coverage.");
    const queue=[start];filled[start]=2;
    for(let i=0;i<queue.length;i++) for(const j of [queue[i]-1,queue[i]+1,queue[i]-w,queue[i]+w])
      if(filled[j]===1) {filled[j]=2;queue.push(j);}
    if(queue.length!==total) throw Error("Draft contains separate pieces. Review the source, trim and gaps.");
    const points=[],indices=[],slots=new Int32Array(n).fill(-1);
    function corner(i) {
      if(slots[i]>=0) return slots[i];
      const x=x0+(i%w-.5)*step,y=y0+(Math.floor(i/w)-.5)*step;
      let low=0,high=0,count=0;
      for(const j of [i,i-1,i-w,i-w-1]) if(filled[j]) {
        low+=inner[j];high+=outer[j];count++;
      }
      low/=count;high=Math.max(high/count,low+wall);
      slots[i]=points.length/3;
      points.push(x,y,sign*(trim-high),x,y,sign*(trim-low));
      return slots[i];
    }
    const rim=new Map();
    for(const i of queue) {
      const a=corner(i),b=corner(i+1),c=corner(i+w+1),d=corner(i+w);
      indices.push(a,b,c,a,c,d,a+1,c+1,b+1,a+1,d+1,c+1);
      function side(p,q) {indices.push(q,p,p+1,q,p+1,q+1);rim.set(p,q);}
      if(!filled[i-w]) side(a,b);
      if(!filled[i+1]) side(b,c);
      if(!filled[i+w]) side(c,d);
      if(!filled[i-1]) side(d,a);
    }
    // Round the grid corners by less than a quarter cell. Both sides of
    // the rim share this displacement so the perimeter stays joined.
    const original=points.slice();
    for(const [a,b] of rim) {
      const c=rim.get(b);
      for(let k=0;k<2;k++) {
        const delta=.22*(original[3*a+k]+original[3*c+k]-2*original[3*b+k]);
        points[3*b+k]+=delta;points[3*b+3+k]+=delta;
      }
    }
    if(sign===1) for(let i=0;i<indices.length;i+=3) [indices[i],indices[i+1]]=[indices[i+1],indices[i]];
    const model=renderer.fromTriangles(points,indices,[69,221,205]);
    check(model);
    return model;
  }
  // A closed, consistently oriented surface is a file check only.
  function check({vertices:v,triangles:t}) {
    const edge=new Map(),n=v.length/3;
    let volume=0;
    for(let i=0;i<t.length;i+=3) {
      const a=t[i]*3,b=t[i+1]*3,c=t[i+2]*3;
      volume+=v[a]*(v[b+1]*v[c+2]-v[b+2]*v[c+1])+v[a+1]*(v[b+2]*v[c]-v[b]*v[c+2])+v[a+2]*(v[b]*v[c+1]-v[b+1]*v[c]);
      for(let k=0;k<3;k++) {
        const x=t[i+k],y=t[i+(k+1)%3],id=Math.min(x,y)*n+Math.max(x,y),dir=x<y?1:-1;
        const old=edge.get(id);
        if(old===undefined) edge.set(id,dir);
        else if(old===-dir) edge.set(id,0);
        else throw Error("Invalid shell edge. Change draft parameters.");
      }
    }
    for(const x of edge.values()) if(x!==0) throw Error("Open shell boundary.");
    if(!Number.isFinite(volume)||volume<=0) throw Error("Invalid shell volume.");
    return volume/6;
  }
  function stl(model,toWorld=p=>p) {
    const t=model.triangles,buf=new ArrayBuffer(84+t.length/3*50),view=new DataView(buf);
    new Uint8Array(buf).set(new TextEncoder().encode("RESEARCH GUARD DRAFT | NOT FOR WEAR OR CLINICAL USE | mm"));
    view.setUint32(80,t.length/3,true);
    const v=model.vertices.slice();
    for(let i=0;i<v.length;i+=3) v.set(toWorld(Array.from(v.subarray(i,i+3))),i);
    check({vertices:v,triangles:t});
    for(let i=0,at=84;i<t.length;i+=3,at+=50) {
      const [a,b,c]=[0,1,2].map(k=>v.subarray(t[i+k]*3,t[i+k]*3+3));
      const x=b[0]-a[0],y=b[1]-a[1],z=b[2]-a[2],r=c[0]-a[0],s=c[1]-a[1],u=c[2]-a[2];
      const normal=[y*u-z*s,z*r-x*u,x*s-y*r],len=Math.hypot(...normal);
      if(!len) throw Error("Degenerate triangle in export.");
      [...normal.map(x=>x/len),...a,...b,...c].forEach((x,j)=>view.setFloat32(at+4*j,x,true));
    }
    return buf;
  }
  return {create,check,stl};
})();
if(typeof module!=="undefined") module.exports=GuardDraft;
