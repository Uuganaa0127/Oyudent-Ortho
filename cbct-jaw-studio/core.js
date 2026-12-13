"use strict";
const CBCT = (() => {
  const add = (a,b) => a.map((v,i) => v+b[i]);
  const sub = (a,b) => a.map((v,i) => v-b[i]);
  const mul = (a,s) => a.map(v => v*s);
  const dot = (a,b) => a.reduce((s,v,i) => s+v*b[i],0);
  const norm = a => Math.hypot(...a);
  const cross = ([a,b,c],[x,y,z]) => [b*z-c*y,c*x-a*z,a*y-b*x];
  const near = (a,b,t=0.001) => a.length===b.length && norm(sub(a,b))<=t;
  const ensure = (ok,message) => { if(!ok) throw Error(message); };
  const parser=typeof module==="undefined" ? dicomParser : require("./vendor/dicom-parser/dist/dicomParser.min.js");
  const supported=["1.2.840.10008.1.2","1.2.840.10008.1.2.1"];
  const maxVoxels=160_000_000;
  function readImage(buffer) {
    const bytes=buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    if(bytes.length<132 || parser.readFixedString(bytes,128,4)!=="DICM") return null;
    const syntax=parser.readPart10Header(bytes).string("x00020010");
    ensure(supported.includes(syntax),"Compressed or unsupported DICOM. Export uncompressed little-endian images.");
    const ds=parser.parseDicom(bytes,{untilTag:"x7fe00010"});
    const pixel=ds.elements.x7fe00010;
    if(!pixel) return null;
    const series=ds.string("x0020000e"), study=ds.string("x0020000d") || "";
    const count=Number(ds.string("x00280008") || 1);
    const width=ds.uint16("x00280011"),height=ds.uint16("x00280010");
    ensure(series && width && height && Number.isSafeInteger(count) && count>0 && count<=32768,
      "Missing series, frame count or image size.");
    const number=ds.intString("x00200011");
    return {ds,pixel,series,study,count,width,height,number};
  }

  function frames({ds,pixel,series,study,count,width,height}) {
    const bits=ds.uint16("x00280100"),stored=ds.uint16("x00280101"),signed=ds.uint16("x00280103");
    const frame=ds.string("x00200052"),photo=ds.string("x00280004");
    const pixels=width*height, frameBytes=pixels*bits/8, expected=count*frameBytes;
    ensure(frame,"Missing DICOM frame of reference.");
    ensure(ds.uint16("x00280002")===1 && ["MONOCHROME1","MONOCHROME2"].includes(photo),
      "Choose grayscale DICOM images.");
    ensure([8,16].includes(bits) && stored>0 && stored<=bits && ds.uint16("x00280102")===stored-1 &&
      [0,1].includes(signed) && !pixel.hadUndefinedLength &&
      (pixel.length===expected || pixel.length===expected+expected%2) &&
      pixel.dataOffset+pixel.length<=ds.byteArray.length,"Truncated or unsupported DICOM pixel data.");
    ensure(count*pixels<=maxVoxels,"Scan exceeds 160 million voxels.");
    const view=new DataView(ds.byteArray.buffer,ds.byteArray.byteOffset+pixel.dataOffset,expected);
    const shared=ds.elements.x52009229?.items;
    const perFrame=ds.elements.x52009230?.items;
    ensure((!shared || shared.length===1) && (!perFrame || perFrame.length===count),
      "Inconsistent DICOM functional groups.");
    const common=shared?.[0].dataSet;
    const groupValue=(group,sequence,key)=>group?.elements[sequence]?.items?.[0]?.dataSet?.string(key);
    const vec=value=>(value||"").split("\\").map(part=>part.trim()?Number(part):NaN);
    const positionKey="x00200032", planePosition="x00209113";
    const positioned=perFrame?.some(item=>groupValue(item.dataSet,planePosition,positionKey));
    const range=2**stored;
    return Array.from({length:count},(_,index)=>{
      const current=perFrame?.[index].dataSet;
      const value=(sequence,key)=>groupValue(current,sequence,key) ?? groupValue(common,sequence,key) ?? ds.string(key);
      const spacing=vec(value("x00289110","x00280030"));
      const orientation=vec(value("x00209116","x00200037"));
      let origin=vec(positioned ? groupValue(current,planePosition,positionKey) : value(planePosition,positionKey));
      ensure(spacing.length===2 && spacing.every(v=>Number.isFinite(v)&&v>0) &&
        orientation.length===6 && origin.length===3 && [...orientation,...origin].every(Number.isFinite),
        "DICOM patient position, orientation or pixel spacing is missing.");
      if(count>1 && !positioned) {
        const dz=Number(value("x00289110","x00180088"));
        const increment=ds.attributeTag("x00280009");
        ensure(Number.isFinite(dz) && dz>0 && (!increment || increment==="x00180088") &&
          !ds.elements.x00181063 && !ds.elements.x00181065 && !ds.elements.x3004000c &&
          (!ds.string("x00080060") || ["CT","DX"].includes(ds.string("x00080060"))),
          "This multi-frame file needs per-frame spatial positions or regular CT slice spacing. Export a spatial DICOM series.");
        const normal=cross(orientation.slice(0,3),orientation.slice(3));
        origin=add(origin,mul(normal,index*dz));
      }
      const slope=Number(value("x00289145","x00281053")??1);
      const intercept=Number(value("x00289145","x00281052")??0);
      ensure(Number.isFinite(slope)&&slope!==0&&Number.isFinite(intercept),"Invalid DICOM intensity scaling.");
      function copy(target,start) {
        const offset=index*frameBytes;
        for(let i=0;i<pixels;i++){
          const raw=bits===16 ? view.getUint16(offset+i*2,true) : view.getUint8(offset+i);
          const value=raw%range;
          target[start+i]=(signed && value>=range/2 ? value-range : value)*slope+intercept;
        }
      }
      return {width,height,spacing,orientation,origin,series,study,frame,photo,copy};
    });
  }
  function read(buffer) {
    const image=readImage(buffer);
    if(!image) return null;
    const slices=frames(image);
    return slices.length===1 ? slices[0] : slices;
  }
  function stack(slices) {
    slices=slices.flat();
    ensure(slices.length>=2,"Only one slice found. Choose the complete folder, a ZIP or a multi-frame DICOM for 3D.");
    const first=slices[0], {width,height,spacing,orientation}=first;
    const row=orientation.slice(0,3), col=orientation.slice(3), normal=cross(row,col);
    ensure(Math.abs(norm(row)-1)<0.001 && Math.abs(norm(col)-1)<0.001 && Math.abs(dot(row,col))<0.001,
      "Invalid DICOM orientation.");
    ensure(slices.every(s=>s.study===first.study && s.series===first.series && s.frame===first.frame &&
      s.photo===first.photo && s.width===width && s.height===height &&
      near(s.spacing,spacing) && near(s.orientation,orientation)), "Choose one consistent DICOM series.");
    const sorted=[...slices].sort((a,b)=>dot(sub(a.origin,b.origin),normal));
    const origin=sorted[0].origin, depth=sorted.length;
    const dz=dot(sub(sorted.at(-1).origin,origin),normal)/(depth-1);
    ensure(dz>0.001 && sorted.every((s,i)=>near(s.origin,add(origin,mul(normal,dz*i)),Math.min(.01,dz/4))),
      "Duplicate, irregularly spaced or shifted slice positions.");
    ensure(width*height*depth<=maxVoxels,"Scan exceeds 160 million voxels.");
    const data=new Float32Array(width*height*depth);
    sorted.forEach((s,i)=>s.copy(data,i*width*height));
    return {dims:[width,height,depth], data, origin, photo:first.photo,
      basis:[mul(row,spacing[1]),mul(col,spacing[0]),mul(normal,dz)]};
  }
  const world = (v,[i,j,k]) => add(v.origin,add(mul(v.basis[0],i),add(mul(v.basis[1],j),mul(v.basis[2],k))));
  function move(point,pivot,translation,degrees) {
    const [[a,b],[c,d],[e,f]]=degrees.map(deg=>{
      const rad=deg*Math.PI/180;
      return [Math.cos(rad),Math.sin(rad)];
    });
    const [x,y,z]=sub(point,pivot);
    const y1=a*y-b*z, z1=b*y+a*z;
    const x2=c*x+d*z1, z2=-d*x+c*z1;
    return add(add(pivot,translation),[e*x2-f*y1,f*x2+e*y1,z2]);
  }
  function teeth(lower) {
    return Array.from({length:14},(_,i)=>{
      const a=i-6.5,angle=a*.253;
      const radius=lower?30:31.5;
      return {x:radius*Math.sin(angle),y:-5-radius*Math.cos(angle),z:lower?-4.4:4.4,
        angle,rx:radius*.125,ry:2.7+Math.abs(a)*.32,rz:4.15-.13*Math.abs(a)};
    });
  }
  function demo() {
    // Synthetic dental phantom. Distances are in millimetres in the LPS frame.
    const dims=[256,224,208],[w,h,d]=dims,step=.42;
    const data=new Float32Array(w*h*d);
    const origin=dims.map(n=>-(n-1)*step/2);
    const fourth=v=>v*v*v*v;
    let seed=45;
    function noise() {
      seed=(Math.imul(1664525,seed)+1013904223)>>>0;
      return seed/4294967296-.5;
    }
    for(let j=0;j<h;j++) for(let i=0;i<w;i++) {
      const x=origin[0]+i*step,y=origin[1]+j*step;
      const ax=Math.abs(x),back=Math.max(0,y+5);
      const arch=Math.hypot(x,Math.min(0,y+5));
      const envelope=(x/47)**2+((y+1)/46)**2;
      const sinus=((ax-20)/13)**2+((y+15)/16)**2;
      const chin=Math.max(0,-y-25)/12;
      const mandibularBase=((arch-30-2*chin-back*.16)/6.2)**2+fourth(back/32);
      const ridgeBase=((arch-31)/6.5)**2+(back/15)**2;
      const maxillaBase=((arch-23)/15)**2+(back/18)**2;
      const palateBase=fourth(x/27)+fourth((y+11)/26);
      for(let k=0;k<d;k++) {
        const z=origin[2]+k*step;
        const index=(k*h+j)*w+i;
        const jaw=mandibularBase+((z+19+3*chin-back*.17)/(12+2*chin))**2;
        const ramus=((ax-35-z*.09)/4.8)**2+((y-23-z*.23)/10)**2+fourth((z+1)/22);
        const joint=((ax-37)/7)**2+((y-29)/5)**2+((z-19)/4.8)**2;
        const ridge=ridgeBase+((z-16)/10)**2;
        const maxilla=maxillaBase+((z-27)/17)**2;
        const palate=palateBase+((z-15-.007*x*x)/2.4)**2;
        const cavity=sinus+((z-30)/12)**2;
        const nose=(x/10)**2+((y+25)/15)**2+((z-35)/15)**2;
        const inner=Math.min(cavity,nose);
        const bone=Math.min(jaw,ramus,joint,ridge,maxilla,palate);
        let value=envelope+fourth(z/61)<1?-55:-980;
        if(inner<1) value=-925;
        else if(bone<1) {
          const texture=90*Math.sin(x*2.7+y+z)*Math.cos(z*3.3-y)+noise()*185;
          const shell=Math.max(bone,2-inner);
          value=335+texture+680*Math.min(1,Math.max(0,(shell-.53)*4));
          if(palate===bone) value+=320;
          if(bone>.93) value-=(bone-.93)*6800;
        }
        if(ax<.9 && nose<1 && z>18) value=750;
        data[index]=value+noise()*68;
      }
    }
    for(const lower of [false,true]) for(const tooth of teeth(lower)) {
      const {x,y,z,rx,ry,rz,angle}=tooth;
      const c=Math.cos(angle),s=Math.sin(angle),sign=lower?-1:1;
      const [ix,iy,iz]=[x,y,z].map((v,i)=>Math.round((v-origin[i])/step));
      for(let j=iy-17;j<=iy+17;j++) for(let i=ix-17;i<=ix+17;i++) {
        const dx=origin[0]+i*step-x,dy=origin[1]+j*step-y;
        const u=(dx*c+dy*s)/rx,v=(dy*c-dx*s)/ry;
        const groove=ry>3.7?.65*Math.exp(-12*u*u)+.5*Math.exp(-14*v*v):0;
        for(let t=-12;t<44;t++) {
          const k=iz+t*sign,index=(k*h+j)*w+i;
          const height=(origin[2]+k*step-z)*sign;
          const crown=u**4+v**4+((height-groove)/rz)**4;
          const rootRadius=.79-.035*Math.max(0,height);
          const root=(u/rootRadius)**2+((v-height*.021)/rootRadius)**2+((height-5)/12)**4;
          if(crown<1 || (height>1 && root<1)) {
            let value=crown<1?1230+Math.min(crown*1300,840):1320;
            if(root<.07 && height>0) value=260;
            data[index]=value+noise()*90;
          }
        }
      }
    }
    return {dims,data,origin,basis:[[step,0,0],[0,step,0],[0,0,step]],photo:"MONOCHROME2"};
  }
  return {read,readImage,frames,stack,world,move,demo,teeth,add,sub,norm};
})();
if(typeof module!=="undefined") module.exports=CBCT;
