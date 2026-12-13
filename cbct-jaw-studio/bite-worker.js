"use strict";
importScripts("surface.js","guard.js","bite.js");
self.onmessage=({data:d})=>{
  try {
    const base=GuardDraft.create(d.raw,d.sign,...d.params);
    const progress=text=>self.postMessage({progress:text});
    self.postMessage({model:BiteLab.adjust(base,d.opposing,d.sign,d.settings,progress)});
  } catch(error) {self.postMessage({error:error.message});}
};
