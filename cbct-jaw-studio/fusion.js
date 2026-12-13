"use strict";
// The surface can indicate an overlooked crown. Only volume data can supply
// an estimated root. All changes stay in an independent, reversible view.
const CrownFusion=(()=>{
  const T=typeof module==="undefined"?ToothLab:require("./tooth");
  const R=typeof module==="undefined"?RootLab:require("./roots");
  const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
  function crowns(raw,cuts,grid,bite,sign,threshold) {
    const {faces,xyz,heights,component,distances,owners}=raw;
    const groups=new Map();
    for(let i=0;i<heights.length;i++) {
      const piece=component[i],depth=heights[i];
      if(depth< -1 || depth>6 || piece.top>3.5) continue;
      const separate=piece.n>80 && piece.end-piece.start<12 && piece.base<9.5;
      const key=separate?piece:cuts.findIndex((v,k)=>k && v>=distances[i]);
      if(!groups.has(key)) groups.set(key,{area:0,x:0,y:0,s:0,faces:[],votes:new Map(),separate});
      const g=groups.get(key);
      g.faces.push(i);
      if(depth>3.5) continue;
      const a=3*faces[3*i],b=3*faces[3*i+1],c=3*faces[3*i+2];
      // Projected area prevents densely tessellated patches dominating a vote.
      const area=Math.min(2,Math.abs((xyz[b]-xyz[a])*(xyz[c+1]-xyz[a+1])-
        (xyz[c]-xyz[a])*(xyz[b+1]-xyz[a+1]))/2);
      if(area<1e-7) continue;
      g.area+=area;
      g.x+=area*(xyz[a]+xyz[b]+xyz[c])/3;
      g.y+=area*(xyz[a+1]+xyz[b+1]+xyz[c+1])/3;
      g.s+=area*distances[i];
      g.votes.set(owners[i],(g.votes.get(owners[i])||0)+area);
    }
    const found=[];
    for(const g of groups.values()) {
      if(g.area<8 || g.area>220 || g.faces.length<12) continue;
      g.x/=g.area;g.y/=g.area;g.s/=g.area;
      let hits=0;
      for(const h of [2,3,4,5]) for(const [dx,dy] of [[0,0],[1,0],[-1,0],[0,1],[0,-1]]) {
        const k=Math.round((bite+sign*h)/grid.pitch[2]);
        if(grid.sample(g.x+dx,g.y+dy,k)>=threshold) hits++;
      }
      g.dense=hits>=13;
      g.match=0;
      for(const [id,vote] of g.votes) if(id && vote/g.area>=.6) g.match=id;
      g.empty=(g.votes.get(0)||0)/g.area>.65;
      found.push(g);
    }
    return found.sort((a,b)=>a.s-b.s);
  }

  function combine(raw,info,grid,path,threshold) {
    const {sign,bite,data}=info;
    if(!data.report) return;
    let cuts;
    try {cuts=T.boundaries(grid,path,bite,sign,threshold,6);}
    catch {info.fusion={blocked:"Insufficient CBCT crown signal. Check the threshold."};return;}
    const groups=crowns(raw,cuts,grid,bite,sign,threshold);
    const accepted=groups.filter(g=>g.dense && g.match && groups.filter(t=>t.match===g.match).length===1);
    const stats=info.fusion={supported:accepted.length,added:0,renumbered:0,unresolved:0,relinked:0,gaps:[]};
    // A partial arch or bad registration should not silently trigger relabeling.
    const mid=path[Math.floor(path.length/2)].distance;
    if(accepted.length<6 || accepted.length<groups.length*.55 ||
      !accepted.some(g=>g.s<mid-10) || !accepted.some(g=>g.s>mid+10)) {
      stats.blocked="Weak oral overlap. Review alignment. CBCT estimates retained.";return;
    }
    const entries=data.report.entries.map(e=>({...e}));
    info.data={...data,report:{...data.report,entries}};
    const items=info.ids.map((id,i)=>{
      const crown=accepted.find(g=>g.match===i+1);
      const box=data.boxes[id];
      const [x,y]=[0,1].map(k=>data.start[k]+(box.lo[k]+box.hi[k])*data.step[k]/2);
      const s=crown?.s??path.reduce((a,p)=>Math.hypot(x-p.x,y-p.y)<Math.hypot(x-a.x,y-a.y)?p:a).distance;
      if(crown) entries[id-1].oral=true;
      return {id,crown,s,x,y,old:i+1,edge:info.edges[i],warning:info.conflicts[i]};
    });
    const supported=new Set(accepted);
    const adjacent=(a,b)=>a && b && dist(a,b)>=4.4 && dist(a,b)<=11.8 && Math.abs(a.s-b.s)<12;
    for(let i=0;i<groups.length;i++) {
      const g=groups[i],left=groups[i-1],right=groups[i+1];
      if(supported.has(g)) continue;
      // Require two-sided evidence and a distinct center. Never extrapolate
      // past the captured arch, reassign an existing root, or fill by count.
      const nearLeft=groups.slice(0,i).reverse().find(a=>supported.has(a));
      const nearRight=groups.slice(i+1).find(a=>supported.has(a));
      if(!g.dense || !g.empty || !nearLeft || !nearRight || !adjacent(left,g) || !adjacent(g,right) ||
        items.some(a=>dist(a,g)<4.3) || items.length>=16 || entries.length>=128) {
        stats.unresolved++;continue;
      }
      const id=entries.push({raw:0,label:0,lower:sign===-1,weak:true,oral:true,recovered:true});
      items.push({id,crown:g,x:g.x,y:g.y,s:g.s,warning:true,edge:false,old:0});
      stats.added++;
    }
    items.sort((a,b)=>a.s-b.s);
    // Keep possible spaces separate from missed labels. A visible surface
    // farther from the bite helps distinguish a space from a hole in the STL.
    for(let i=1;i<items.length;i++) {
      const a=items[i-1].crown,b=items[i].crown;
      if(!a || !b || b.s-a.s<12) continue;
      const middle=(a.s+b.s)/2;
      let shallow=0,deep=0;
      for(let j=0;j<raw.heights.length;j++) if(Math.abs(raw.distances[j]-middle)<1.75) {
        if(raw.heights[j]<3.5) shallow++;
        else deep++;
      }
      if(shallow || deep<6) continue;
      const p=path.reduce((a,b)=>Math.abs(a.distance-middle)<Math.abs(b.distance-middle)?a:b);
      const samples=[];
      for(const h of [1,2,3,4]) for(const offset of [-1.5,0,1.5])
        samples.push(grid.sample(p.x+p.nx*offset,p.y+p.ny*offset,Math.round((bite+sign*h)/grid.pitch[2])));
      if(samples.every(v=>Number.isFinite(v) && v<threshold)) stats.gaps.push([i,i+1]);
    }
    // Consecutive, supported contacts anchored on a matched central incisor
    // allow a weak class to be reconsidered. Stop at a gap or strong conflict.
    for(const right of [true,false]) {
      const side=items.filter(a=>(a.s<mid)===right);
      if(right) side.reverse();
      const base=sign===1?(right?1:9):(right?25:17);
      if(!side[0]?.crown || Math.abs(side[0].s-mid)>5.8 || entries[side[0].id-1].label!==base) continue;
      const updates=[];
      for(let i=1;i<Math.min(8,side.length);i++) {
        const a=side[i],e=entries[a.id-1],prev=side[i-1];
        if(!adjacent(prev.crown,a.crown) || e.manual!==undefined) break;
        if(e.label===base+i) continue;
        if(!(e.weak || e.revised || e.duplicate || e.recovered || e.override)) break;
        updates.push([e,base+i]);
      }
      if(updates.some(([e,label])=>items.some(t=>{
        const other=entries[t.id-1];
        return other!==e && (other.manual??other.label)===label && !updates.some(u=>u[0]===other);
      }))) continue;
      for(const [e,label] of updates) {
        e.previous=e.label;e.label=label;
        stats.renumbered++;
      }
    }
    const remap=new Uint8Array(info.ids.length+1);
    info.ids=items.map(t=>t.id);
    info.lookup=new Uint8Array(entries.length+1);
    info.conflicts=[];info.edges=[];info.recovered=[];
    items.forEach((t,i)=>{
      const e=entries[t.id-1],n=i+1;
      if(t.old) {remap[t.old]=n;info.lookup[t.id]=n;}
      else info.recovered.push(n);
      info.conflicts.push(t.warning || e.previous!==undefined);
      info.edges.push(t.edge);
    });
    info.numbers=[0,...items.map((_,i)=>i+1)];
    raw.owners=raw.owners.map(v=>remap[v]);
    items.forEach((t,i)=>{
      if(!t.crown) return;
      for(const face of t.crown.faces) {
        const old=raw.owners[face];
        if(old===i+1) continue;
        if(!old || (t.old && t.crown.separate)) {
          raw.owners[face]=i+1;
          if(old) stats.relinked++;
        }
      }
    });
  }

  function recoverRoots(vol,info) {
    if(!info.recovered) return;
    const wanted=new Set(info.recovered);
    const entries=info.data.report.entries;
    info.ids.forEach((id,k)=>{
      if(entries[id-1].oral && vol.centers[k+1] && !vol.parts[k+1]) wanted.add(k+1);
    });
    if(!wanted.size) return;
    // Exclude occupied voxels BEFORE region growing, so an accepted root
    // cannot provide a bridge to a different region.
    const values=vol.values.slice();
    for(let k=0;k<vol.d;k++) for(let j=0;j<vol.h;j++) for(let i=0;i<vol.w;i++) {
      const p=k*vol.plane+j*vol.w+i;
      if(!wanted.has(vol.owner[p%vol.plane]) || vol.labels[p] ||
         info.data.at(vol.x(i),vol.y(j),vol.z(k)+info.bite)) values[p]=-Infinity;
    }
    const extra={...vol,values,labels:new Uint8Array(vol.labels.length),parts:[],history:[]};
    R.estimate(extra);
    for(const id of wanted) {
      const entry=entries[info.ids[id-1]-1];
      entry.densityRoot=!!extra.parts[id];
      if(entry.densityRoot) info.conflicts[id-1]=true;
    }
    for(let i=0;i<vol.labels.length;i++) if(!vol.labels[i] && wanted.has(extra.labels[i])) vol.labels[i]=extra.labels[i];
    R.rebuild(vol);
  }
  return {combine,recoverRoots};
})();
if(typeof module!=="undefined") module.exports=CrownFusion;
