"use strict";
// Point-to-surface sample registration in mm. Never scale or mirror the oral scan.
const Registration=(()=>{
  const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
  const plus=(a,b)=>[a[0]+b[0],a[1]+b[1],a[2]+b[2]];
  const minus=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
  const mult=(p,s)=>p.map(v=>v*s);
  const rotate=(m,p)=>[dot(m[0],p),dot(m[1],p),dot(m[2],p)];
  const trans=m=>m[0].map((_,i)=>m.map(row=>row[i]));
  const center=points=>mult(points.reduce(plus,[0,0,0]),1/points.length);
  const cross=([x,y,z],[a,b,c])=>[y*c-z*b,z*a-x*c,x*b-y*a];
  const spread=(points,limit)=>points.length<=limit?points:Array.from({length:limit},(_,i)=>points[Math.floor(i*points.length/limit)]);
  // Jacobi eigensolver for 3x3 covariance and 4x4 quaternion matrices.
  function eigen(m) {
    const n=m.length,v=m.map((row,i)=>row.map((_,j)=>+(i===j)));
    for(let k=0;k<60;k++) {
      let a=0,b=1;
      for(let i=0;i<n;i++) for(let j=i+1;j<n;j++) if(Math.abs(m[i][j])>Math.abs(m[a][b])) {a=i;b=j;}
      if(Math.abs(m[a][b])<1e-9) break;
      const t=.5*Math.atan2(2*m[a][b],m[b][b]-m[a][a]),c=Math.cos(t),s=Math.sin(t);
      function turn(row) {
        const p=row[a],q=row[b];row[a]=c*p-s*q;row[b]=s*p+c*q;
      }
      for(const row of m) turn(row);
      for(let i=0;i<n;i++) {
        const p=m[a][i],q=m[b][i];m[a][i]=c*p-s*q;m[b][i]=s*p+c*q;
      }
      for(const row of v) turn(row);
    }
    return trans(v).map((axis,i)=>({axis,value:m[i][i]})).sort((a,b)=>b.value-a.value);
  }
  function covariance(a,b) {
    const m=[[0,0,0],[0,0,0],[0,0,0]];
    for(let i=0;i<a.length;i++) for(let j=0;j<3;j++) for(let k=0;k<3;k++) m[j][k]+=a[i][j]*b[i][k];
    return m;
  }
  function basis(points) {
    const mean=center(points),p=points.map(q=>minus(q,mean));
    const eig=eigen(covariance(p,p));
    if(eig[1].value/points.length<18 || eig[2].value/points.length<.25) throw Error("Scan is too narrow or flat for automatic alignment.");
    const [u,v]=eig.map(e=>e.axis);
    return [u,v,cross(u,v)];
  }
  function rigid(from,to) {
    const p=center(from),q=center(to);
    const [[a,b,c],[d,e,f],[g,h,i]]=covariance(from.map(x=>minus(x,p)),to.map(x=>minus(x,q)));
    const [s,x,y,z]=eigen([[a+e+i,f-h,g-c,b-d],[f-h,a-e-i,b+d,c+g],
      [g-c,b+d,e-a-i,f+h],[b-d,c+g,f+h,i-a-e]])[0].axis;
    const r=[[1-2*(y*y+z*z),2*(x*y-z*s),2*(x*z+y*s)],
      [2*(x*y+z*s),1-2*(x*x+z*z),2*(y*z-x*s)],
      [2*(x*z-y*s),2*(y*z+x*s),1-2*(x*x+y*y)]];
    return {r,t:minus(q,rotate(r,p))};
  }
  function tree(points,axis=0) {
    if(points.length<14) return {points};
    points.sort((a,b)=>a[axis]-b[axis]);
    const m=points.length>>1,next=(axis+1)%3;
    return {axis,split:points[m][axis],left:tree(points.slice(0,m),next),right:tree(points.slice(m),next)};
  }
  function nearest(root,p) {
    let q=null,d=Infinity;
    function visit(node) {
      if(node.points) {
        for(const x of node.points) {
          const dist=(x[0]-p[0])**2+(x[1]-p[1])**2+(x[2]-p[2])**2;
          if(dist<d) {d=dist;q=x;}
        }
      } else {
        const delta=p[node.axis]-node.split;
        visit(delta<0?node.left:node.right);
        if(delta*delta<d) visit(delta<0?node.right:node.left);
      }
    }
    visit(root);return {d,q};
  }
  function unique(points,step) {
    const bins=new Map();
    for(const p of points) {
      const key=p.map(x=>Math.round(x/step)).join(",");
      if(!bins.has(key)) bins.set(key,p);
    }
    return [...bins.values()];
  }
  function crowns(mesh,frame,path,lower) {
    const target=[],{vertices:v,moving}=mesh;
    for(let i=0;i<moving.length;i++) {
      if(moving[i]!== (lower?1:2)) continue;
      const p=frame.local([v[3*i],v[3*i+1],v[3*i+2]]),z=p[2]*(lower?-1:1);
      if(z<0 || z>6.5) continue;
      if(path.some(a=>(a.x-p[0])**2+(a.y-p[1])**2<8.5**2)) target.push(p);
    }
    return target;
  }
  // Fit CBCT -> oral surface to avoid attracting gum or base points to the crowns.
  // Invert the final proper rotation for the full oral STL and viewer overlay.
  function fit(oral,target,lower) {
    const src=unique(oral,.42),dst=unique(target,.48);
    if(src.length<350 || dst.length<350) throw Error("Insufficient crown coverage. Check the jaw and bite level.");
    const treeSrc=tree(src.slice()),base=basis(src);
    const dstXY=basis(dst);
    const tangent=dstXY[0].slice();tangent[2]=0;
    if(Math.hypot(...tangent)<.5) throw Error("Check scan orientation and the bite level.");
    const x=mult(tangent,1/Math.hypot(...tangent)),axes=[x,[-x[1],x[0],0],[0,0,1]];
    const rough=spread(dst,420),fine=spread(dst,2200);
    const range=(pts,ax)=>{
      const a=pts.map(p=>dot(p,ax)).sort((a,b)=>a-b);
      return [a[Math.floor(.015*a.length)],a[Math.floor(.985*a.length)]];
    };
    const spans=axes.map(a=>range(dst,a));
    if(spans[0][1]-spans[0][0]<30 || spans[1][1]-spans[1][0]<13) throw Error("Automatic alignment requires broad arch coverage.");
    function matches(pose,points) {
      return points.map(p=>({...nearest(treeSrc,plus(rotate(pose.r,p),pose.t)),p})).sort((a,b)=>a.d-b.d);
    }
    function refine(pose,points,count) {
      for(let i=0;i<count;i++) {
        const pairs=matches(pose,points).slice(0,Math.floor(points.length*.82));
        const next=rigid(pairs.map(p=>p.p),pairs.map(p=>p.q));
        const diff=Math.hypot(...minus(next.t,pose.t));pose=next;
        if(diff<.0005) break;
      }
      const all=matches(pose,points);
      const score=all.reduce((a,v)=>a+Math.min(v.d,9),0)/all.length;
      return {...pose,score};
    }
    const seeds=[];
    for(const u of [1,-1]) for(const v of [1,-1]) {
      const oriented=[mult(base[0],u),mult(base[1],v),mult(base[2],u*v)];
      const r=trans(trans(axes).map(a=>rotate(trans(oriented),a)));
      const spansSrc=oriented.map(a=>range(src,a));
      const shift=spans.map(([a,b],i)=>{
        const [c,d]=spansSrc[i];
        if(i===2) return lower?d-b:c-a;
        return (c+d-a-b)/2;
      });
      const t=rotate(trans(oriented),shift);
      seeds.push(refine({r,t},rough,15));
    }
    seeds.sort((a,b)=>a.score-b.score);
    const best=refine(seeds[0],fine,28);
    const all=matches(best,spread(dst,4800));
    const coverage=all.filter(p=>p.d<=1.5**2).length/all.length;
    const rms=Math.sqrt(all.slice(0,Math.floor(.9*all.length)).reduce((s,p)=>s+p.d,0)/Math.floor(.9*all.length));
    const inv=trans(best.r);
    const transform=p=>rotate(inv,minus(p,best.t));
    const across=[0,0,0],ok=[0,0,0];
    for(const {p,d} of all) {
      const k=Math.min(2,Math.max(0,Math.floor(3*(dot(x,p)-spans[0][0])/(spans[0][1]-spans[0][0]))));
      across[k]++;if(d<1.5**2) ok[k]++;
    }
    const weak=coverage<.68 || rms>1.45 || ok.some((n,i)=>across[i]<25 || n/across[i]<.5)
      || seeds[1].score<seeds[0].score*1.12;
    return {transform,coverage,rms,weak};
  }
  return {fit,crowns,rigid};
})();
if(typeof module!=="undefined") module.exports=Registration;
