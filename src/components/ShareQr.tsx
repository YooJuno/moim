import { useRef, useState } from 'react';
import { Download } from 'lucide-react';
import { QRCodeCanvas } from 'qrcode.react';
import { useI18n } from '../lib/preferences';
import { errorMessage } from '../lib/utils';
import { saveFile } from '../native/files';
import { IconButton, useToast } from './ui';

export function ShareQr({url,title}:{url:string;title:string}) {
  const {t}=useI18n(),toast=useToast(),canvas=useRef<HTMLCanvasElement>(null);
  const [busy,setBusy]=useState(false);
  async function download(){
    if(!canvas.current||busy)return;
    setBusy(true);
    try{
      const file=await new Promise<Blob>((resolve,reject)=>canvas.current!.toBlob(blob=>blob?resolve(blob):reject(new Error('QR 코드를 저장하지 못했어요.')),'image/png'));
      await saveFile(file,`${title}-QR.png`);
    }catch(error){toast(errorMessage(error),'error');}finally{setBusy(false);}
  }
  return <div className="invite-qr"><div className="invite-qr-paper"><QRCodeCanvas ref={canvas} value={url} size={256} level="M" marginSize={4} bgColor="#ffffff" fgColor="#172033" role="img" aria-label={t('공유 QR 코드')}/></div><IconButton icon={Download} label={t('QR 이미지 저장')} disabled={busy} onClick={()=>void download()}/></div>;
}
