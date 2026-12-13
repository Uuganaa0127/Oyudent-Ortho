"use strict";
// Two-arch research checks. All geometry uses mm in the same bite
// frame. Positive height points out of the guard toward the other arch.
const BiteLab=(()=>{
  const renderer=typeof module==="undefined"?Surface:require("./surface");
  const draft=typeof module==="undefined"?GuardDraft:require("./guard");
  const clamp=(x,a,b)=>Math.min(Math.max(x,a),b);
  function bounds(p) {
    const box=[Infinity,Infinity,Infinity,-Infinity,-Infinity,-Infinity];
    for(let i=0;i<p.length;i++) {
      const k=i%3;
      if(!Number.isFinite(p[i])) throw Error("Invalid scan coordinates.");
      box[k]=Math.min(box[k],p[i]);box[k+3]=Math.max(box[k+3],p[i]);
    }
    return box;
  }
  // Keep the recorded relative transform exactly. Center only for display
  // and float precision. Files must already have their bite axis along Z.
  function pair(upper,lower) {
    const a=bounds(upper.vertices),b=bounds(lower.vertices);
    for(const box of [a,b]) {
      const width=box[3]-box[0],depth=box[4]-box[1];
      if(width<25 || depth<12 || width>140 || depth>140 || box[5]-box[2]>90)
        throw Error("Check the units and full-arch coverage. Use STL in mm.");
    }
    if(a[5]+a[2]<=b[5]+b[2] || a[2]-b[5]<-5 || a[2]-b[5]>10)
      throw Error("Check arch order and bite. Export both arches together with +Z toward the upper jaw.");
    for(let k=0;k<2;k++) {
      const overlap=Math.min(a[k+3],b[k+3])-Math.max(a[k],b[k]);
      if(overlap<.55*Math.max(a[k+3]-a[k],b[k+3]-b[k]))
        throw Error("Insufficient overlap. Use a pair in the same recorded bite.");
    }
    const center=[0,1].map(k=>(Math.min(a[k],b[k])+Math.max(a[k+3],b[k+3]))/2);
    center.push((a[2]+b[5])/2);
    const local=mesh=>({xyz:mesh.vertices.map((v,i)=>v-center[i%3]),faces:mesh.triangles});
    return {upper:local(upper),lower:local(lower),world:p=>p.map((v,i)=>v+center[i])};
  }

  // Nearest point on a triangle. Test the projected point and each edge.
  function nearest(p,q,r,a,b,c,state,face) {
    const ux=b[0]-a[0],uy=b[1]-a[1],uz=b[2]-a[2];
    const vx=c[0]-a[0],vy=c[1]-a[1],vz=c[2]-a[2];
    const x=p-a[0],y=q-a[1],z=r-a[2];
    const uu=ux*ux+uy*uy+uz*uz,vv=vx*vx+vy*vy+vz*vz,uv=ux*vx+uy*vy+uz*vz;
    const xu=x*ux+y*uy+z*uz,xv=x*vx+y*vy+z*vz,det=uu*vv-uv*uv;
    const s=(xu*vv-xv*uv)/det,t=(xv*uu-xu*uv)/det;
    function check(i,j) {
      const dx=x-i*ux-j*vx,dy=y-i*uy-j*vy,dz=z-i*uz-j*vz;
      const d=dx*dx+dy*dy+dz*dz;
      if(d<state.d) {state.d=d;state.z=dz;state.face=face;}
    }
    if(s>=0 && t>=0 && s+t<=1) check(s,t);
    else {
      check(clamp(xu/uu,0,1),0);
      check(0,clamp(xv/vv,0,1));
      const k=clamp((xv-xu+uu-uv)/(uu+vv-2*uv),0,1);
      check(1-k,k);
    }
  }
  // A spatial tree keeps repeated wall checks local to the search point.
  function tree(points,faces) {
    const lo=[Infinity,Infinity,Infinity],hi=lo.map(()=>-Infinity);
    for(const face of faces) for(const i of face) for(let k=0;k<3;k++) {
      const n=points[i][k];if(n<lo[k]) lo[k]=n;if(n>hi[k]) hi[k]=n;
    }
    if(faces.length<=9) return {lo,hi,faces};
    let k=0;
    for(let j=1;j<3;j++) if(hi[j]-lo[j]>hi[k]-lo[k]) k=j;
    const axis=f=>points[f[0]][k]+points[f[1]][k]+points[f[2]][k];
    faces.sort((a,b)=>axis(a)-axis(b));
    const mid=faces.length>>1;
    return {lo,hi,k,cut:axis(faces[mid])/3,l:tree(points,faces.slice(0,mid)),r:tree(points,faces.slice(mid))};
  }
  function search(node,points,p,state) {
    let d=0;
    for(let i=0;i<3;i++) {
      const v=Math.max(node.lo[i]-p[i],p[i]-node.hi[i],0);d+=v*v;
    }
    if(d>=state.d) return;
    if(node.faces) {
      for(const f of node.faces) nearest(p[0],p[1],p[2],points[f[0]],points[f[1]],points[f[2]],state,f);
    } else {
      const left=p[node.k]<node.cut;
      search(left?node.l:node.r,points,p,state);
      search(left?node.r:node.l,points,p,state);
    }
  }
  function walls(outer,inner,faces,target,floor,innerTree) {
    let minimum=Infinity,thin=0;
    const measured=new Float32Array(outer.length).fill(Infinity);
    function sample(p,ids,points,root,reverse) {
      const state={d:Infinity};
      search(root,points,p,state);
      const d=Math.sqrt(state.d);
      minimum=Math.min(minimum,d);
      const affected=reverse?state.face:ids;
      for(const i of affected) measured[i]=Math.min(measured[i],d);
      if(d+.0001>=target) return;
      thin++;
      if(!floor) return;
      const vertical=reverse?-state.z:state.z;
      const lift=Math.sqrt(Math.max(0,target*target-state.d+vertical*vertical))-vertical+.002;
      for(const i of affected) floor[i]=Math.max(floor[i],outer[i][2]+lift);
    }
    const outerTree=tree(outer,faces.slice());
    for(let i=0;i<outer.length;i++) {
      sample(outer[i],[i],inner,innerTree,false);
      sample(inner[i],null,outer,outerTree,true);
    }
    for(const f of faces) {
      const p=[0,1,2].map(k=>(outer[f[0]][k]+outer[f[1]][k]+outer[f[2]][k])/3);
      sample(p,f,inner,innerTree,false);
    }
    return {minimum,thin,measured};
  }

  // Clip opposing triangles to each shell triangle in XY. The extremum of
  // the signed axial gap is attained at a clipped polygon vertex.
  function contactConstraints(points,faces,opposing,sign,opening,pose) {
    const {xyz,faces:triangles}=opposing,grid=new Map(),constraints=[];
    const reach=new Float64Array(points.length).fill(Infinity);
    const box=bounds(xyz);
    if(box[3]-box[0]>160 || box[4]-box[1]>160 || !triangles.length)
      throw Error("Check opposing mesh units and coverage.");
    function bins(a,b,c,visit) {
      const x0=Math.floor(Math.min(a[0],b[0],c[0])),x1=Math.floor(Math.max(a[0],b[0],c[0]));
      const y0=Math.floor(Math.min(a[1],b[1],c[1])),y1=Math.floor(Math.max(a[1],b[1],c[1]));
      for(let y=y0;y<=y1;y++) for(let x=x0;x<=x1;x++) visit(y*1000+x);
    }
    const vertices=[];
    const {dx=0,dy=0,drop=0}=pose || {};
    for(let i=0;i<xyz.length;i+=3) vertices.push([xyz[i]+sign*dx,xyz[i+1]+sign*dy,opening+drop-sign*xyz[i+2]]);
    let count=0,closest=Infinity;
    for(let j=0;j<triangles.length;j+=3) {
      const tri=[vertices[triangles[j]],vertices[triangles[j+1]],vertices[triangles[j+2]]];
      tri.x0=Math.min(tri[0][0],tri[1][0],tri[2][0]);tri.x1=Math.max(tri[0][0],tri[1][0],tri[2][0]);
      tri.y0=Math.min(tri[0][1],tri[1][1],tri[2][1]);tri.y1=Math.max(tri[0][1],tri[1][1],tri[2][1]);
      bins(...tri,key=>{
        if(++count>3000000) throw Error("Opposing scan too complex. Inspect the mesh.");
        if(!grid.has(key)) grid.set(key,[]);
        grid.get(key).push(tri);
      });
    }
    const seen=new Set();
    for(const f of faces) {
      const a=points[f[0]],b=points[f[1]],c=points[f[2]];
      const x0=Math.min(a[0],b[0],c[0]),x1=Math.max(a[0],b[0],c[0]);
      const y0=Math.min(a[1],b[1],c[1]),y1=Math.max(a[1],b[1],c[1]);
      const ux=b[0]-a[0],uy=b[1]-a[1],vx=c[0]-a[0],vy=c[1]-a[1],det=ux*vy-uy*vx;
      if(Math.abs(det)<1e-10) throw Error("Invalid guard projection.");
      seen.clear();
      bins(a,b,c,key=>{
        for(const tri of grid.get(key)||[]) {
          if(tri.x1<x0 || tri.x0>x1 || tri.y1<y0 || tri.y0>y1) continue;
          if(seen.has(tri)) continue;
          seen.add(tri);
          let polygon=tri.map(p=>{
            const dx=p[0]-a[0],dy=p[1]-a[1];
            const u=(dx*vy-dy*vx)/det,v=(dy*ux-dx*uy)/det;
            return [1-u-v,u,v,p[2]];
          });
          if(polygon.some((_,k)=>polygon.every(w=>w[k]<0))) continue;
          for(let k=0;k<3 && polygon.length;k++) {
            const next=[];
            let x=polygon.at(-1);
            for(const y of polygon) {
              if((x[k]<0)!==(y[k]<0)) {
                const t=x[k]/(x[k]-y[k]);
                next.push(x.map((v,i)=>v+(y[i]-v)*t));
              }
              if(y[k]>=0) next.push(y);
              x=y;
            }
            polygon=next;
          }
          for(const w of polygon) {
            for(let j=0;j<3;j++) if(w[j]>.999999) reach[f[j]]=Math.min(reach[f[j]],w[3]);
            if(pose) {
              // Keep the coverage mask even for far-away surfaces. Filter
              // while clipping so a long path does not retain a full mesh
              // of irrelevant inequalities at every step.
              const gap=w[3]-a[2]*w[0]-b[2]*w[1]-c[2]*w[2];
              closest=Math.min(closest,gap);
              for(let k=0;k<3;k++) if(w[k]>1e-6) pose.coverage[f[k]]=0;
              if(gap>Math.max(pose.target+.581,closest+1.151)) continue;
              // Exact corner constraints are shared by all incident faces.
              const j=w.findIndex(v=>v===1);
              if(j>=0 && j<3 && w[(j+1)%3]===0 && w[(j+2)%3]===0) {
                pose.corners[f[j]]=Math.min(pose.corners[f[j]],w[3]);
                continue;
              }
            }
            if(constraints.length>=1800000) throw Error("Too many opposing surface intersections.");
            constraints.push({f,w});
          }
        }
      });
    }
    if(pose) pose.corners.forEach((z,i)=>{
      if(Number.isFinite(z)) constraints.push({f:[i,i,i],w:[1,0,0,z]});
    });
    return {constraints,reach};
  }
  const clearance=(p,{f,w})=>w[3]-p[f[0]][2]*w[0]-p[f[1]][2]*w[1]-p[f[2]][2]*w[2];
  function gaps(points,constraints,target,coverage) {
    let closest=Infinity;
    const local=new Float64Array(points.length).fill(Infinity);
    if(coverage) for(let i=0;i<local.length;i++) if(Number.isFinite(coverage[i])) local[i]=Number.MAX_VALUE;
    for(const t of constraints) {
      const g=clearance(points,t);
      if(g<closest) closest=g;
      for(let k=0;k<3;k++) if(t.w[k]>1e-6) local[t.f[k]]=Math.min(g,local[t.f[k]]);
    }
    let hits=0,near=0,covered=0;
    for(const g of local) if(Number.isFinite(g)) {
      covered++;
      if(g<target-.0001) hits++;
      else if(g<target+.08) near++;
    }
    return {closest,local,hits,near,covered};
  }
  // Coordinates follow the LPS convention. Poses describe the mandible.
  // For a lower guard the relative transform of the opponent is reversed.
  function path({forward,lateral,drop}) {
    if(![forward,lateral,drop].every(Number.isFinite) || forward<.5 || forward>4 ||
        lateral<.5 || lateral>4 || drop<0 || drop>3) throw Error("Review the movement distances.");
    const poses=[{name:"Bite",distance:0,dx:0,dy:0,drop:0}];
    for(const [name,x,y,length] of [["Forward",0,-1,forward],["Left",1,0,lateral],["Right",-1,0,lateral]]) {
      const steps=Math.max(2,Math.ceil(length));
      for(let i=1;i<=steps;i++) {
        const distance=i*length/steps;
        poses.push({name,distance,dx:x*distance,dy:y*distance,drop:drop*i/steps});
      }
    }
    return poses;
  }
  function collectPose(outer,faces,opposing,sign,opening,target,position) {
    const pose=position && {...position,target,corners:new Float64Array(outer.length).fill(Infinity),
      coverage:new Float64Array(outer.length).fill(Infinity)};
    const {constraints,reach}=contactConstraints(outer,faces,opposing,sign,opening,pose);
    const initial=gaps(outer,constraints,target,pose?.coverage);
    if(position) {
      // Discard distant constraints only when they cannot reach either
      // the near band or the global minimum over the full allowed travel.
      const limit=Math.max(target+.581,initial.closest+1.151);
      let count=0;
      for(const t of constraints) if(clearance(outer,t)<=limit) constraints[count++]=t;
      constraints.length=count;
    }
    return {position,constraints,reach,initial};
  }
  function bilateral(outer,local,middle,band,target) {
    let left=0,right=0;
    for(let i=0;i<local.length;i++) {
      if(local[i]<target-.0001 || local[i]>=target+.08) continue;
      const x=outer[i][0]-middle;
      if(x>band) left++;
      if(x<-band) right++;
    }
    return {left,right,ok:Math.min(left,right)>=10 && Math.min(left,right)>=.4*(left+right)};
  }
  // Reduce the more densely covered side with a smooth lateral ramp.
  // Keep the least asymmetrical trial, respecting the current wall floor.
  function balance(outer,floor,bite,middle,band,target) {
    const measure=()=>bilateral(outer,gaps(outer,bite.constraints,target).local,middle,band,target);
    const start=measure(),side=start.left>start.right?1:-1;
    if(Math.min(start.left,start.right)<10 || start.left===start.right) return start;
    const heights=outer.map(p=>p[2]);
    const local=gaps(outer,bite.constraints,target).local;
    function apply(edge) {
      for(let i=0;i<outer.length;i++) {
        const x=side*(outer[i][0]-middle);
        const proximity=clamp((target+.38-local[i])/.3,0,1);
        const relief=.12*clamp((x-edge)/2,0,1)*clamp(x/band,0,1)*proximity;
        outer[i][2]=Math.fround(Math.max(floor[i],heights[i]-relief));
      }
    }
    let lo=band-2,hi=band/.08,best=hi,error=Math.abs(start.left-start.right);
    for(let i=0;i<11 && error;i++) {
      const edge=(lo+hi)/2;
      apply(edge);
      const {left,right}=measure(),diff=side*(left-right);
      if(diff>0) hi=edge;else lo=edge;
      if(Math.min(left,right)>=10 && Math.abs(diff)<error) {error=Math.abs(diff);best=edge;}
    }
    apply(best);
    return start;
  }
  function adjust(base,opposing,sign,options,progress=()=>{}) {
    const {opening,minimum,clearance:target}=options;
    if(![1,-1].includes(sign)||![opening,minimum,target].every(Number.isFinite)||
        opening<0 || opening>8 || minimum<.5 || minimum>4 || target<0 || target>1)
      throw Error("Review the paired simulation values.");
    const inner=[],outer=[],faces=[],v=base.vertices,t=base.triangles;
    for(let i=0;i<v.length;i+=6) {
      outer.push([v[i],v[i+1],-sign*v[i+2]]);
      inner.push([v[i+3],v[i+4],-sign*v[i+5]]);
    }
    for(let i=0;i<t.length;i+=3) if(((t[i]|t[i+1]|t[i+2])&1)===0)
      faces.push([t[i]/2,t[i+1]/2,t[i+2]/2]);
    if(!faces.length) throw Error("No paired shell faces.");
    const box=bounds(v),middle=(box[0]+box[3])/2,band=.08*(box[3]-box[0]);
    const positions=options.motion?path(options.motion):[null];
    let retained=0;
    const poses=positions.map((position,index)=>{
      if(position) progress("Checking "+position.name+" · "+(index+1)+" / "+positions.length);
      const pose=collectPose(outer,faces,opposing,sign,opening,target,position);
      const sides=[0,0],counts=[0,0];
      for(let i=0;i<outer.length;i++) {
        const side=Number(outer[i][0]>=middle);
        counts[side]++;
        if(Number.isFinite(pose.reach[i])) sides[side]++;
      }
      if(sides.some((n,i)=>n<counts[i]*.15 || n<50))
        throw Error("Insufficient opposing coverage on both sides. Check the pair and movement range.");
      retained+=pose.constraints.length;
      if(retained>2200000) throw Error("Too many intersections. Reduce the movement range.");
      return pose;
    });
    const {constraints,reach,initial}=poses[0];
    if(options.motion) progress("Balancing both sides and checking wall thickness…");
    const floor=inner.map((p,i)=>Math.max(p[2]+minimum,outer[i][2]-.65));
    const ceiling=outer.map(p=>p[2]+.5);
    // Fill small gaps only within a bounded range. Do not extend deep into
    // an unsupported space or move either scan to meet a target.
    const desired=outer.map((p,i)=>{
      const d=reach[i]-target-p[2];
      if(options.motion) return p[2]+(d<=.5?d:Math.max(0,1-d));
      return p[2]+(d<=.35?d:Math.max(0,.7-d));
    });
    const innerTree=tree(inner,faces.slice());
    let thickness,unbalanced;
    for(let pass=0;pass<5;pass++) {
      outer.forEach((p,i)=>p[2]=Math.min(ceiling[i],Math.max(floor[i],desired[i])));
      for(let i=0;i<floor.length;i++) floor[i]=Math.min(floor[i],ceiling[i]);
      // Project linear collision constraints onto available axial travel.
      for(const pose of poses) for(const t of pose.constraints) {
        const delta=target-clearance(outer,t);
        if(delta<=1e-7) continue;
        let travel=0;
        for(let k=0;k<3;k++) {
          const i=t.f[k];travel+=t.w[k]*(outer[i][2]-floor[i]);
        }
        if(travel<=0) continue;
        const fraction=Math.min(1,(delta+.00001)/travel);
        for(let k=0;k<3;k++) if(t.w[k]>1e-7) {
          const i=t.f[k];
          outer[i][2]-=fraction*(outer[i][2]-floor[i]);
        }
      }
      for(const p of outer) p[2]=Math.fround(p[2]);
      if(options.motion) unbalanced=balance(outer,floor,poses[0],middle,band,target);
      thickness=walls(outer,inner,faces,minimum,floor,innerTree);
      if(!thickness.thin) break;
    }
    const after=gaps(outer,constraints,target,initial.local);
    const vertices=v.slice(),contacts=new Uint8Array(v.length/3),wall=new Uint8Array(v.length/3);
    let added=0,removed=0;
    for(let i=0;i<outer.length;i++) {
      const d=outer[i][2]+sign*v[6*i+2];
      added=Math.max(added,d);removed=Math.max(removed,-d);
      vertices[6*i+2]=-sign*outer[i][2];
      const g=after.local[i],m=thickness.measured[i];
      contacts[2*i]=!Number.isFinite(g)?1:g<target-.0001?2:g<target+.08?3:4;
      wall[2*i]=m<minimum-.0001?2:m<minimum+.2?5:4;
    }
    const shell=renderer.fromTriangles(vertices,t,[69,221,205]);
    draft.check(shell);
    shell.colors=[[55,179,174],[116,135,155],[255,84,97],[255,194,86],[51,216,194],[116,164,255]];
    const report={before:initial.closest,after:after.closest,near:after.near,covered:after.covered,
      total:outer.length,conflicts:after.hits,minimum:thickness.minimum,thin:thickness.thin,
      added,removed,opening,requestedWall:minimum,requestedGap:target};
    const issues=[];
    if(after.hits) issues.push("Unresolved clearance conflicts");
    if(thickness.thin) issues.push("Wall samples below target");
    if(!after.near) issues.push("No surface near the selected gap");
    shell.review={report,contacts,wall,issues};
    if(options.motion) {
      const final=bilateral(outer,after.local,middle,band,target);
      report.balance={unbalanced,final,band};
      if(!final.ok) issues.push("Uneven or insufficient bilateral proximity");
      shell.review.poses=poses.map(({position,initial,constraints},i)=>{
        const result=i?gaps(outer,constraints,target,initial.local):after;
        const map=i?new Uint8Array(contacts.length):contacts;
        if(i) result.local.forEach((g,j)=>map[2*j]=!Number.isFinite(g)?1:g<target-.0001?2:g<target+.08?3:4);
        return {...position,before:initial.closest,after:result.closest,near:result.near,
          covered:result.covered,conflicts:result.hits,contacts:map};
      });
      for(const name of ["Forward","Left","Right"]) {
        if(shell.review.poses.some(p=>p.name===name && p.conflicts)) issues.push(name+" interference");
      }
    }
    return shell;
  }
  return {adjust,pair,path};
})();
if(typeof module!=="undefined") module.exports=BiteLab;
