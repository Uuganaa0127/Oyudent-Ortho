"use strict";
(()=>{
  const dialog=$("patient"),stage=$("stage");
  const canvases=[$("teachingBefore"),$("teachingAfter")];
  const camera={angles:[0,0],zoom:1};
  let lesson="align",wearing=true,top=false,models,request,animation,drag;
  let cache=[null,null];
  const records=[null,null],requests=[0,0];
  let offsets=[0,0],retaining=false;
  const lessons={
    guard:{
      title:"How a night guard protects the teeth",
      text:"A guard sits between the upper and lower teeth. The teal layer helps protect the biting surfaces during grinding or clenching.",
      note:"The gap illustrates the guard in place. Removing it returns this model to its original bite. The hinge is simplified.",
      left:"Without guard",right:"Guard in place",slider:"Jaw opening"
    },
    align:{
      title:"After orthodontic treatment",
      text:"In this example, the lower front teeth line up more evenly. A retainer helps hold them in their new positions after braces or aligners.",
      note:"Illustration only. The slider shows example tooth positions. It cannot predict your treatment time or result.",
      left:"Before treatment",right:"After treatment · example",slider:"Alignment progress"
    },
    records:{
      title:"Compare scans taken before and after treatment",
      text:"Open two scans of the same patient's upper or lower arch in millimetres. Turn off linked rotation to adjust each view separately.",
      note:"Each scan is centered independently at the same scale. The scans are unregistered. Use this comparison for visual review only.",
      left:"Before treatment",right:"After treatment",slider:""
    },
    study:{
      title:"Your scan and the simulated movement",
      text:"The left view keeps the original bite. The right uses the movements entered in the viewer. Each aligned oral scan follows its jaw.",
      note:"This is a geometric simulation. It cannot predict tooth movement, healing, muscle response or the final bite.",
      left:"Original position",right:"Simulated position",slider:"Movement preview"
    }
  };
  function drawModel(canvas,right,fraction) {
    const ctx=canvas.getContext("2d");
    const ratio=Math.min(1.6,1150/Math.max(canvas.clientWidth,canvas.clientHeight));
    const w=Math.round(canvas.clientWidth*ratio),h=Math.round(canvas.clientHeight*ratio);
    if(!w || !h) return;
    if(canvas.width!==w || canvas.height!==h) {canvas.width=w;canvas.height=h;}
    const [yaw,pitch]=camera.angles;
    const cy=Math.cos(yaw),sy=Math.sin(yaw),cp=Math.cos(pitch),sp=Math.sin(pitch);
    const scale=camera.zoom*Math.min(w/87,h/(top?64:55));
    const frame=ctx.createImageData(w,h),depth=new Float32Array(w*h).fill(Infinity);
    function project([x,y,z]) {
      const row=y+17,vertical=z+(top?5:lesson==="guard"?3:opening*.42),d=sy*x+cy*row;
      return [w*.5+(cy*x-sy*row)*scale,h*.54-(cp*vertical-sp*d)*scale,cp*d+sp*vertical];
    }
    function lighting([x,y,z],d) {
      const side=cy*x-sy*y,row=sy*x+cy*y;
      const up=cp*z-sp*row,front=-cp*row-sp*z;
      const diffuse=Math.max(0,.8*front+.54*up-.26*side);
      return Math.min(1.12,.39+.53*diffuse+.19*Math.pow(diffuse,20)-d*.003);
    }
    function paint(shape,pose=null) {
      Surface.raster(shape,frame,depth,project,[pose],lighting);
    }
    const guard=lesson==="guard" && right && wearing;
    const opening=lesson==="guard"?fraction*11:top?0:$("biteOpening").valueAsNumber*.11;
    const hinge=Teaching.hinge(opening+(guard?2.3:lesson==="guard"?-.35:0));
    if(!top) {
      paint(models.upper.base);
      for(const crown of models.upper.crowns) paint(crown);
    }
    paint(models.lower.base,hinge);
    models.lower.crowns.forEach((crown,i)=>{
      const tooth=models.lower.teeth[i];
      const pose=lesson==="align"?Teaching.compose(Teaching.toothPose(tooth,i,right?fraction:0),hinge):hinge;
      paint(crown,pose);
    });
    if(guard || (right && lesson==="align" && retaining && fraction===1)) {
      const overlay=ctx.createImageData(w,h);
      const front=new Float32Array(w*h).fill(Infinity);
      const shells=guard?[models.guard]:models.retainer;
      for(const shell of shells) Surface.raster(shell,overlay,front,project,[guard?null:hinge],lighting);
      for(let i=0;i<front.length;i++) {
        if(front[i]===Infinity || front[i]>depth[i]) continue;
        const offset=i*4;
        const mix=frame.data[offset+3] ? (guard ? .72 : .46) : 1;
        for(let j=offset;j<offset+3;j++) frame.data[j]=frame.data[j]*(1-mix)+overlay.data[j]*mix;
        frame.data[offset+3]=234;
      }
    }
    ctx.putImageData(frame,0,0);
  }
  function drawRecords() {
    const extent=Math.max(...records.map(scan=>scan?.extent||1));
    canvases.forEach((canvas,i)=>{
      const ctx=canvas.getContext("2d"),scan=records[i];
      const w=canvas.width=Math.round(canvas.clientWidth*1.5);
      const h=canvas.height=Math.round(canvas.clientHeight*1.5);
      if(!scan) {
        ctx.fillStyle="#b5c8db";
        ctx.font="22px Segoe UI, sans-serif";
        ctx.textAlign="center";
        ctx.fillText("Choose a scan",w/2,h/2,w*.9);
        return;
      }
      const yaw=camera.angles[0]+i*offsets[0],pitch=camera.angles[1]+i*offsets[1];
      const cy=Math.cos(yaw),sy=Math.sin(yaw),cp=Math.cos(pitch),sp=Math.sin(pitch);
      const scale=camera.zoom*Math.min(w*1.06,h*1.18)/extent;
      const project=p=>{
        const [x,y,z]=CBCT.sub(p,scan.center),d=sy*x+cy*y;
        return [w/2+scale*(cy*x-sy*y),h*.54-scale*(cp*z-sp*d),cp*d+sp*z];
      };
      if(scan.mesh) {
        const frame=ctx.createImageData(w,h),depth=new Float32Array(w*h).fill(Infinity);
        const light=([x,y,z],d)=>{
          const row=sy*x+cy*y,up=cp*z-sp*row,front=-cp*row-sp*z;
          const intensity=Math.max(0,.82*front+.46*up-.29*(cy*x-sy*y));
          return Math.min(1.1,.34+.59*intensity+.13*intensity**18-.33*d/extent);
        };
        Surface.raster(scan.mesh,frame,depth,project,[null],light);
        ctx.putImageData(frame,0,0);
        return;
      }
      const points=scan.points.map(project);
      points.sort((a,b)=>b[2]-a[2]);
      const r=Math.max(1.5,Math.min(8,scale*extent/250));
      ctx.fillStyle="#fff0d4";
      for(const [x,y,z] of points) {
        ctx.globalAlpha=Math.max(.22,Math.min(1,.66-z/extent));
        ctx.fillRect(x-r,y-r,2*r,2*r);
      }
      ctx.globalAlpha=1;
    });
  }
  function clearRecords() {
    for(const i of [0,1]) {requests[i]++;records[i]=null;}
    offsets=[0,0];
    $("linkRecords").checked=true;
    $("recordStatus").textContent="";
  }
  $("clearRecords").onclick=()=>{clearRecords();redraw();};
  ["beforeFile","afterFile"].forEach((id,i)=>{
    $(id).onchange=async e=>{
      const file=e.target.files[0];
      e.target.value="";
      if(!file) return;
      const request=++requests[i];
      records[i]=null;
      $("recordStatus").textContent="Reading scan…";
      redraw();
      try {
        if(file.size>100000000) throw Error("Choose a scan under 100 MB.");
        const buffer=await file.arrayBuffer();
        if(request!==requests[i]) return;
        records[i]=Oral.read(buffer,file.name.split(".").pop().toLowerCase(),true);
        $("recordStatus").textContent=records.map((s,j)=>(j?"After":"Before")+" · "+
          (!s?"Empty":s.mesh?"Surface":"Sampled points")).join("   /   ");
        redraw();
      } catch(error) {
        if(request===requests[i]) $("recordStatus").textContent=error.message;
      }
    };
  });
  function render() {
    if(!dialog.open) return;
    const fraction=stage.valueAsNumber/100;
    $("stageValue").textContent=stage.value+"%";
    if(lesson==="records") return drawRecords();
    if(lesson==="align") {
      $("openingValue").textContent=$("biteOpening").value+"%";
      $("lessonNote").textContent=lessons.align.note+(top?"":" Both jaws are shown with a simplified hinge.");
      $("lessonRight").textContent=fraction===1?(retaining?"After · clear retainer":"After treatment · example"):"Alignment in progress";
    }
    if(lesson==="study") {
      const poses=posesAt(fraction);
      const hasMotion=jawStates.slice(1).some((s,id)=>surfaceCenters[id+1] || (!jawMask && boxJaw===id+1)
        ? s.values.every(Number.isFinite) && s.values.some(v=>v!==0):false);
      $("lessonText").textContent=hasMotion?lessons.study.text:
        "Both views show the original position. Set a movement in the Movement tab to compare the two positions.";
      canvases.forEach((canvas,i)=>{
        cache[i]=renderPanel(canvas,canvas.getContext("2d"),cache[i],i?poses:[null,null,null],
          -Infinity,1,$("oralOpacity").valueAsNumber/100,null,null,camera);
      });
    } else {
      if(!models) models={lower:Teaching.arch(true),upper:Teaching.arch(false),guard:Teaching.guard(),retainer:Teaching.retainer()};
      drawModel(canvases[0],false,fraction);
      drawModel(canvases[1],true,fraction);
    }
  }
  function redraw() {
    cancelAnimationFrame(request);
    request=requestAnimationFrame(render);
  }
  function stop() {
    cancelAnimationFrame(animation);
    animation=null;
    $("playLesson").textContent="Play";
  }
  function viewpoint(name) {
    top=name==="arch";
    $("biteControl").hidden=lesson!=="align" || top;
    if(top) $("biteOpening").value=0;
    if(top) camera.angles=[0,-Math.PI/2];
    else if(name==="side") camera.angles=[Math.PI/2,0];
    else if(name==="front") camera.angles=[0,0];
    else camera.angles=lesson==="study"?[-.4,-.21]:[-.23,.04];
    camera.zoom=1;
    offsets=[0,0];
    redraw();
  }
  function select(name) {
    stop();
    lesson=name;
    const entry=lessons[name];
    cache=[null,null];
    wearing=true;
    setRetention(false);
    $("retainer").hidden=name!=="align";
    $("recordTools").hidden=name!=="records";
    $("playTools").hidden=$("stageControl").hidden=name==="records";
    $("wearGuard").hidden=name!=="guard";
    $("wearGuard").textContent="Remove guard";
    $("wearGuard").setAttribute("aria-pressed","true");
    $("lessonTitle").textContent=entry.title;
    $("lessonText").textContent=entry.text;
    $("lessonNote").textContent=entry.note;
    $("lessonLeft").textContent=entry.left;
    $("lessonRight").textContent=entry.right;
    $("stageLabel").textContent=entry.slider;
    $("lessonSource").textContent=name==="study"?($("study").textContent.startsWith("Synthetic")?
      "Synthetic study · Simulated movement":"Imported study · Simulated movement"):"Synthetic model · Patient education";
    if(name==="study" && $("study").textContent.startsWith("Synthetic")) $("lessonTitle").textContent="Demo scan and simulated movement";
    if(name==="records") $("lessonSource").textContent="Local scan pair · Visual comparison";
    stage.value=name==="guard"?0:name==="study"?$("fraction").value:100;
    for(const button of dialog.querySelectorAll("[data-lesson]")) button.setAttribute("aria-pressed",button.dataset.lesson===name);
    viewpoint(name==="align" || name==="records"?"arch":"reset");
    $("archView").hidden=name!=="align" && name!=="records";
    $("archView").textContent=name==="records"?"Top view":"Lower arch";
  }
  function setRetention(value) {
    retaining=value;
    $("retainer").textContent=value?"Hide retainer":"Show retainer";
    $("retainer").setAttribute("aria-pressed",value);
  }
  $("retainer").onclick=()=>{
    stop();
    stage.value=100;
    setRetention(!retaining);
    redraw();
  };
  $("playLesson").onclick=()=>{
    if(animation) return stop();
    setRetention(false);
    const start=performance.now();
    stage.value=0;
    $("playLesson").textContent="Pause";
    function tick(time) {
      const t=Math.min(1,Math.max(0,(time-start)/5000));
      const progress=lesson==="guard"?Math.sin(Math.PI*t):t;
      stage.value=Math.round(progress*100);
      render();
      if(t<1) animation=requestAnimationFrame(tick);
      else stop();
    }
    animation=requestAnimationFrame(tick);
  };
  $("wearGuard").onclick=()=>{
    wearing=!wearing;
    $("wearGuard").textContent=wearing?"Remove guard":"Insert guard";
    $("wearGuard").setAttribute("aria-pressed",wearing);
    $("lessonRight").textContent=wearing?"Guard in place":"Guard removed";
    redraw();
  };
  stage.oninput=()=>{stop();setRetention(false);redraw();};
  $("biteOpening").oninput=redraw;
  for(const key of ["front","side","arch"]) $(key+"View").onclick=()=>viewpoint(key);
  $("resetLesson").onclick=()=>viewpoint(lesson==="align" || lesson==="records"?"arch":"reset");
  for(const button of dialog.querySelectorAll("[data-lesson]")) button.onclick=()=>select(button.dataset.lesson);
  for(const canvas of canvases) {
    canvas.onpointerdown=e=>{
      drag=[e.clientX,e.clientY,...camera.angles,...offsets];
      canvas.setPointerCapture(e.pointerId);
    };
    canvas.onpointermove=e=>{
      if(!drag) return;
      const dx=(e.clientX-drag[0])*.01,dy=(e.clientY-drag[1])*.01;
      const separate=lesson==="records" && !$("linkRecords").checked;
      if(!separate || canvas===canvases[0]) camera.angles=[drag[2]+dx,drag[3]+dy];
      if(separate) {
        const sign=canvas===canvases[0]?-1:1;
        offsets=[drag[4]+sign*dx,drag[5]+sign*dy];
      }
      redraw();
    };
    canvas.onlostpointercapture=()=>drag=null;
    canvas.addEventListener("wheel",e=>{
      e.preventDefault();
      camera.zoom=Math.max(.45,Math.min(3,camera.zoom*Math.exp(-e.deltaY*.001)));
      redraw();
    },{passive:false});
  }
  const observer=new ResizeObserver(redraw);
  observer.observe($("lessonViews"));
  function open() {
    if(videoPending || video.srcObject) stopVideo();
    dialog.showModal();
    dialog.scrollTop=0;
    select("align");
  }
  $("patientOpen").onclick=$("loadExamples").onclick=open;
  $("patientClose").onclick=()=>dialog.close();
  dialog.onclose=()=>{
    stop();
    cancelAnimationFrame(request);
    cache=[null,null];
    clearRecords();
    for(const canvas of canvases) canvas.width=1;
    drag=null;
    if(enteredFullscreen && document.fullscreenElement) document.exitFullscreen();
    enteredFullscreen=false;
  };
  document.addEventListener("visibilitychange",()=>{if(document.hidden) stop();});
  let enteredFullscreen=false;
  $("patientFull").hidden=!document.fullscreenEnabled;
  $("patientFull").onclick=async()=>{
    try {
      if(document.fullscreenElement) await document.exitFullscreen();
      else {
        await document.documentElement.requestFullscreen();
        enteredFullscreen=true;
      }
    } catch { $("patientFull").hidden=true; }
  };
  document.addEventListener("fullscreenchange",()=>{
    $("patientFull").textContent=document.fullscreenElement?"Exit full screen":"Full screen";
  });
})();
