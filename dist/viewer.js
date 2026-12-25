import * as THREE from 'three';
import {OrbitControls} from './vendor/OrbitControls.js';
import {drawingCamera,projectBounds,extent} from './camera-fit.js';

export function createCadViewer(element) {
  const scene=new THREE.Scene();
  scene.background=new THREE.Color('#0b171e');
  const camera=new THREE.OrthographicCamera(-1,1,1,-1,.0001,1000);
  camera.up.set(0,0,1);
  const renderer=new THREE.WebGLRenderer({antialias:true});
  renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,2));
  renderer.outputColorSpace=THREE.SRGBColorSpace;
  renderer.domElement.setAttribute('aria-label','3D view of STEP geometry. Drag to rotate and scroll to zoom.');
  element.append(renderer.domElement);
  const controls=new OrbitControls(camera,renderer.domElement);
  controls.enableDamping=false;
  scene.add(new THREE.HemisphereLight('#fff8ef','#d4e2ea',2));
  const light=new THREE.DirectionalLight('#ffffff',2);light.position.set(4,6,8);scene.add(light);
  const reverse=new THREE.DirectionalLight('#b8d2e5',1);reverse.position.set(-7,-4,-3);scene.add(reverse);
  const highlight=new THREE.MeshStandardMaterial({color:'#f59351',metalness:.12,roughness:.54,side:THREE.DoubleSide});
  const ghost=new THREE.MeshStandardMaterial({color:'#6b9aae',metalness:.06,roughness:.76,side:THREE.DoubleSide,transparent:true,opacity:.29,depthWrite:false});
  const stroke=new THREE.LineBasicMaterial({color:'#ffdda8',transparent:true,opacity:.7});
  const entries=new Map();
  let selected=null,mode='solo',outline=null,whole=null,fitted=null,pad=1.2,aspect=1,viewHeight=1;
  const markerCanvas=document.createElement('canvas');markerCanvas.width=128;markerCanvas.height=128;
  const ctx=markerCanvas.getContext('2d');
  for(const [color,width] of [['#061219',16],['#ffb677',8]]){
    ctx.lineWidth=width;ctx.strokeStyle=color;
    ctx.beginPath();ctx.arc(64,64,42,0,2*Math.PI);ctx.stroke();
    for(let i=0;i<4;i++){
      const dx=Math.cos(i*Math.PI/2),dy=Math.sin(i*Math.PI/2);
      ctx.beginPath();ctx.moveTo(64+dx*31,64+dy*31);ctx.lineTo(64+dx*62,64+dy*62);ctx.stroke();
    }
  }
  const marker=new THREE.Sprite(new THREE.SpriteMaterial({map:new THREE.CanvasTexture(markerCanvas),transparent:true,depthTest:false,depthWrite:false}));
  marker.renderOrder=10;marker.visible=false;scene.add(marker);
  const triad=document.createElement('canvas');
  triad.width=160;triad.height=160;triad.setAttribute('aria-hidden','true');
  triad.style.cssText='position:absolute;right:3px;bottom:3px;width:76px;height:76px;pointer-events:none';
  element.style.position='relative';element.append(triad);
  const pen=triad.getContext('2d');
  const axis=new THREE.Vector3(),inverse=new THREE.Quaternion();
  function render(){
    if(marker.visible)marker.scale.setScalar(32*viewHeight/(Math.max(1,element.clientHeight)*camera.zoom));
    renderer.render(scene,camera);
    pen.clearRect(0,0,160,160);pen.font='bold 21px Arial';pen.lineWidth=3;
    pen.textAlign='center';pen.textBaseline='middle';
    inverse.copy(camera.quaternion).invert();
    for(let i=0;i<3;i++){
      axis.set(i===0?1:0,i===1?1:0,i===2?1:0).applyQuaternion(inverse);
      pen.strokeStyle=pen.fillStyle=i===2?'#ffbb87':'#c9e5ec';
      pen.beginPath();pen.moveTo(80,80);pen.lineTo(80+axis.x*47,80-axis.y*47);pen.stroke();
      pen.fillText('XYZ'[i],80+axis.x*64,80-axis.y*64);
    }
  }
  function frustum(){
    if(!fitted)return;
    viewHeight=extent(fitted,aspect,pad);
    camera.top=viewHeight/2;camera.bottom=-camera.top;
    camera.right=aspect*camera.top;camera.left=-camera.right;
    camera.updateProjectionMatrix();
  }
  function resize(){
    const w=element.clientWidth,h=element.clientHeight;if(!w||!h)return;
    aspect=w/h;renderer.setSize(w,h,false);frustum();render();
  }
  controls.addEventListener('change',render);
  new ResizeObserver(resize).observe(element);resize();
  function removeOutline(){
    if(!outline)return;
    scene.remove(outline);outline.geometry.dispose();outline=null;
  }
  function clear(){
    for(const mesh of entries.values()){scene.remove(mesh);mesh.geometry.dispose();}
    entries.clear();marker.visible=false;whole=fitted=selected=null;removeOutline();render();
  }
  function setData(meshes,parts){
    clear();
    if(meshes.length!==parts.length)throw Error('CAD mesh and STEP body counts differ.');
    for(let i=0;i<meshes.length;i++){
      const source=meshes[i],positions=source?.attributes?.position?.array,indices=source?.index?.array;
      if(!positions?.length||!indices?.length)throw Error('Body '+(i+1)+' has no usable mesh.');
      const geometry=new THREE.BufferGeometry();
      geometry.setAttribute('position',new THREE.BufferAttribute(new Float32Array(positions),3));
      geometry.setIndex(new THREE.BufferAttribute(new Uint32Array(indices),1));
      const normals=source.attributes.normal?.array;
      if(normals?.length===positions.length)geometry.setAttribute('normal',new THREE.BufferAttribute(new Float32Array(normals),3));
      else geometry.computeVertexNormals();
      geometry.computeBoundingBox();
      const mesh=new THREE.Mesh(geometry,ghost);mesh.name=parts[i].name;
      scene.add(mesh);entries.set(parts[i].solidId,mesh);
    }
    whole=projectBounds(meshes.map(m=>m.attributes.position.array));
    render();
  }
  function fit(focus=false){
    const mesh=entries.get(selected);if(!mesh||!whole)return;
    resize();
    const assembly=mode==='assembly',all=assembly&&!focus;
    marker.visible=all;
    fitted=all?whole:projectBounds([mesh.geometry.attributes.position.array]);
    pad=all?1.19:assembly?2.7:1.23;
    const center=new THREE.Vector3().fromArray(fitted.center);
    const radius=Math.max(Math.hypot(...whole.size),.01);
    camera.near=radius/10000;camera.far=radius*8;camera.zoom=1;
    camera.position.copy(center).addScaledVector(new THREE.Vector3().fromArray(drawingCamera.toward),radius*3);
    controls.target.copy(center);frustum();controls.update();render();
  }
  function select(id,nextMode='solo'){
    if(!entries.has(id))throw Error('No 3D mesh for solid #'+id+'.');
    selected=id;mode=nextMode;
    for(const [key,mesh] of entries){mesh.visible=mode==='assembly'||key===id;mesh.material=key===id?highlight:ghost;mesh.renderOrder=key===id?1:0;}
    removeOutline();
    const mesh=entries.get(id),center=mesh.geometry.boundingBox.getCenter(new THREE.Vector3()),size=mesh.geometry.boundingBox.getSize(new THREE.Vector3());
    marker.position.copy(center);
    outline=new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry,32),stroke);
    outline.renderOrder=3;scene.add(outline);
    fit();
    return {center:center.toArray(),size:size.toArray()};
  }
  return {setData,select,fit:()=>fit(),focusSelected:()=>fit(true),clear};
}
