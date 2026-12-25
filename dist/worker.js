importScripts('vendor/occt-import-js.js','vendor/clipper.js');
self.onmessage=async ({data})=>{
  try{
    const {inspectStep}=await import('./preflight.js');
    const source=typeof data==='string'?data:await data.file.text();
    const cad=await occtimportjs({locateFile:name=>'vendor/'+name});
    const result=await inspectStep(source,cad,(done,total,phase='meshing')=>self.postMessage({phase,done,total}),{all:!!data.all});
    const transfer=result.meshes.flatMap(m=>[m.attributes.position.array.buffer,m.attributes.normal?.array.buffer,m.index.array.buffer].filter(Boolean));
    self.postMessage({ok:true,...result},transfer);
  }catch(err){self.postMessage({ok:false,error:err?.message||String(err)});}
};
