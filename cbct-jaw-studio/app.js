"use strict";
const $ = id => document.getElementById(id);
const {world,move,sub,norm}=CBCT;
const scene=$("scene"),view=scene.getContext("2d");
let volume,bounds,mesh,landmark,pivot,angles,zoom,drag,regionApplied,revision=0;
const mpr=createMPR();
const drawSlice=mpr.draw;
const status=(message,error=false)=>{
  $("status").textContent=message;
  $("status").classList.toggle("error",error);
};
function fields(parent,labels,step) {
  return labels.map(name=>{
    const label=document.createElement("label"), input=document.createElement("input");
    label.textContent=name;
    input.type="number";
    input.step=step;
    input.value=0;
    label.append(input);
    $(parent).append(label);
    return input;
  });
}
const lower=fields("bounds",["X min","Y min","Z min"],1);
const upper=fields("bounds",["X max","Y max","Z max"],1);
const translation=fields("translate",["X · left","Y · posterior","Z · superior"],0.1);
const rotation=fields("rotate",["X","Y","Z"],0.1);
const controls=[...translation,...rotation];
controls.forEach(input=>input.addEventListener("input",drawScene));

let dental,detected,jawMask,maskVersion=0,selectedJaw=1,boxJaw=1;
const panorama=createPanorama();
const jawStates=[null,{},{}];

let corrections,paintLabel=1;
let surfaceCenters=[null,null,null];
function automaticLabel(q) {
  return jawMask.at(...dental.local(q));
}
function maskAt(q) {
  const override=corrections.label(q);
  return override>=0?override:automaticLabel(q);
}
function updateHistory() {
  const available=!!jawMask;
  $("paint").disabled=!available;
  $("undo").disabled=!available || !corrections.canUndo;
  $("redo").disabled=!available || !corrections.canRedo;
  $("clearEdits").disabled=!available || !corrections.count;
  $("editStatus").textContent=!available?"Auto separate to edit both masks.":corrections.count?
    corrections.count.toLocaleString()+" corrected voxels · Session only":"";
}
function refreshCorrections() {
  maskVersion++;
  if(alignment?.candidate) discardFit("The surface changed. Run Auto align again.");
  surfaceCenters=jawMask?corrections.apply(mesh):[null,null,null];
  regionApplied=jawMask?!!surfaceCenters[selectedJaw]:selectedJaw===boxJaw;
  if(jawMask) {
    for(const id of [1,2]) {
      const state=jawStates[id];
      if(state.point && maskAt(state.point)!==id) state.point=null;
    }
    if(landmark && !within(landmark)) landmark=null;
  }
  updateHistory();
  drawSlice();
  drawScene();
}
function brushTarget(label) {
  paintLabel=label;
  for(const button of document.querySelectorAll("[data-label]")) {
    button.setAttribute("aria-pressed",Number(button.dataset.label)===label);
  }
}
$("paint").onclick=()=>{
  if(mpr.editing()) {
    mpr.selectTool("locate");
    return;
  }
  if(comparing) setComparison(false);
  if($("panel3").classList.contains("expanded")) expand(null);
  $("maskVisible").checked=true;
  brushTarget(selectedJaw);
  mpr.selectTool("brush");
  drawSlice();
};
for(const button of document.querySelectorAll("[data-label]")) button.onclick=()=>{
  const target=Number(button.dataset.label);
  if(target>0) chooseJaw(target);
  brushTarget(target);
};
$("brush").oninput=()=>$("brushValue").textContent=$("brush").value+" mm";
$("undo").onclick=()=>{corrections.replay(false);refreshCorrections();};
$("redo").onclick=()=>{corrections.replay(true);refreshCorrections();};
$("clearEdits").onclick=()=>{corrections.clear();refreshCorrections();};
function within(q) {
  if(jawMask) return maskAt(q)===selectedJaw;
  return q.every((v,i)=>v>=bounds[0][i] && v<=bounds[1][i]);
}
function clearPoses() {
  for(const key of [1,2]) jawStates[key]={values:[0,0,0,0,0,0],point:null};
  landmark=null;
  controls.forEach(input=>input.value=0);
  $("fraction").value=100;
}
function savePose() {
  jawStates[selectedJaw].values=controls.map(input=>input.valueAsNumber);
  jawStates[selectedJaw].point=landmark;
}
function chooseJaw(key) {
  savePose();
  selectedJaw=key;
  if(mpr.editing()) brushTarget(key);
  const state=jawStates[key];
  controls.forEach((input,i)=>input.value=Number.isFinite(state.values[i])?state.values[i]:"");
  landmark=state.point;
  regionApplied=jawMask?!!surfaceCenters[key]:key===boxJaw;
  $("mandible").setAttribute("aria-pressed",key===1);
  $("maxilla").setAttribute("aria-pressed",key===2);
  drawScene();
  drawSlice();
}
function initializeDental(axes,signs,[low,high]) {
  corrections=createCorrections(volume);
  dental=dentalGeometry(volume,axes,signs);
  detected=dental.detect(low+(high-low)*.75);
  panorama.initialize(dental,detected);
  $("bite").max=dental.span[2];
  $("bite").step=dental.pitch[2]/2;
  $("bite").value=detected.bite;
  $("extent").value=23;
  $("maskVisible").checked=true;
  $("isolate").checked=false;
  selectedJaw=1;
  boxJaw=1;
  $("mandible").setAttribute("aria-pressed",true);
  $("maxilla").setAttribute("aria-pressed",false);
  $("mandible").disabled=$("maxilla").disabled=false;
  jawMask=null;
  clearPoses();
  separate();
}
function showLevels() {
  $("biteValue").textContent=$("bite").valueAsNumber.toFixed(1)+" mm";
  $("extentValue").textContent=$("extent").value+" mm";
}
function separate() {
  showLevels();
  maskVersion++;
  jawMask=segmentJaws(dental,panorama.path(),$("bite").valueAsNumber,$("threshold").valueAsNumber,$("extent").valueAsNumber);
  regionApplied=!!jawMask.centers[selectedJaw];
  $("mandible").disabled=$("maxilla").disabled=false;
  const both=jawMask.centers[1] && jawMask.centers[2];
  $("maskInfo").textContent=!both?"Incomplete separation. Adjust the curve, threshold or bite level, or use a manual box.":
    (detected.found?"Estimated masks. ":"Weak tooth signal. ")+"Review both jaws on the slices. Changing the bite level or upper extent resets both movements.";
  for(const id of [1,2]) {
    const state=jawStates[id];
    if(state.point && maskAt(state.point)!==id) state.point=null;
  }
  if(landmark && !within(landmark)) landmark=null;
}
function curveChanged() {
  if(!jawMask) return;
  clearPoses();
  separate();
  reconstruct();
  drawSlice();
}
$("autoJaws").onclick=()=>{
  clearPoses();
  $("bite").value=detected.bite;
  $("extent").value=23;
  separate();
  reconstruct();
  drawSlice();
};
$("mandible").onclick=()=>chooseJaw(1);
$("maxilla").onclick=()=>chooseJaw(2);
$("maskVisible").onchange=()=>{
  if(!$("maskVisible").checked && mpr.editing()) mpr.selectTool("locate");
  drawSlice();
};
$("isolate").onchange=drawScene;
for(const id of ["bite","extent"]) {
  $(id).oninput=showLevels;
  $(id).onchange=()=>{
    clearPoses();
    separate();
    reconstruct();
    drawSlice();
  };
}
function posesAt(progress) {
  savePose();
  return jawStates.map((state,key)=>{
    if(!state) return null;
    const center=jawMask && surfaceCenters[key]?
      (jawMask.centers[key]?world(volume,jawMask.centers[key]):surfaceCenters[key]):null;
    if(!center && (jawMask || boxJaw!==key)) return null;
    const values=state.values.map(v=>v*progress);
    if(!values.every(Number.isFinite) || !values.some(v=>v!==0)) return null;
    const t=values.slice(0,3),r=values.slice(3);
    return {transform:motionAt(t,r,center||pivot),rotate:motionAt([0,0,0],r,[0,0,0])};
  });
}
function setBounds(next) {
  bounds=next;
  [lower,upper].forEach((group,j)=>group.forEach((input,i)=>{
    input.value=bounds[j][i];
    input.min=0;
    input.max=volume.dims[i]-1;
  }));
  pivot=world(volume,bounds[0].map((low,i)=>(low+bounds[1][i])/2));
  if(landmark && !within(landmark)) landmark=null;
  reconstruct();
  drawSlice();
}
function motionAt(t,r,center) {
  const zero=[0,0,0];
  const [a,b,c]=[[1,0,0],[0,1,0],[0,0,1]].map(p=>move(p,zero,zero,r));
  const [x,y,z]=center;
  return p=>{
    const i=p[0]-x,j=p[1]-y,k=p[2]-z;
    return [x+t[0]+i*a[0]+j*b[0]+k*c[0],y+t[1]+i*a[1]+j*b[1]+k*c[1],z+t[2]+i*a[2]+j*b[2]+k*c[2]];
  };
}

let anchor,sceneSize,rebuildTimer,renderRequest;
function reconstruct() {
  clearTimeout(rebuildTimer);
  const threshold=$("threshold").valueAsNumber;
  $("thresholdValue").textContent=Number(threshold.toFixed(2));
  mesh=Surface.extract(volume,threshold,jawMask?automaticLabel:q=>within(q)?boxJaw:0);
  refreshCorrections();
}
function load(next,isDemo) {
  const {dims,data,basis}=next;
  let low=Infinity,high=-Infinity;
  const sample=[],step=Math.max(1,Math.floor(data.length/100000));
  for(let i=0;i<data.length;i++) {
    const value=data[i];
    if(!Number.isFinite(value)) throw Error("The scan contains invalid intensity values.");
    if(value<low) low=value;
    if(value>high) high=value;
    if(i%step===0) sample.push(value);
  }
  if(low===high) high=low+1;
  sample.sort((a,b)=>a-b);
  let start=sample[Math.floor(sample.length*.01)],end=sample[Math.floor(sample.length*.998)];
  if(start===end) {start=low;end=high;}
  if(panorama.active()) panorama.mode(false);
  if(comparing) setComparison(false);
  resetSession(isDemo);
  volume=next;
  regionApplied=isDemo;
  anchor=world(volume,dims.map(n=>(n-1)/2));
  sceneSize=Math.max(...dims.map((n,i)=>n*norm(basis[i])));
  const threshold=$("threshold");
  threshold.min=low;
  threshold.max=high;
  threshold.step=(high-low)/4096;
  threshold.value=isDemo?555:start+(end-start)*.57;
  angles=[-.4,-.21];
  zoom=1;
  controls.forEach(input=>input.value=0);
  landmark=null;
  $("opacity").value=100;
  $("cut").value=0;
  $("oralOpacity").value=isDemo?45:90;
  bounds=[dims.map(()=>0),dims.map(n=>n-1)];

  mpr.initialize(low,high,[start,end],isDemo?[137,79,93]:null);
  if(isDemo) landmark=[137,29,93];
  setBounds(bounds);
  $("study").textContent=(isDemo?"Synthetic demo":"DICOM series")+" · "+dims.join(" × ")+" voxels · "+basis.map(v=>norm(v).toFixed(2)).join(" × ")+" mm";
  status("");
}
let layerCache=null,geometryDirty=true;
function drawScene() {
  geometryDirty=true;
  scheduleScene();
}
function scheduleScene() {
  if(!volume || !mesh) return;
  cancelAnimationFrame(renderRequest);
  renderRequest=requestAnimationFrame(renderScene);
}

const beforeScene=$("beforeScene");
const beforeView=beforeScene.getContext("2d");
let comparing=false,beforeCache=null;
function setComparison(enabled) {
  if(enabled && panorama.active()) panorama.mode(false);
  if(enabled && alignment) closeAlignment();
  if(mpr.editing()) mpr.selectTool("locate");
  expand(null);
  comparing=enabled;
  $("workspace").classList.toggle("comparing",enabled);
  $("compare").setAttribute("aria-pressed",enabled);
  $("standard").setAttribute("aria-pressed",!enabled);
  $("baseline").hidden=$("afterProgress").hidden=!enabled;
  $("sceneTitle").textContent=enabled?"After":"3D overlay";
  for(const id of ["panel0","panel1","panel2"]) $(id).hidden=enabled;
  if(enabled) {
    openTab("jaw");
    $("jawChoice").scrollIntoView({block:"nearest"});
  } else beforeCache=null;
  drawSlice();
  drawScene();
}
$("compare").onclick=()=>setComparison(!comparing);
function renderScene() {
  const progress=$("fraction").valueAsNumber/100;
  $("fractionValue").textContent=$("fraction").value+"%";
  const poses=posesAt(progress);
  $("afterProgress").textContent="Simulation · "+$("fraction").value+"%";
  const valid=jawStates[selectedJaw].values.every(Number.isFinite);
  const transform=poses[selectedJaw]?.transform;
  $("previewHint").textContent=!regionApplied?"No region for this jaw. Refine the separation.":"Both jaws use the same preview percentage.";
  $("distance").value="—";
  $("detail").textContent=!regionApplied?"Choose a valid region.":valid?"Use Landmark on a slice.":"Enter all six movement values.";
  let before,after;
  if(landmark && valid && regionApplied) {
    before=world(volume,landmark);
    after=transform?transform(before):before;
    const delta=sub(after,before);
    $("distance").value=norm(delta).toFixed(2)+" mm";
    $("detail").textContent=delta.map((v,i)=>"XYZ"[i]+" "+v.toFixed(2)+" mm").join(" · ");
  }
  const opacity=$("opacity").valueAsNumber/100,oralOpacity=$("oralOpacity").valueAsNumber/100;
  const cutFraction=$("cut").valueAsNumber/100;
  const cut=cutFraction?(cutFraction-.5)*sceneSize:-Infinity;
  $("cutValue").textContent=cutFraction?$("cut").value+"%":"Off";
  $("opacityValue").textContent=$("opacity").value+"%";
  $("oralOpacityValue").textContent=$("oralOpacity").value+"%";
  if(comparing) {
    beforeCache=renderPanel(beforeScene,beforeView,beforeCache,[null,null,null],cut,opacity,oralOpacity,before,before);
  }
  layerCache=renderPanel(scene,view,layerCache,poses,cut,opacity,oralOpacity,before,after);
  geometryDirty=false;
}
function renderPanel(canvas,ctx,cache,poses,cut,opacity,oralOpacity,before,after,camera=null) {
  const [yaw,pitch]=camera?.angles ?? angles;
  const [cy,sy,cp,sp]=[Math.cos(yaw),Math.sin(yaw),Math.cos(pitch),Math.sin(pitch)];
  const ratio=Math.min(Math.max(1.5,window.devicePixelRatio||1),2,1700/Math.max(canvas.clientWidth,canvas.clientHeight));
  const w=Math.round(canvas.clientWidth*ratio),h=Math.round(canvas.clientHeight*ratio);
  const scale=(camera || comparing ? .84 : .96)*Math.min(w,h)*(camera?.zoom ?? zoom)/sceneSize;
  const project=point=>{
    const x=point[0]-anchor[0],y=point[1]-anchor[1],z=point[2]-anchor[2];
    const horizontal=cy*x-sy*y,depth=sy*x+cy*y;
    return [w/2+horizontal*scale,h/2-(cp*z-sp*depth)*scale,cp*depth+sp*z];
  };
  function light([x,y,z],depth) {
    const side=cy*x-sy*y,d=sy*x+cy*y,up=cp*z-sp*d,front=-cp*d-sp*z;
    const diffuse=Math.max(0,-.32*side+.47*up+.825*front);
    return Math.max(.14,.26+.68*diffuse+.16*Math.pow(diffuse,12)-depth*.29/sceneSize);
  }
  if(!w || !h) return cache;
  if(canvas.width!==w || canvas.height!==h || !cache) {
    canvas.width=w;
    canvas.height=h;
    cache={
      layers:[0,1,2].map(()=>({frame:ctx.createImageData(w,h),depth:new Float32Array(w*h)})),
      output:ctx.createImageData(w,h)
    };
    if(!camera) geometryDirty=true;
  }
  const {layers,output}=cache;
  if(geometryDirty || camera) {
    for(const layer of layers) {
      layer.frame.data.fill(0);
      layer.depth.fill(Infinity);
    }
    const isolate=!camera && $("isolate").checked?selectedJaw:0;
    Surface.raster(mesh,layers[0].frame,layers[0].depth,project,poses,light,cut,isolate);
    for(const id of [1,2]) {
      if(isolate && id!==isolate) continue;
      const key=id===1?"lower":"upper",arch=arches[key];
      const proposed=!camera && alignment?.key===key && alignment.candidate;
      const points=proposed?proposed.points:arch?.aligned;
      if(!points) continue;
      const {frame,depth}=layers[id];
      const color=id===2?[148,199,255]:[255,153,125];
      const radius=Math.min(12,Math.max(1.5,Math.ceil(scale*arch.extent/220)));
      for(const point of points) {
        const [x,y,z]=project(poses[id]?poses[id].transform(point):point);
        if(z<cut) continue;
        for(let j=Math.max(0,Math.ceil(y-radius));j<=Math.min(h-1,y+radius);j++) {
          for(let i=Math.max(0,Math.ceil(x-radius));i<=Math.min(w-1,x+radius);i++) {
            const index=j*w+i;
            if((i-x)**2+(j-y)**2>radius*radius || z-.35>=depth[index]) continue;
            depth[index]=z-.35;
            const intensity=.89-z*.45/sceneSize;
            for(let k=0;k<3;k++) frame.data[index*4+k]=color[k]*intensity;
            frame.data[index*4+3]=255;
          }
        }
      }
    }

  }
  layers[0].opacity=camera || $("showCBCT").checked?opacity:0;
  for(const id of [1,2]) {
    const key=id===1?"lower":"upper";
    layers[id].opacity=!camera && alignment?.candidate && alignment.key===key?1:$(key+"Show").checked?oralOpacity:0;
  }
  Surface.composite(layers,output);
  ctx.putImageData(output,0,0);
  const visible=layers.some(layer=>layer.opacity && layer.depth.some(Number.isFinite));
  if(canvas===scene) $("sceneInfo").textContent=visible?"Drag to rotate · Scroll to zoom":layers.some(layer=>layer.opacity)?
    "No visible surface · Check threshold, cut and alignment":"Enable a layer and increase opacity";
  if(before && project(after)[2]>=cut) {
    const a=project(before),b=project(after);
    ctx.strokeStyle=ctx.fillStyle="#ffd08a";
    ctx.lineWidth=ratio*1.5;
    ctx.beginPath();
    ctx.moveTo(a[0],a[1]);
    ctx.lineTo(b[0],b[1]);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(b[0],b[1],4*ratio,0,2*Math.PI);
    ctx.fill();
  }
  return cache;
}
$("apply").onclick=()=>{
  const next=[lower,upper].map(group=>group.map(input=>input.valueAsNumber));
  if(!next[0].every((v,i)=>Number.isInteger(v)&&Number.isInteger(next[1][i])&&v>=0&&v<=next[1][i]&&next[1][i]<volume.dims[i])){
    status("Bounds must be ordered integers inside the scan.",true);
    return;
  }
  clearPoses();
  jawMask=null;
  if(mpr.editing()) mpr.selectTool("locate");
  boxJaw=selectedJaw;
  $("maxilla").disabled=boxJaw!==2;
  $("mandible").disabled=boxJaw!==1;
  $("maskInfo").textContent="Manual box active. Auto separate restores both jaws.";
  regionApplied=true;
  setBounds(next);
  status("Movement region updated.");
};
$("threshold").oninput=()=>{
  $("thresholdValue").textContent=Number($("threshold").valueAsNumber.toFixed(2));
  clearTimeout(rebuildTimer);
  rebuildTimer=setTimeout(()=>{
    if(jawMask) separate();
    reconstruct();
    drawSlice();
  },180);
};
$("cut").oninput=drawScene;
$("opacity").oninput=$("oralOpacity").oninput=scheduleScene;
$("reset").onclick=()=>{
  controls.forEach(input=>input.value=0);
  $("fraction").value=100;
  drawScene();
};
$("camera").onclick=()=>{
  angles=[-.4,-.21];
  $("cut").value=0;
  zoom=1;
  drawScene();
};
for(const canvas of [scene,beforeScene]) {
  canvas.onpointerdown=e=>{
    drag=[e.clientX,e.clientY];
    canvas.setPointerCapture(e.pointerId);
  };
  canvas.onlostpointercapture=()=>drag=null;
  canvas.onpointermove=e=>{
    if(!drag) return;
    angles[0]+=(e.clientX-drag[0])*0.01;
    angles[1]+=(e.clientY-drag[1])*0.01;
    drag=[e.clientX,e.clientY];
    drawScene();
  };
  canvas.addEventListener("wheel",e=>{
    e.preventDefault();
    zoom=Math.min(5,Math.max(0.35,zoom*Math.exp(-e.deltaY*0.001)));
    drawScene();
  },{passive:false});
}
let pending=null;
function discardImport() {
  revision++;
  pending=null;
  $("seriesPanel").hidden=true;
  $("seriesList").replaceChildren();
  status("");
}
$("demo").onclick=()=>{
  discardImport();
  load(CBCT.demo(),true);
};
$("cancelImport").onclick=discardImport;
async function openSeries() {
  if(!pending) return;
  const attempt=revision;
  const {series,warning}=pending;
  const group=series[Number($("seriesList").value)];
  status("Building 3D volume from "+group.count+" frames…");
  $("openSeries").disabled=true;
  $("seriesList").disabled=true;
  await new Promise(resolve=>setTimeout(resolve,30));
  if(attempt!==revision) return;
  try {
    load(ScanImport.volume(group),false);
    discardImport();
    if(warning) status(warning,true);
  } catch(error) {
    if(series.length===1) discardImport();
    status("Import stopped · "+(error.message || "Invalid DICOM data."),true);
  } finally {
    $("openSeries").disabled=false;
    $("seriesList").disabled=false;
  }
}
$("openSeries").onclick=openSeries;
async function openFiles(event) {
  const files=[...event.target.files];
  event.target.value="";
  if(!files.length) return;
  discardImport();
  const attempt=revision;
  const active=()=>attempt===revision;
  try {
    const selection=await ScanImport.collect(files,message=>{if(active()) status(message);},active);
    if(!active()) return;
    pending=selection;
    const {series,warning}=selection;
    const list=$("seriesList");
    list.disabled=$("openSeries").disabled=false;
    series.forEach((group,i)=>{
      const option=document.createElement("option");
      const number=Number.isInteger(group.number) ? "Series "+group.number : "Series";
      option.value=i;
      option.textContent=`${i+1}. ${number} · ${group.width} × ${group.height} · ${group.count} frames`;
      list.append(option);
    });
    list.value="0";
    if(series.length===1 && !warning) return openSeries();
    $("seriesPanel").hidden=false;
    status(warning || "Multiple series found. Select one to load.",!!warning);
  } catch(error) {
    if(active()) status("Import stopped · "+(error.message || "Could not read the selected files."),true);
  }
}
$("files").onchange=openFiles;
$("folder").onchange=openFiles;
$("fraction").oninput=drawScene;
$("showCBCT").onchange=scheduleScene;


function openTab(name) {
  if(name==="scans" && comparing) setComparison(false);
  if(name!=="jaw" && mpr.editing()) mpr.selectTool("locate");
  if(name!=="jaw" && $("isolate").checked) {
    $("isolate").checked=false;
    drawScene();
  }
  if(name!=="display" && panorama.active()) panorama.mode(false);
  for(const button of document.querySelectorAll("[data-tab]")) {
    const active=button.dataset.tab===name;
    button.setAttribute("aria-pressed",active);
    $(button.dataset.tab).hidden=!active;
  }
  drawSlice();
}
for(const button of document.querySelectorAll("[data-tab]")) button.onclick=()=>{
  if(alignment && button.dataset.tab!=="scans") closeAlignment();
  openTab(button.dataset.tab);
};
function expand(panel) {
  const single=panel && !panel.classList.contains("expanded");
  $("workspace").classList.toggle("single",!!single);
  for(const pane of document.querySelectorAll(".viewport")) {
    const active=single && pane===panel;
    pane.classList.toggle("expanded",!!active);
    const button=pane.querySelector(".expand");
    if(!button) continue;
    button.title=active?"Restore layout":"Expand "+pane.querySelector("h2").textContent+" view";
    button.setAttribute("aria-label",button.title);
  }
}
for(const button of document.querySelectorAll(".expand")) button.onclick=()=>expand(button.closest(".viewport"));
$("fitAll").onclick=()=>{mpr.reset();$("camera").click();};
$("full").onclick=async()=>{
  try {
    if(document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {status("Full screen is unavailable in this browser. Use the expand button on a view.");}
};
document.addEventListener("fullscreenchange",()=>{$("full").textContent=document.fullscreenElement?"Exit full screen":"Full screen";});
document.addEventListener("keydown",e=>{if(e.key==="Escape" && !$("patient").open && !$("studio").open) expand(null);});
const resize=new ResizeObserver(()=>{drawScene();drawSlice();});
for(const screen of document.querySelectorAll(".screen")) resize.observe(screen);
