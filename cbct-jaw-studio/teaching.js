"use strict";
const Teaching=(()=>{
  const core=typeof module==="undefined"?CBCT:require("./core.js");
  const enamel=[255,244,214],gum=[205,111,119],resin=[45,233,221];
  const rounded=(v,p=.55)=>Math.sign(v)*Math.abs(v)**p;

  // Closed parametric surfaces, with a single vertex at each end cap.
  function surface(rows,cols,position,color) {
    const coordinates=[],faces=[];
    for(let i=0;i<=rows;i++) {
      const cap=i===0 || i===rows;
      for(let j=0;j<(cap?1:cols);j++) coordinates.push(...position(i/rows,2*Math.PI*j/cols));
    }
    function id(i,j) {
      if(i===0) return 0;
      if(i===rows) return 1+(rows-1)*cols;
      return 1+(i-1)*cols+j%cols;
    }
    for(let i=0;i<rows;i++) for(let j=0;j<cols;j++) {
      const a=id(i,j),b=id(i,j+1),c=id(i+1,j),d=id(i+1,j+1);
      if(i>0) faces.push(a,b,c);
      if(i<rows-1) faces.push(b,d,c);
    }
    return renderer.fromTriangles(coordinates,faces,color);
  }
  const renderer=typeof module==="undefined"?Surface:require("./surface.js");

  function crown(tooth,lower,shell=false) {
    const {x,y,z,rx,ry,rz,angle}=tooth;
    const c=Math.cos(angle),s=Math.sin(angle);
    return surface(18,28,(t,a)=>{
      const b=Math.PI*(t-.5);
      const r=t===0||t===1?0:Math.cos(b);
      const u=rounded(r*Math.cos(a)),v=rounded(r*Math.sin(a));
      const height=rounded(Math.sin(b));
      const taper=1-.13*(lower?-height:height);
      const dx=rx*.95*u*taper,dy=ry*v*taper;
      const groove=ry>3.65?.6*Math.exp(-12*u*u)+.45*Math.exp(-14*v*v):0;
      const extra=shell?1.105:1;
      return [x+(c*dx-s*dy)*extra,y+(s*dx+c*dy)*extra,z+height*rz*extra+(lower?-1:1)*groove*.6];
    },shell?resin:enamel);
  }
  function band(lower,guard) {
    const radius=lower?30:31.5;
    return surface(112,24,(t,a)=>{
      const angle=(t-.5)*3.67;
      const cap=Math.sqrt(Math.min(1,t*20,(1-t)*20));
      const outer=(guard?4.25:5.4)+1.5*Math.abs(angle)/1.84;
      const r=radius+outer*cap*rounded(Math.cos(a));
      const skirt=3.25+.95*Math.max(0,Math.cos(angle));
      const z=guard?1.35-skirt*cap*rounded(Math.sin(a),.38):
        (lower?-1:1)*(10.6+.47*Math.cos(angle*2*Math.PI/.253))-5*cap*rounded(Math.sin(a));
      return [r*Math.sin(angle),-5-r*Math.cos(angle),z];
    },guard?resin:gum);
  }
  function arch(lower) {
    const teeth=core.teeth(lower);
    return {teeth,crowns:teeth.map(t=>crown(t,lower)),base:band(lower,false)};
  }
  function rotation(center,degrees,shift) {
    const [cx,cy,cz]=center,[dx,dy,dz]=shift;
    const angle=degrees*Math.PI/180,c=Math.cos(angle),s=Math.sin(angle);
    return {
      transform:([x,y,z])=>[cx+c*(x-cx)-s*(y-cy)+dx,cy+s*(x-cx)+c*(y-cy)+dy,z+dz],
      rotate:([x,y,z])=>[c*x-s*y,s*x+c*y,z]
    };
  }
  // Both condyles share a schematic transverse axis. The upper jaw stays fixed.
  function hinge(degrees) {
    const rad=degrees*Math.PI/180,c=Math.cos(rad),s=Math.sin(rad);
    return {
      transform:([x,y,z])=>[x,29+c*(y-29)-s*(z-19),19+s*(y-29)+c*(z-19)],
      rotate:([x,y,z])=>[x,c*y-s*z,s*y+c*z]
    };
  }
  function toothPose(tooth,index,progress) {
    const amount=1-progress;
    const [dx,dy,yaw]=({5:[-.5,-1.7,-13],6:[-.6,4.3,24],7:[.6,-3,-21],8:[.6,1.7,12]})[index]||[0,0,0];
    return rotation([tooth.x,tooth.y,tooth.z],yaw*amount,[dx*amount,dy*amount,0]);
  }
  function compose(first,second) {
    return {
      transform:p=>second.transform(first.transform(p)),
      rotate:n=>second.rotate(first.rotate(n))
    };
  }
  const retainer=()=>core.teeth(true).map(tooth=>crown(tooth,true,true));
  return {arch,guard:()=>band(false,true),retainer,hinge,toothPose,compose};
})();
if(typeof module!=="undefined") module.exports=Teaching;
