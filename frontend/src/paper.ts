// Locate a large light quadrilateral on a downsampled camera frame.
export function paperOutline(data: Uint8ClampedArray, w: number, h: number) {
  const luma = new Uint8Array(w*h), hist = new Uint32Array(256);
  let sum = 0;
  for (let i=0; i<luma.length; i++) {
    const j=i*4, v=(data[j]*77+data[j+1]*150+data[j+2]*29)>>8;
    luma[i]=v; hist[v]++; sum+=v;
  }
  let count=0, partial=0, variance=0, threshold=0;
  for (let v=0; v<255; v++) {
    count+=hist[v]; partial+=v*hist[v];
    const rest=luma.length-count;
    if (!count || !rest) continue;
    const score=count*rest*(partial/count-(sum-partial)/rest)**2;
    if (score>variance) { variance=score; threshold=v; }
  }
  if (variance/luma.length**2<64) return null;
  const queue=new Int32Array(w*h);
  let best=0, result: number[][] | null=null;
  for (let i=0;i<luma.length;i++) {
    if(luma[i]<=threshold) continue;
    let head=0, tail=1, border=0;
    queue[0]=i; luma[i]=0;
    const extremes=[-Infinity,-Infinity,-Infinity,-Infinity], corners:number[][]=[[],[],[],[]];
    while(head<tail) {
      const p=queue[head++], x=p%w, y=Math.floor(p/w);
      if(x===0||x===w-1||y===0||y===h-1) border++;
      const values=[-x-y,x-y,x+y,y-x];
      for(let k=0;k<4;k++) if(values[k]>extremes[k]) {extremes[k]=values[k];corners[k]=[x,y];}
      for(const n of [x ? p-1:-1,x<w-1?p+1:-1,p-w,p+w]) {
        if(n>=0 && n<luma.length && luma[n]>threshold) {luma[n]=0;queue[tail++]=n;}
      }
    }
    if(tail<w*h*.06 || border>(w+h)*.12) continue;
    const area=Math.abs(corners.reduce((s,[x,y],k)=>s+x*corners[(k+1)%4][1]-y*corners[(k+1)%4][0],0))/2;
    if(area>best && area>tail*.78 && area<tail*1.7) {best=area;result=corners.map(([x,y])=>[x/w,y/h]);}
  }
  return result;
}
