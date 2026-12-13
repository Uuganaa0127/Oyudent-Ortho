"use strict";
const ScanImport=(()=>{
  const dicom=typeof module==="undefined" ? CBCT : require("./core.js");
  const zip=typeof module==="undefined" ? fflate : require("./vendor/fflate/umd/index.js");
  const limit=512_000_000;
  const isZip=bytes=>bytes[0]===80 && bytes[1]===75 &&
    ((bytes[2]===3 && bytes[3]===4) || (bytes[2]===5 && bytes[3]===6));
  const isImage=bytes=>bytes[128]===68 && bytes[129]===73 && bytes[130]===67 && bytes[131]===77;
  const failSize=()=>{ throw Error("Select a smaller export. The limit is 512 MB of input and 512 MB unpacked."); };

  async function collect(files,progress,active) {
    const groups=new Map();
    let total=0,expanded=0,ignored=0,problem="";
    function reserve(size) {
      expanded+=size;
      if(!Number.isSafeInteger(expanded) || expanded>limit) failSize();
    }
    function inspect(bytes) {
      if(!isImage(bytes)) return;
      let image;
      try {
        image=dicom.readImage(bytes);
      } catch(error) {
        ignored++;
        problem ||= error instanceof Error ? error.message : "A DICOM file could not be decoded.";
        return;
      }
      if(!image) return;
      const key=image.study+"|"+image.series;
      if(!groups.has(key)) {
        const {width,height,number}=image;
        groups.set(key,{width,height,number,count:0,images:[]});
      }
      const group=groups.get(key);
      group.images.push(image);
      group.count+=image.count;
    }
    for(const [i,file] of files.entries()) {
      if(!active()) return null;
      if(i%20===0) progress("Inspecting file "+(i+1)+" of "+files.length+"…");
      const head=new Uint8Array(await file.slice(0,132).arrayBuffer());
      if(!isImage(head) && !isZip(head)) continue;
      total+=file.size;
      if(total>limit) failSize();
      const bytes=new Uint8Array(await file.arrayBuffer());
      if(!active()) return null;
      if(isZip(head)) {
        progress("Opening ZIP archive…");
        const seen=new Set();
        let entries;
        try {
          entries=zip.unzipSync(bytes,{filter:item=>{
            if(item.name.endsWith("/") || item.name.startsWith("__MACOSX/")) return false;
            if(seen.has(item.name)) throw Error("Repeated ZIP entry. Export the folder again.");
            seen.add(item.name);
            reserve(item.originalSize);
            return true;
          }});
        } catch(error) {
          if(error.message?.includes("512 MB") || error.message?.startsWith("Repeated ZIP")) throw error;
          throw Error("Could not open ZIP. Choose an unencrypted ZIP or open the extracted folder.");
        }
        for(const entry of Object.values(entries)) inspect(entry);
      } else {
        reserve(bytes.length);
        inspect(bytes);
      }
    }
    const series=[...groups.values()].filter(g=>g.count>1).sort((a,b)=>b.count-a.count);
    if(!series.length) {
      if(problem) throw Error(problem);
      if(groups.size) throw Error("Only single slices found. Choose the complete scan folder, ZIP or multi-frame DICOM.");
      throw Error("No DICOM images found. Select a Part 10 scan file, folder or ZIP.");
    }
    const warning=ignored ? "Skipped "+ignored+" unreadable DICOM file(s). "+problem+" Verify the slice count." : "";
    return {series,warning};
  }
  function volume(group) {
    if(group.count>32768 || group.width*group.height*group.count>160_000_000) {
      throw Error("Series exceeds 160 million voxels or 32,768 frames.");
    }
    return dicom.stack(group.images.flatMap(dicom.frames));
  }
  return {collect,volume};
})();
if(typeof module!=="undefined") module.exports=ScanImport;
