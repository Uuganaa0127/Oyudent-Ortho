"use strict";
function createRootReview({get,active,color,redraw,select,regionUI}) {
  const canvas=$("scanB");
  const buffer=document.createElement("canvas");
  let layout,stroke,last;
  const layer=()=>$("rootLayer").valueAsNumber;
  const focus=()=>$("onlyTooth").checked;
  function reset() {
    layout=stroke=last=null;
    buffer.width=1;
    canvas.classList.toggle("sliceReview",active());
    $("rootTool").value="pick";
    const vol=get()?.roots;
    if(!vol || !active()) return;
    $("rootCut").value=Number(vol.cutoff.toFixed(3));
    $("rootLayer").max=vol.d-1;
    $("rootLayer").value=Math.min(vol.d-1,Math.round(6/vol.dz));
    $("rootOverlay").checked=true;
    $("rootWarning").classList.remove("warn");
  }
  function summary(obj,other,review,visible,progress) {
    const id=obj.selected,vol=obj.roots;
    $("rootSummary").hidden=!visible;
    if(!visible) return;
    const part=vol?.parts[id];
    const describe=item=>{
      const total=item.centers.length-1;
      const estimated=item.roots?.parts.filter(Boolean).length||0;
      return (item.sign===1?"Upper":"Lower")+" "+estimated+"/"+total+" linked"+
        (item.ai?.excluded?" · "+item.ai.excluded+" AI labels excluded":"");
    };
    const items=other?[obj,other]:[obj];
    const flags=items.some(item=>!item.roots || item.roots.parts.slice(1).some(p=>!p || p.warning));
    $("rootSummary").classList.toggle("warn",flags || items.some(item=>item.ai?.excluded));
    $("rootCounts").textContent=items.map(describe).join(" · ")+(flags?" · Check flagged regions (!)":"");
    let text=(obj.ai?"AI region ":"Region ")+id+" · ";
    if(!vol) text+=obj.rootError||"No root estimate.";
    else if(!obj.centers[id]) text+="No crown match. Check registration and the crown labels.";
    else if(!part) text+="Crown only. No root linked.";
    else if(part.warning) text+=part.warning;
    else if(review) text+="Compare each colored mask with the CBCT.";
    else {
      const pose=ToothLab.pose(obj.centers[id],obj.moves[id],progress);
      const displacement=p=>pose?CBCT.norm(CBCT.sub(pose.transform(p),p)):0;
      text+="Crown center "+displacement(obj.centers[id]).toFixed(2)+" mm · Deepest labeled point "+displacement(part.tip).toFixed(2)+" mm";
    }
    $("rootMotion").textContent=text;
    if(!review || !vol) return;
    $("rootUndo").disabled=!vol.history.length;
    $("nearCrown").disabled=layer()===0;
    $("nearTip").disabled=layer()===vol.d-1;
    $("excludeRoot").disabled=!part;
    $("rootDepth").textContent=Math.abs(vol.z(layer())).toFixed(2)+" mm";
    $("rootWarning").classList.toggle("warn",!part||!!part.warning);
    $("rootWarning").textContent=(!part||part.warning)?text:
      (obj.ai?"AI region ":"Region ")+id+" is highlighted in teal. Check the slice labels before using the comparison.";
  }
  function draw(ctx,w,h,ratio) {
    const obj=get(),vol=obj.roots;
    if(!vol) return;
    const {plane,values,labels,step}=vol,k=layer(),at=k*plane;
    const id=obj.selected,c=obj.centers[id],close=focus() && c;
    const span=Math.ceil(22/step);
    const nx=close?Math.min(span,vol.w):vol.w,ny=close?Math.min(span,vol.h):vol.h;
    const i0=close?ToothLab.clamp(Math.floor((c[0]-vol.x(0))/step-nx/2),0,vol.w-nx):0;
    const j0=close?ToothLab.clamp(Math.floor((c[1]-vol.y(0))/step-ny/2),0,vol.h-ny):0;
    const scale=Math.min((w-16*ratio)/nx,(h-88*ratio)/ny);
    if(scale<=0) return;
    const left=(w-scale*nx)/2,top=(h-scale*ny)/2+8*ratio;
    layout={left,top,scale,nx,ny,i0,j0,k,vol};
    buffer.width=nx;buffer.height=ny;
    const b=buffer.getContext("2d"),image=b.createImageData(nx,ny);
    const overlay=$("rootOverlay").checked;
    const level=$("level").valueAsNumber,width=Math.max(1,$("width").valueAsNumber);
    for(let j=0;j<ny;j++) for(let i=0;i<nx;i++) {
      const p=at+(j0+j)*vol.w+i0+i,offset=4*(j*nx+i);
      const gray=ToothLab.clamp(255*((values[p]-level)/width+.5),0,255);
      const label=stroke?.get(p)??labels[p];
      const tint=label===id?[39,245,216]:color(label);
      const border=label && [1,-1,vol.w,-vol.w].some(d=>labels[p+d]!==label);
      const mix=overlay && label?(border ? .94 : label===id ? .58 : .28):0;
      for(let channel=0;channel<3;channel++) image.data[offset+channel]=gray*(1-mix)+tint[channel]*mix;
      image.data[offset+3]=255;
    }
    b.putImageData(image,0,0);
    ctx.imageSmoothingEnabled=!close;
    ctx.drawImage(buffer,left,top,scale*nx,scale*ny);
    ctx.font="500 "+Math.round(12*ratio)+"px Segoe UI, sans-serif";
    ctx.textAlign="center";ctx.fillStyle="#bfd4ea";
    ctx.fillText("Slice "+(vol.layers[k]+1)+" · "+Math.abs(vol.z(k)).toFixed(2)+" mm from bite",w/2,h-13*ratio,w-10);
    if(w>240*ratio) {
      ctx.fillText("R",left+11*ratio,top+17*ratio);
      ctx.fillText("L",w-left-11*ratio,top+17*ratio);
    }
  }
  function position(e) {
    const {left,top,scale,nx,ny,i0,j0}=layout;
    const x=(e.offsetX*canvas.width/canvas.clientWidth-left)/scale,y=(e.offsetY*canvas.height/canvas.clientHeight-top)/scale;
    return x>=0 && y>=0 && x<nx && y<ny?[Math.floor(x)+i0,Math.floor(y)+j0]:null;
  }
  function paint(e) {
    const p=position(e);
    if(!p) {last=null;return;}
    const {vol,k}=layout;
    const r=$("rootSize").valueAsNumber/(2*vol.step),id=$("rootTool").value==="erase"?0:get().selected;
    const start=last||p,n=Math.max(1,Math.ceil(Math.hypot(p[0]-start[0],p[1]-start[1])));
    for(let a=1;a<=n;a++) {
      const [x,y]=p.map((v,i)=>Math.round(start[i]+(v-start[i])*a/n));
      for(let j=Math.max(0,Math.ceil(y-r));j<=Math.min(vol.h-1,y+r);j++)
        for(let i=Math.max(0,Math.ceil(x-r));i<=Math.min(vol.w-1,x+r);i++) {
          if((x-i)**2+(y-j)**2<=r*r) stroke.set(k*vol.plane+j*vol.w+i,id);
        }
    }
    last=p;redraw();
  }
  function start(e) {
    if(!layout || layout.vol!==get()?.roots || stroke) return;
    const p=position(e);
    if(!p) return;
    const {vol,k}=layout;
    if($("rootTool").value==="pick") {
      const id=vol.labels[k*vol.plane+p[1]*vol.w+p[0]];
      if(id) select(id);
      return;
    }
    if(!vol.centers[get().selected] && $("rootTool").value==="add") return;
    stroke=new Map();last=null;canvas.setPointerCapture(e.pointerId);
    $("rootOverlay").checked=true;paint(e);
  }
  function end(commit) {
    if(!stroke) return;
    if(commit && layout?.vol===get()?.roots) {
      RootLab.change(layout.vol,stroke);
      regionUI();
    }
    stroke=last=null;redraw();
  }
  function step(delta) {
    if(!stroke) {$("rootLayer").value=layer()+delta;redraw();}
  }
  $("rootSize").oninput=()=>$("rootSizeText").textContent=$("rootSize").value+" mm";
  $("rootOverlay").onchange=redraw;
  $("rootLayer").oninput=()=>{end(false);redraw();};
  $("nearCrown").onclick=()=>step(-1);
  $("nearTip").onclick=()=>step(1);
  $("rootUndo").onclick=()=>{RootLab.undo(get().roots);regionUI();redraw();};
  $("excludeRoot").onclick=()=>{
    const {roots,selected}=get(),changes=new Map();
    roots.labels.forEach((id,i)=>{if(id===selected) changes.set(i,0);});
    RootLab.change(roots,changes);regionUI();redraw();
  };
  function segment(auto) {
    const vol=get().roots;
    if(!auto && !Number.isFinite($("rootCut").valueAsNumber)) return;
    RootLab.estimate(vol,auto?vol.suggested:$("rootCut").valueAsNumber);
    reset();regionUI();redraw();
  }
  $("runRoots").onclick=()=>segment(false);
  $("autoRoots").onclick=()=>segment(true);
  return {draw,summary,reset,start,step,move:e=>{if(stroke) paint(e);},end};
}
