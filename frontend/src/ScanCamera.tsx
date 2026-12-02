import { useEffect, useRef, useState } from "react";

import { X, ZapOff, Images, Grid3X3, Contrast, MoreHorizontal } from "lucide-react";
import { paperOutline } from "./paper";
import "./scanner.css";

export function ScanCamera({ onCapture, onClose }: { onCapture: (files:File[]) => void; onClose: () => void }) {

  const video = useRef<HTMLVideoElement>(null), picker = useRef<HTMLInputElement>(null);
  const [points,setPoints] = useState<number[][] | null>(null);
  const [ratio,setRatio] = useState(1), [ready,setReady] = useState(false);
  const [batch,setBatch] = useState(false), [files,setFiles] = useState<File[]>([]);
  const [grid,setGrid] = useState(false), [enhance,setEnhance] = useState(true);
  const [help,setHelp] = useState(false), [error,setError] = useState("");
  useEffect(() => {
    let stopped=false, stream: MediaStream | undefined, timer=0;
    const canvas=document.createElement("canvas"), ctx=canvas.getContext("2d",{willReadFrequently:true});
    async function start() {
      try {
        stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:"environment"},width:{ideal:1920},height:{ideal:1080}},audio:false});
        if(stopped) {stream.getTracks().forEach(t=>t.stop());return;}
        const v=video.current!;
        v.srcObject=stream; await v.play();
        if(stopped) return;
        setReady(true);
        timer=window.setInterval(()=>{
          if(!ctx || !v.videoWidth || v.readyState<2) return;
          const scale=192/Math.max(v.videoWidth,v.videoHeight);
          canvas.width=Math.max(1,Math.round(v.videoWidth*scale));
          canvas.height=Math.max(1,Math.round(v.videoHeight*scale));
          ctx.drawImage(v,0,0,canvas.width,canvas.height);
          setRatio(v.videoWidth/v.videoHeight);
          setPoints(paperOutline(ctx.getImageData(0,0,canvas.width,canvas.height).data,canvas.width,canvas.height));
        },100);
      } catch {if(!stopped) setError("Không mở được camera. Bạn có thể chọn ảnh từ thư viện.");}
    }
    void start();
    return ()=>{stopped=true; clearInterval(timer); stream?.getTracks().forEach(t=>t.stop());};
  },[]);
  function finish(items:File[]) {onCapture(items);}
  function capture() {
    const v=video.current;
    if(!v?.videoWidth) return;
    const c=document.createElement("canvas"); c.width=v.videoWidth;c.height=v.videoHeight;
    const ctx=c.getContext("2d")!;
    if(enhance) ctx.filter="brightness(1.1) contrast(1.06)";
    ctx.drawImage(v,0,0);
    c.toBlob(blob=>{
      if(!blob) {setError("Không lưu được ảnh.");return;}
      const file=new File([blob],"bang-diem-"+Date.now()+".jpg",{type:"image/jpeg"});
      if(batch) setFiles(prev=>[...prev,file]); else finish([file]);
    },"image/jpeg",.96);
  }
  return <div className="scanner" role="dialog" aria-modal="true" aria-label="Quét tài liệu">
    <header><button aria-label="Đóng" onClick={onClose}><X/></button><span/><ZapOff aria-label="Flash tắt"/><b title="Camera ưu tiên độ phân giải HD">HD</b>
    <button aria-label="Làm sáng ảnh" aria-pressed={enhance} onClick={()=>setEnhance(!enhance)}><Contrast/></button>
    <button aria-label="Hướng dẫn" onClick={()=>setHelp(!help)}><MoreHorizontal/></button></header>
    <main><video ref={video} muted playsInline style={{filter:enhance?"brightness(1.1) contrast(1.06)":undefined}}/>
    <svg aria-hidden="true" viewBox={`0 0 ${ratio*100} 100`} preserveAspectRatio="xMidYMid meet">
    {points && <polygon points={points.map(([x,y])=>`${x*ratio*100},${y*100}`).join(" ")} fill="#14cab933" stroke="#11c7ac" strokeWidth="3" vectorEffect="non-scaling-stroke"/>}</svg>
    {grid && <div className="thirds"/>}
    {(error||help) && <p role="status">{error||"Đặt trang giấy trên nền tương phản và giữ đủ bốn góc trong ảnh."}</p>}
    <div className="scan-mode">{["Đơn","Hàng loạt"].map((s,i)=><button key={s} aria-pressed={batch===Boolean(i)} disabled={files.length>0} onClick={()=>setBatch(Boolean(i))}>{s}</button>)}</div></main>
    <footer><strong>Quét</strong><section><button aria-label="Lưới căn chỉnh" onClick={()=>setGrid(!grid)}><Grid3X3/></button><button className="shutter" disabled={!ready} aria-label="Chụp ảnh" onClick={capture}/><button aria-label="Chọn ảnh" onClick={()=>picker.current?.click()}><Images/></button></section>
    {files.length>0 && <button onClick={()=>finish(files)}>Dùng {files.length} trang</button>}</footer>
    <input hidden type="file" accept="image/jpeg,image/png" multiple={batch} ref={picker} onChange={e=>{const chosen=Array.from(e.target.files??[]);if(chosen.length) finish([...files,...chosen]);}}/>
  </div>;
}
