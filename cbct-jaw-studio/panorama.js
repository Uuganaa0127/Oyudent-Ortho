"use strict";
function createPanorama() {
  let grid,initial,points,path,focus=0,active=false,handle=-1,handles=[],panoRect,stripRects=[];
  const source=document.createElement("canvas");
  let cached=null,version=0,scheduled;
  const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
  function initialize(geometry,detected) {
    grid=geometry;
    initial=detected.points;
    handle=-1;
    reset();
  }
  function reset() {
    points=initial.map(p=>p.slice());
    rebuild(.5);
  }
  function rebuild(fraction) {
    path=dentalPath(points,Math.max(.16,Math.min(...grid.pitch.slice(0,2))*.7));
    focus=Math.round((path.length-1)*fraction);
    $("position").max=path.length-1;
    version++;
  }
  function mode(on) {
    if(comparing) setComparison(false);
    if(on && alignment) closeAlignment();
    expand(null);
    active=on;
    $("workspace").classList.toggle("panoramic",on);
    $("surfaceControls").hidden=on;
    $("standard").setAttribute("aria-pressed",!on);
    $("panoramic").setAttribute("aria-pressed",on);
    for(const id of ["panel1","panel2","panel3"]) $(id).hidden=on;
    for(const id of ["sections","panoPanel","curveControls"]) $(id).hidden=!on;
    if(on) {
      mpr.selectTool("locate");
      openTab("display");
      mpr.reset();
    }
    $("sliceHint").textContent=on?"Sections run from outside to inside. Editing the arch resets automatic jaw movements.":sliceHint;
    drawSlice();
    drawScene();
  }
  function getSections() {
    const delta=$("interval").valueAsNumber;
    const total=path.at(-1).distance;
    return [-2,-1,0,1,2].map(i=>{
      const distance=path[focus].distance+i*delta;
      if(distance<0 || distance>total || total===0) return null;
      const index=clamp(Math.round(distance/total*(path.length-1)),0,path.length-1);
      return {index,...path[index]};
    });
  }
  function axial(ctx,project) {
    if(!active || !grid) return;
    const xy=(x,y)=>project(grid.voxel(x,y,0));
    handles=points.map(p=>xy(...p));
    ctx.save();
    ctx.strokeStyle="#ffcf70";
    ctx.lineWidth=2;
    ctx.beginPath();
    for(const p of path) ctx.lineTo(...xy(p.x,p.y));
    ctx.stroke();
    getSections().forEach((p,i)=>{
      if(!p) return;
      ctx.strokeStyle=i===2?"#68ffe0":"#93bfff";
      ctx.lineWidth=i===2?2:1;
      ctx.beginPath();
      ctx.moveTo(...xy(p.x-12*p.nx,p.y-12*p.ny));
      ctx.lineTo(...xy(p.x+12*p.nx,p.y+12*p.ny));
      ctx.stroke();
    });
    for(const [x,y] of handles) {
      ctx.beginPath();ctx.arc(x,y,4.5,0,Math.PI*2);
      ctx.fillStyle="#ffd27b";ctx.fill();
      ctx.strokeStyle="#5f4216";ctx.stroke();
    }
    ctx.restore();
  }
  function startHandle(e) {
    if(!active || e.shiftKey) return false;
    handle=handles.findIndex(([x,y])=>Math.hypot(x-e.offsetX,y-e.offsetY)<11);
    return handle>=0;
  }
  function dragHandle(q) {
    if(handle<0) return false;
    if(q) {
      points[handle]=grid.local(q).slice(0,2);
      rebuild(focus/(path.length-1));
      drawSlice();
    }
    return true;
  }
  function release() {
    if(handle<0) return;
    handle=-1;
    curveChanged();
    drawSlice();
  }
  function select(index,z,offset=0) {
    focus=clamp(index,0,path.length-1);
    const p=path[focus];
    const height=z??grid.local(mpr.cursor())[2];
    mpr.locate(grid.voxel(p.x+offset*p.nx,p.y+offset*p.ny,height));
  }
  function nearest(q) {
    if(!active) return;
    const [x,y]=grid.local(q);
    let best=Infinity;
    path.forEach((p,i)=>{
      const dist=(p.x-x)**2+(p.y-y)**2;
      if(dist<best) {best=dist;focus=i;}
    });
  }
  function canvasView(id) {
    const canvas=$(id),w=canvas.clientWidth,h=canvas.clientHeight;
    if(!w || !h) return null;
    const ratio=Math.min(window.devicePixelRatio||1,2);
    canvas.width=Math.round(w*ratio);canvas.height=Math.round(h*ratio);
    const ctx=canvas.getContext("2d");
    ctx.scale(ratio,ratio);
    ctx.font="600 12px Segoe UI, sans-serif";
    ctx.textAlign="center";ctx.fillStyle="#e5edf7";
    return {ctx,w,h};
  }
  function makeImage(canvas,columns,getValue) {
    const rows=grid.sizes[2];
    canvas.width=columns;canvas.height=rows;
    const ctx=canvas.getContext("2d"),image=ctx.createImageData(columns,rows);
    const invert=(volume.photo==="MONOCHROME1")!==$("invert").checked;
    const level=$("level").valueAsNumber,scale=(invert?-255:255)/$("width").valueAsNumber;
    for(let x=0;x<columns;x++) for(let k=0;k<rows;k++) {
      const n=((rows-1-k)*columns+x)*4;
      const gray=127.5+(getValue(x,k)-level)*scale;
      image.data[n]=image.data[n+1]=image.data[n+2]=gray;
      image.data[n+3]=255;
    }
    ctx.putImageData(image,0,0);
  }
  function panorama(z,sections) {
    const panel=canvasView("pano");
    if(!panel) return;
    const {ctx,w,h}=panel;
    const slab=$("slab").valueAsNumber,max=$("projection").value==="max";
    const key=[version,slab,max,$("width").value,$("level").value,$("invert").checked,handle>=0].join("/");
    const length=path.at(-1).distance;
    if(cached!==key) {
      const count=handle>=0?1:Math.min(61,1+2*Math.ceil(slab/Math.max(.7,2*Math.min(...grid.pitch.slice(0,2)))));
      makeImage(source,path.length,(x,k)=>{
        const p=path[x];
        let value=max?-Infinity:0,valid=0;
        for(let j=0;j<count;j++) {
          const offset=count===1?0:slab*(j/(count-1)-.5);
          const intensity=grid.sample(p.x+offset*p.nx,p.y+offset*p.ny,k);
          if(!Number.isFinite(intensity)) continue;
          value=max?Math.max(value,intensity):value+intensity;
          valid++;
        }
        return valid?(max?value:value/valid):NaN;
      });
      cached=key;
    }
    const height=grid.sizes[2]*grid.pitch[2];
    const scale=Math.min(w/Math.max(length,.1),h/height);
    const sw=Math.max(.1,length)*scale,sh=height*scale,l=(w-sw)/2,t=(h-sh)/2;
    panoRect={l,t,sw,sh};
    ctx.drawImage(source,l,t,sw,sh);
    sections.forEach((p,i)=>{
      if(!p) return;
      ctx.fillStyle=i===2?"#64f8d8":"#91adff99";
      ctx.fillRect(l+(p.index+.5)/path.length*sw,t,i===2?2:1,sh);
    });
    ctx.fillStyle="#ffcc81";
    ctx.fillRect(l,t+sh-(z+grid.pitch[2]/2)*scale,sw,1);
    ctx.fillText("R",l+12,t+16);
    ctx.fillText("L",l+sw-12,t+16);
  }
  function crossSections(z,sections) {
    const panel=canvasView("strip");
    if(!panel) return;
    const {ctx,w,h}=panel,cell=w/5,sectionWidth=36;
    const totalHeight=grid.pitch[2]*grid.sizes[2];
    const scale=Math.max(.1,Math.min((cell-6)/sectionWidth,(h-27)/totalHeight));
    const sw=sectionWidth*scale,sh=totalHeight*scale,t=(h+22-sh)/2;
    const columns=clamp(Math.ceil(sectionWidth/Math.min(...grid.pitch.slice(0,2)))+1,100,420);
    const canvas=document.createElement("canvas");
    stripRects=[];
    sections.forEach((p,i)=>{
      const cx=cell*(i+.5),l=cx-sw/2;
      ctx.strokeStyle=i===2?"#60e2cb":"#263449";
      ctx.strokeRect(i*cell+.5,.5,cell-1,h-1);
      if(!p) return;
      makeImage(canvas,columns,(x,k)=>{
        const delta=((x+.5)/columns-.5)*sectionWidth;
        return grid.sample(p.x+delta*p.nx,p.y+delta*p.ny,k);
      });
      ctx.drawImage(canvas,l,t,sw,sh);
      stripRects.push({l,t,sw,sh,index:p.index});
      ctx.fillStyle=i===2?"#60e2cb":"#abc5ff";
      ctx.fillText(p.distance.toFixed(1)+" mm",cx,16);
      ctx.fillStyle="#ffcc8199";ctx.fillRect(l,t+sh-(z+grid.pitch[2]/2)*scale,sw,1);
      ctx.fillStyle="#60e2cb80";ctx.fillRect(cx,t,1,sh);
    });
  }
  function draw(q) {
    if(!active || !grid) return;
    const z=grid.local(q)[2],sections=getSections();
    $("position").value=focus;
    $("slabValue").textContent=$("slab").value+" mm";
    $("intervalValue").textContent=$("interval").value+" mm";
    $("sectionInfo").textContent=$("interval").value+" mm apart · 36 mm wide";
    $("panoLength").textContent=path[focus].distance.toFixed(1)+" / "+path.at(-1).distance.toFixed(1)+" mm";
    cancelAnimationFrame(scheduled);
    scheduled=requestAnimationFrame(()=>{if(active){panorama(z,sections);crossSections(z,sections);}});
  }
  function pick(e,rect,section) {
    if(!rect) return;
    const x=(e.offsetX-rect.l)/rect.sw,y=(e.offsetY-rect.t)/rect.sh;
    if(x<0 || x>1 || y<0 || y>1) return;
    const z=((1-y)*grid.sizes[2]-.5)*grid.pitch[2];
    select(section?rect.index:Math.floor(x*path.length),z,section?(x-.5)*36:0);
  }
  $("pano").onclick=e=>pick(e,panoRect,false);
  $("strip").onclick=e=>stripRects.forEach(rect=>pick(e,rect,true));
  for(const id of ["pano","strip"]) $(id).addEventListener("wheel",e=>{
    e.preventDefault();
    const delta=Math.max(1,Math.round($("interval").valueAsNumber/(path[1].distance||1)));
    select(focus+Math.sign(e.deltaY)*delta);
  },{passive:false});
  $("position").oninput=()=>select($("position").valueAsNumber);
  $("slab").oninput=$("projection").onchange=$("interval").oninput=()=>drawSlice();
  $("restoreArch").onclick=()=>{reset();curveChanged();drawSlice();};
  $("standard").onclick=()=>mode(false);
  $("panoramic").onclick=()=>mode(true);
  return {initialize,mode,axial,startHandle,dragHandle,release,nearest,draw,path:()=>path,active:()=>active};
}
