import { useState } from 'react';
import { LoaderCircle } from 'lucide-react';
import { Button, Modal } from '../components/ui';
import { useI18n } from '../lib/preferences';

/** Keep native dependency notices available from the bundled app, including offline. */
export function NativeLicenseLink() {
  const {t}=useI18n();
  const [open,setOpen]=useState(false),[text,setText]=useState(''),[loading,setLoading]=useState(false),[error,setError]=useState(false);
  async function load(){
    setOpen(true);if(text||loading)return;setLoading(true);setError(false);
    try{const response=await fetch('/third-party-licenses.txt');if(!response.ok)throw new Error('unavailable');setText(await response.text());}
    catch{setError(true);}finally{setLoading(false);}
  }
  return <><button type="button" className="native-license-link" onClick={()=>void load()}>{t('오픈소스 고지')}</button>
    {open&&<Modal title={t('오픈소스 고지')} wide onClose={()=>setOpen(false)}>
      {loading?<LoaderCircle size={20} className="spin" aria-label={t('불러오는 중')}/>:error?<Button variant="secondary" onClick={()=>void load()}>{t('다시 불러오기')}</Button>:<pre className="native-license-notices">{text}</pre>}
    </Modal>}
  </>;
}
