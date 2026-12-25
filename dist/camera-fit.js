// Single orthographic basis for the location sheets and the interactive CAD camera.
import {drawingCamera} from './assembly-drawing.js';
export {drawingCamera};

export function projectBounds(arrays) {
  const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
  const axes=[drawingCamera.right,drawingCamera.up,drawingCamera.toward];
  for(const points of arrays){
    for(let i=0;i<points.length;i+=3){
      const x=points[i],y=points[i+1],z=points[i+2];
      for(let k=0;k<3;k++){
        const a=axes[k],v=x*a[0]+y*a[1]+z*a[2];
        if(v<lo[k])lo[k]=v;
        if(v>hi[k])hi[k]=v;
      }
    }
  }
  if(!lo.every(Number.isFinite))return null;
  const size=hi.map((v,i)=>v-lo[i]);
  // Inverse of the orthonormal projection. The vertical sign change is applied
  // by the viewport, never to the source coordinates.
  const center=axes.map((_,i)=>axes.reduce((sum,axis,k)=>sum+axis[i]*(lo[k]+hi[k])/2,0));
  return {center,size};
}
export function extent(bounds,aspect,pad=1.17) {
  return Math.max(bounds.size[0]/aspect,bounds.size[1],.01)*pad;
}
