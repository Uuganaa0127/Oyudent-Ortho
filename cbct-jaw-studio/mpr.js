"use strict";
function createMPR() {
  const colors=["#91adff","#f1bb69","#63ddcc"];
  const panes=[0,1,2].map(i=>({
    id:i,canvas:$("slice"+i),slider:$("index"+i),source:document.createElement("canvas")
  }));
  let cursor,spacing,tool="locate",magnification=1,ruler=[],limits,windowRange;
  function layout(basis) {
    // Map patient X,Y,Z to distinct acquisition axes. Retain the actual obliquity.
    const options=[[0,1,2],[0,2,1],[1,0,2],[1,2,0],[2,0,1],[2,1,0]];
    const score=axes=>axes.reduce((sum,a,i)=>sum+Math.abs(basis[a][i])/norm(basis[a]),0);
    const axes=options.sort((a,b)=>score(b)-score(a))[0];
    const signs=axes.map((axis,i)=>Math.sign(basis[axis][i])||1);
    initializeDental(axes,signs,windowRange);
    const names=["Axial","Coronal","Sagittal"];
    const abbr=["RL","AP","IS"];
    const direction=(axis,sign)=>[0,1,2].filter(k=>Math.abs(basis[axis][k])/spacing[axis]>.1)
      .sort((a,b)=>Math.abs(basis[axis][b])-Math.abs(basis[axis][a]))
      .map(k=>abbr[k][basis[axis][k]*sign>0?1:0]).join("");
    panes.forEach((pane,i)=>{
      const [u,v,n]=[[0,1,2],[0,2,1],[1,2,0]][i];
      const sx=signs[u],sy=signs[v]*(v===2?-1:1);
      const oblique=Math.abs(basis[axes[n]][n])/spacing[axes[n]]<.9999;
      Object.assign(pane,{u:axes[u],v:axes[v],axis:axes[n],sx,sy,
        xColor:colors[u],yColor:colors[v],pan:[0,0],cache:null,
        labels:[direction(axes[u],-sx),direction(axes[u],sx),direction(axes[v],-sy),direction(axes[v],sy)]});
      $("panel"+i).querySelector("h2").textContent=names[i]+(oblique?" · oblique":"");
      pane.slider.max=volume.dims[pane.axis]-1;
    });
  }
  function preset() {
    const [low,high]=$("preset").value==="full"?limits:windowRange;
    const range=high-low;
    const bone=$("preset").value==="bone";
    $("width").value=range*(bone?.52:1);
    $("level").value=low+range*(bone?.75:.5);
    draw();
  }
  function initialize(low,high,auto,initial) {
    cursor=initial || volume.dims.map(n=>Math.floor(n/2));
    spacing=volume.basis.map(norm);
    limits=[low,high];
    windowRange=auto;
    layout(volume.basis);
    magnification=1;
    ruler=[];
    selectTool("locate");
    $("invert").checked=false;
    $("cross").checked=true;
    const range=high-low;
    for(const [key,min,max] of [["width",range/4096,range*2],["level",low,high]]) {
      Object.assign($(key),{min,max,step:range/4096});
    }
    $("preset").value="auto";
    preset();
  }
  function raster(p) {
    const {axis,u,v,sx,sy,source}=p;
    const index=cursor[axis],width=$("width").valueAsNumber,level=$("level").valueAsNumber;
    const invert=(volume.photo==="MONOCHROME1")!==$("invert").checked;
    const overlay=!$("jaw").hidden && $("maskVisible").checked && jawMask;
    const key=[index,width,level,invert,overlay?maskVersion:0].join("/");
    if(key===p.cache) return;
    const [w,h]=volume.dims,stride=[1,w,w*h];
    const cols=source.width=volume.dims[u],rows=source.height=volume.dims[v];
    const ctx=source.getContext("2d"),frame=ctx.createImageData(cols,rows);
    const scale=(invert?-255:255)/width;
    const base=index*stride[axis]+(sx<0?cols-1:0)*stride[u];
    let dest=0;
    for(let y=0;y<rows;y++) {
      let offset=base+(sy>0?y:rows-1-y)*stride[v];
      for(let x=0;x<cols;x++,offset+=sx*stride[u]) {
        const value=127.5+(volume.data[offset]-level)*scale;
        let label=0;
        if(overlay && volume.data[offset]>=$("threshold").valueAsNumber) {
          const point=[];
          point[axis]=index;
          point[u]=sx>0?x:cols-1-x;
          point[v]=sy>0?y:rows-1-y;
          label=maskAt(point);
        }
        const gray=label?Math.min(255,Math.max(0,value))*.55:value;
        frame.data[dest++]=gray+(label===1?35:label===2?90:0);
        frame.data[dest++]=gray+(label===1?103:label===2?62:0);
        frame.data[dest++]=gray+(label===1?90:label===2?115:0);
        frame.data[dest++]=255;
      }
    }
    ctx.putImageData(frame,0,0);
    p.cache=key;
  }
  function render(p) {
    const {canvas,axis,u,v,sx,sy,pan,labels}=p;
    const w=canvas.clientWidth,h=canvas.clientHeight;
    if(!w || !h) return;
    const ratio=Math.min(3,window.devicePixelRatio||1);
    canvas.width=Math.round(w*ratio);
    canvas.height=Math.round(h*ratio);
    raster(p);
    const ctx=canvas.getContext("2d");
    ctx.scale(ratio,ratio);
    const sizeX=volume.dims[u]*spacing[u],sizeY=volume.dims[v]*spacing[v];
    const scale=magnification*Math.min(w/sizeX,h/sizeY);
    p.scale=scale;
    const dx=spacing[u]*scale*sx,dy=spacing[v]*scale*sy;
    const cx=w/2+pan[0],cy=h/2+pan[1];
    const ox=cx-(volume.dims[u]-1)*dx/2,oy=cy-(volume.dims[v]-1)*dy/2;
    const project=q=>[ox+q[u]*dx,oy+q[v]*dy];
    p.pick=(x,y)=>{
      const q=[...cursor];
      q[u]=Math.round((x-ox)/dx);
      q[v]=Math.round((y-oy)/dy);
      return q.every((n,i)=>n>=0 && n<volume.dims[i])?q:null;
    };
    ctx.imageSmoothingEnabled=true;
    ctx.imageSmoothingQuality="high";
    ctx.drawImage(p.source,cx-sizeX*scale/2,cy-sizeY*scale/2,sizeX*scale,sizeY*scale);
    function line(a,b,color) {
      ctx.strokeStyle=color;
      ctx.beginPath();
      ctx.moveTo(...a);
      ctx.lineTo(...b);
      ctx.stroke();
    }
    const at=cursor[axis];
    const [x,y]=project(cursor);
    if($("cross").checked) {
      ctx.globalAlpha=.79;
      line([x,0],[x,y-5],p.xColor);
      line([x,y+5],[x,h],p.xColor);
      line([0,y],[x-5,y],p.yColor);
      line([x+5,y],[w,y],p.yColor);
      ctx.globalAlpha=1;
    }
    if(p.id===0) panorama.axial(ctx,project);
    if(!jawMask && regionApplied && at>=bounds[0][axis] && at<=bounds[1][axis] && !$("jaw").hidden) {
      const [x1,y1]=project(bounds[0]),[x2,y2]=project(bounds[1]);
      ctx.strokeStyle="#60e2cb";
      ctx.setLineDash([5,3]);
      ctx.strokeRect(x1-dx/2,y1-dy/2,x2-x1+dx,y2-y1+dy);
      ctx.setLineDash([]);
    }
    function dot(point) {
      ctx.fillStyle="#ffd08a";
      ctx.beginPath();
      ctx.arc(...project(point),4,0,2*Math.PI);
      ctx.fill();
    }
    if(landmark && landmark[axis]===at) dot(landmark);
    if(alignment) alignment.target.forEach((q,i)=>{if(q[axis]===at) mark(ctx,...project(q),i,9);});
    const visible=ruler.filter(q=>q[axis]===at);
    if(visible.length===2) {
      ctx.lineWidth=2;
      line(project(visible[0]),project(visible[1]),"#ffce79");
    }
    visible.forEach(dot);
    ctx.font="600 12px Segoe UI, sans-serif";
    ctx.textAlign="center";
    ctx.textBaseline="middle";
    ctx.shadowColor="black";
    ctx.shadowBlur=4;
    ctx.fillStyle="#e5edf7";
    [[18,h/2],[w-18,h/2],[w/2,13],[w/2,h-13]].forEach((xy,i)=>ctx.fillText(labels[i],...xy));
    const mm=[.1,.2,.5,1,2,5,10,20,50,100].filter(n=>n*scale<w*.23).pop();
    if(mm) {
      ctx.lineWidth=1.5;
      line([12,h-12],[12+mm*scale,h-12],"#dbe5ee");
      ctx.textAlign="left";
      ctx.fillText(mm+" mm",12,h-24);
    }
    p.slider.value=at;
    $("count"+p.id).textContent=(at+1)+" / "+volume.dims[axis];
  }
  function draw() {
    if(!cursor) return;
    panes.forEach(render);
    panorama.draw(cursor);
    $("widthValue").textContent=Number($("width").valueAsNumber.toFixed(2));
    $("levelValue").textContent=Number($("level").valueAsNumber.toFixed(2));
    $("magnification").textContent=Math.round(magnification*100)+"%";
    const [x,y,z]=cursor,[w,h]=volume.dims;
    $("coordinates").textContent="Voxel "+cursor.join(" · ")+"   |   Value "+Number(volume.data[(z*h+y)*w+x].toFixed(2));
    $("clearMeasure").hidden=!ruler.length;
    $("measurement").textContent=ruler.length===2 ?
      norm(sub(world(volume,ruler[0]),world(volume,ruler[1]))).toFixed(2)+" mm" :
      ruler.length?"Select second point":"";
  }
  function selectTool(name) {
    tool=name;
    $("paint").setAttribute("aria-pressed",name==="brush");
    $("brushSettings").hidden=name!=="brush";
    for(const pane of panes) if(pane.ring) pane.ring.hidden=true;
    document.body.classList.toggle("pan",tool==="pan");
    for(const button of document.querySelectorAll("[data-tool]")) button.setAttribute("aria-pressed",button.dataset.tool===tool);
  }
  function zoomBy(factor,pane,x,y) {
    const next=Math.max(.5,Math.min(10,magnification*factor));
    panes.forEach(p=>{
      const focus=p===pane?[x-p.canvas.clientWidth/2,y-p.canvas.clientHeight/2]:[0,0];
      p.pan=p.pan.map((v,i)=>focus[i]+(v-focus[i])*next/magnification);
    });
    magnification=next;
    draw();
  }
  function reset() {
    magnification=1;
    panes.forEach(p=>p.pan=[0,0]);
    draw();
  }
  for(const p of panes) {
    const {canvas,slider}=p;
    const ring=p.ring=document.createElement("span");
    ring.className="brushCursor";
    ring.hidden=true;
    canvas.parentElement.append(ring);
    canvas.onpointerleave=()=>ring.hidden=true;
    slider.oninput=()=>{cursor[p.axis]=slider.valueAsNumber;draw();};
    canvas.addEventListener("wheel",e=>{
      e.preventDefault();
      if(corrections.painting) return;
      if(e.ctrlKey || e.metaKey) zoomBy(Math.exp(-e.deltaY*.002),p,e.offsetX,e.offsetY);
      else {
        cursor[p.axis]=Math.max(0,Math.min(volume.dims[p.axis]-1,cursor[p.axis]+Math.sign(e.deltaY)));
        draw();
      }
    },{passive:false});
    let start;
    canvas.onpointerdown=e=>{
      if(corrections.painting || e.button!==0) return;
      canvas.setPointerCapture(e.pointerId);
      if(p.id===0 && tool==="locate" && panorama.startHandle(e)) return;
      start=[e.clientX,e.clientY,...p.pan];
      if(tool==="pan" || e.shiftKey) return;
      const q=p.pick(e.offsetX,e.offsetY);
      if(!q) return;
      if(tool==="brush") {
        corrections.begin(p.axis,$("brush").valueAsNumber/2,$("sphere").checked,paintLabel);
        corrections.paint(q);
        maskVersion++;
        draw();
        return;
      }
      cursor=q;
      panorama.nearest(q);
      if(alignment) pickTarget(q.slice());
      else if(tool==="measure") {
        if(ruler.length===2) ruler=[];
        ruler.push(q.slice());
      } else if(tool==="landmark") {
        if(!regionApplied || !within(q)) status("Select a landmark inside the selected jaw region.",true);
        else {
          landmark=q.slice();
          status("");
          drawScene();
        }
      }
      draw();
    };
    canvas.onpointermove=e=>{
      if(tool==="brush" && !e.shiftKey) {
        ring.hidden=false;
        ring.style.width=ring.style.height=p.scale*$("brush").valueAsNumber+"px";
        ring.style.left=e.offsetX+"px";
        ring.style.top=e.offsetY+"px";
        ring.style.borderColor=["#ffe2ba","#72f6d9","#d8afff"][paintLabel]||"#fff";
        if(start && corrections.painting && canvas.hasPointerCapture(e.pointerId)) {
          corrections.paint(p.pick(e.offsetX,e.offsetY));
          maskVersion++;
          draw();
        }
        return;
      }
      if(p.id===0 && panorama.active() && p.pick && panorama.dragHandle(p.pick(e.offsetX,e.offsetY))) return;
      if(!start) return;
      if(tool==="pan" || e.shiftKey) {
        p.pan=[start[2]+e.clientX-start[0],start[3]+e.clientY-start[1]];
        render(p);
      } else if(tool==="locate" && !alignment) {
        const q=p.pick(e.offsetX,e.offsetY);
        if(q) {cursor=q;panorama.nearest(q);draw();}
      }
    };
    canvas.onlostpointercapture=()=>{
      if(start && corrections.finish()) refreshCorrections();
      start=null;
      if(p.id===0) panorama.release();
    };
  }
  $("preset").onchange=preset;
  for(const key of ["width","level"]) $(key).oninput=()=>{$("preset").value="custom";draw();};
  $("cross").onchange=$("invert").onchange=draw;
  $("in").onclick=()=>zoomBy(1.25);
  $("out").onclick=()=>zoomBy(.8);
  $("clearMeasure").onclick=()=>{ruler=[];draw();};
  for(const btn of document.querySelectorAll("[data-tool]")) btn.onclick=()=>selectTool(btn.dataset.tool);
  function locate(q) {
    cursor=q.map((v,i)=>Math.max(0,Math.min(volume.dims[i]-1,Math.round(v))));
    draw();
  }
  return {initialize,draw,reset,selectTool,locate,cursor:()=>cursor.slice(),editing:()=>tool==="brush"};
}
