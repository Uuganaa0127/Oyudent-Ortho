"use strict";
const arches={upper:null,lower:null};
const requests={upper:0,lower:0};
const preview=$("oralPreview"), painter=preview.getContext("2d");
let alignment=null, picks=[], pointer=null;
const sliceHint=$("sliceHint").textContent;
const archName=key=>key==="upper"?"Upper":"Lower";

function refreshArch(key) {
  const arch=arches[key];
  document.dispatchEvent(new CustomEvent("archupdate",{detail:key}));
  $(key+"Show").disabled=!arch?.aligned;
  $(key+"Show").checked=!!arch?.aligned;
  $(key+"Align").disabled=$(key+"Remove").disabled=!arch;
  $(key+"Info").textContent=(arch?.label || "No scan loaded")+
    (arch?.reduced?" · Reduced STL mesh":arch && !arch.demo && !arch.mesh?" · Points only. Use a smaller STL for guards.":"");
}
function resetSession(demo) {
  if($("studio").open) $("studio").close();
  document.dispatchEvent(new Event("studyreset"));
  if($("patient").open) $("patient").close();
  stopVideo();
  closeAlignment();
  $("showCBCT").checked=true;
  $("fraction").value=100;
  $("oralStatus").textContent="";
  for(const key of Object.keys(arches)) {
    requests[key]++;
    arches[key]=null;
    if(demo) {
      const arch=Oral.demo(key==="lower");
      arches[key]={...arch,aligned:arch.points,label:"Synthetic arch",demo:true};
    }
    refreshArch(key);
  }
}
function closeAlignment() {
  const candidate=alignment?.candidate;
  alignment=null;
  pointer=null;
  picks=[];
  $("alignment").hidden=true;
  document.body.classList.remove("aligning");
  $("sliceHint").textContent=sliceHint;
  if(volume) drawSlice();
  if(candidate) drawScene();
}
function discardFit(message="Check the bite level and use a full arch scan in millimetres.") {
  if(alignment) alignment.candidate=null;
  $("acceptFit").hidden=true;
  $("autoFitInfo").textContent=message;
  $("autoFitInfo").classList.remove("warn");
  $("autoFit").disabled=false;
  drawScene();
}
function autoFit() {
  if(!alignment) return;
  const task=alignment;
  discardFit("Matching the oral scan to the CBCT crown surfaces…");
  $("sliceHint").textContent="Matching surfaces automatically. No point selection needed.";
  $("autoFit").disabled=true;
  setTimeout(()=>{
    if(task!==alignment) return;
    try {
      const {key}=task,scan=arches[key];
      if(!jawMask) throw Error("Run Auto separate in Movement before automatic alignment.");
      const frame=ToothLab.frame(volume,dental,$("bite").valueAsNumber);
      const target=Registration.crowns(mesh,frame,panorama.path(),key==="lower");
      const fit=Registration.fit(scan.points,target,key==="lower");
      const summary=Math.round(fit.coverage*100)+"% within 1.5 mm · Trimmed RMS "+fit.rms.toFixed(2)+" mm";
      if(fit.weak) throw Error("Ambiguous or incomplete match. "+summary+". Check the arch, threshold and bite level or align manually.");
      const transform=p=>frame.world(fit.transform(p));
      task.candidate={points:scan.points.map(transform),transform,summary,version:maskVersion};
      $("autoFitInfo").textContent=summary+". Rotate the proposed 3D overlay. Check left, right and front before accepting. These distances cannot verify the patient or arch.";
      $("acceptFit").hidden=false;
      $("sliceHint").textContent="Review the 3D overlay, then choose Use proposed fit.";
      drawScene();
    } catch(error) {
      $("sliceHint").textContent=$("pairStatus").textContent;
      $("autoFitInfo").textContent=error.message;
      $("autoFitInfo").classList.add("warn");
    } finally {$("autoFit").disabled=false;}
  },20);
}
$("autoFit").onclick=autoFit;
$("acceptFit").onclick=()=>{
  const fit=alignment?.candidate;
  if(!fit) return;
  if(fit.version!==maskVersion) return discardFit("The surface changed. Run Auto align again.");
  commitAlignment(fit.points,"Auto aligned · "+fit.summary,fit.transform);
};
function openAlignment(key) {
  if(panorama.active()) panorama.mode(false);
  expand(null);
  mpr.selectTool("locate");
  alignment={key,source:[],target:[],yaw:0,pitch:-1.15,zoom:1};
  $("alignment").hidden=false;
  $("alignTitle").textContent=archName(key)+" arch alignment";
  $("oralStatus").textContent="";
  discardFit();
  document.body.classList.add("aligning");
  updatePairs();
  $("alignment").scrollIntoView({block:"nearest"});
}
function updatePairs() {
  const {source,target}=alignment;
  const ready=target.length===3;
  $("fit").disabled=!ready;
  $("undoPair").disabled=!source.length;
  $("pairStatus").textContent=ready ? "Three pairs selected. Apply to preview the fit." :
    !source.length ? "Optional manual fit · Select a point on the oral scan to begin." :
    source.length===target.length ? "Select oral point "+(source.length+1)+" of 3." :
    "Choose matching CBCT point "+source.length+" in the slice.";
  $("sliceHint").textContent=$("pairStatus").textContent;
  drawOral();
  drawSlice();
}
function mark(ctx,x,y,i,radius) {
  ctx.fillStyle="#ffd08a";
  ctx.beginPath();
  ctx.arc(x,y,radius,0,2*Math.PI);
  ctx.fill();
  ctx.fillStyle="#141820";
  ctx.font="bold "+Math.max(2,Math.round(radius*1.4))+"px system-ui";
  ctx.textAlign="center";
  ctx.textBaseline="middle";
  ctx.fillText(String(i+1),x,y);
}
// The linked slice views draw the target markers in their respective planes.
function drawOral() {
  const {key,yaw,pitch,zoom,source}=alignment;
  const {points,center,extent}=arches[key];
  const c=Math.cos(yaw),s=Math.sin(yaw),a=Math.cos(pitch),b=Math.sin(pitch);
  const scale=preview.height*zoom/extent;
  function project(point) {
    const [x,y,z]=sub(point,center);
    const d=s*x+c*y;
    return {x:preview.width/2+scale*(c*x-s*y),y:preview.height/2-scale*(a*z-b*d),depth:a*d+b*z,point};
  }
  picks=points.map(project).sort((u,v)=>v.depth-u.depth);
  painter.clearRect(0,0,preview.width,preview.height);
  painter.fillStyle=key==="upper"?"#d5b2ff":"#ff997d";
  for(const p of picks) {
    painter.globalAlpha=Math.min(1,Math.max(0.28,0.68-p.depth/extent));
    painter.fillRect(p.x-2,p.y-2,4,4);
  }
  painter.globalAlpha=1;
  source.forEach((point,i)=>{
    const p=project(point);
    mark(painter,p.x,p.y,i,13);
  });
}
preview.onpointerdown=e=>{
  pointer={x:e.clientX,y:e.clientY,yaw:alignment.yaw,pitch:alignment.pitch,moved:false};
  preview.setPointerCapture(e.pointerId);
};
preview.onpointermove=e=>{
  if(!pointer) return;
  const dx=e.clientX-pointer.x, dy=e.clientY-pointer.y;
  if(Math.hypot(dx,dy)<4 && !pointer.moved) return;
  pointer.moved=true;
  alignment.yaw=pointer.yaw+dx*0.01;
  alignment.pitch=pointer.pitch+dy*0.01;
  drawOral();
};
preview.onlostpointercapture=()=>pointer=null;
preview.onpointerup=e=>{
  if(!pointer || pointer.moved || !alignment) return;
  const {source,target}=alignment;
  pointer=null;
  if(source.length!==target.length || source.length===3) return;
  const rect=preview.getBoundingClientRect();
  const x=(e.clientX-rect.left)*preview.width/rect.width;
  const y=(e.clientY-rect.top)*preview.height/rect.height;
  // Prefer the visible surface when several vertices occupy the same pixel.
  let best=null, distance=12;
  for(let i=picks.length-1;i>=0;i--) {
    const p=picks[i], d=Math.hypot(p.x-x,p.y-y);
    if(d<distance) {
      best=p.point;
      distance=d;
      if(d<=2) break;
    }
  }
  if(!best) {
    $("pairStatus").textContent="Click closer to the oral scan surface.";
    return;
  }
  source.push(best);
  updatePairs();
};
preview.addEventListener("wheel",e=>{
  e.preventDefault();
  alignment.zoom=Math.max(0.4,Math.min(5,alignment.zoom*Math.exp(-e.deltaY/1000)));
  drawOral();
},{passive:false});
function pickTarget(point) {
  if(alignment.source.length===alignment.target.length) return;
  alignment.target.push(point);
  updatePairs();
}
$("undoPair").onclick=()=>{
  const {source,target}=alignment;
  if(source.length===target.length) target.pop();
  else source.pop();
  updatePairs();
};
function commitAlignment(points,label,transform=p=>p) {
  const key=alignment.key;
  arches[key].registration=transform;
  arches[key].aligned=points;
  arches[key].label=label;
  refreshArch(key);
  closeAlignment();
  drawScene();
  $("oralStatus").textContent=archName(key)+" overlay active. Check alignment visually in several views.";
  scene.scrollIntoView({block:"nearest"});
}
$("fit").onclick=()=>{
  try {
    const {key,source,target}=alignment;
    const fit=Oral.fit(source,target.map(p=>world(volume,p)));
    commitAlignment(arches[key].points.map(fit.transform),"Manual fit · point RMS "+fit.rms.toFixed(2)+" mm",fit.transform);
  } catch(error) {
    $("pairStatus").textContent=error.message;
  }
};
$("original").onclick=()=>commitAlignment(arches[alignment.key].points,"Original coordinates · unverified");
$("closeAlign").onclick=closeAlignment;
for(const key of Object.keys(arches)) {
  $(key+"Show").onchange=drawScene;
  $(key+"Align").onclick=()=>openAlignment(key);
  $(key+"Remove").onclick=()=>{
    requests[key]++;
    arches[key]=null;
    $("oralStatus").textContent="";
    refreshArch(key);
    drawScene();
  };
  $(key+"File").onchange=async e=>{
    const file=e.target.files[0];
    e.target.value="";
    if(!file) return;
    const request=++requests[key];
    $("oralStatus").textContent="Reading "+key+" scan…";
    try {
      if(file.size>100000000) throw Error("Select a scan under 100 MB.");
      const buffer=await file.arrayBuffer();
      if(request!==requests[key]) return;
      const arch=Oral.read(buffer,file.name.split(".").pop().toLowerCase(),true);
      for(const other of Object.keys(arches)) {
        if(arches[other]?.demo) {
          arches[other]=null;
          refreshArch(other);
        }
      }
      arches[key]={...arch,label:"Awaiting alignment"};
      refreshArch(key);
      drawScene();
      openAlignment(key);
      autoFit();
    } catch(error) {
      if(request===requests[key]) $("oralStatus").textContent="Import stopped · "+error.message;
    }
  };
}

let videoRequest=0, videoPending=false;
const video=$("video");
function stopVideo(message="") {
  videoRequest++;
  videoPending=false;
  video.srcObject?.getTracks().forEach(track=>track.stop());
  video.srcObject=null;
  $("live").hidden=true;
  document.body.classList.remove("live");
  $("videoToggle").textContent="Start camera";
  $("videoStatus").textContent=message;
}
$("videoToggle").onclick=async ()=>{
  if(videoPending || video.srcObject) return stopVideo();
  if(!navigator.mediaDevices?.getUserMedia) {
    stopVideo("Camera unavailable here. Open index.html in a desktop browser with camera support.");
    return;
  }
  const request=++videoRequest;
  videoPending=true;
  $("videoToggle").textContent="Cancel camera";
  $("videoStatus").textContent="Waiting for camera access…";
  try {
    const stream=await navigator.mediaDevices.getUserMedia({video:true,audio:false});
    if(request!==videoRequest) {
      stream.getTracks().forEach(track=>track.stop());
      return;
    }
    video.srcObject=stream;
    for(const track of stream.getVideoTracks()) track.onended=()=>{
      if(request===videoRequest) stopVideo("Camera disconnected.");
    };
    await video.play();
    if(request!==videoRequest) return;
    videoPending=false;
    $("videoToggle").textContent="Stop camera";
    $("videoStatus").textContent="";
    $("live").hidden=false;
    document.body.classList.add("live");
  } catch(error) {
    if(request===videoRequest) stopVideo(error.name==="NotAllowedError" ?
      "Camera access declined. The scan viewer is still available." :
      "Camera unavailable. Check that it is connected and free, then retry.");
  }
};
$("stopVideo").onclick=()=>stopVideo();
window.addEventListener("pagehide",()=>stopVideo());
document.addEventListener("visibilitychange",()=>{
  if(document.hidden && (videoPending || video.srcObject)) stopVideo("Camera stopped while the viewer was hidden.");
});
$("demo").click();
