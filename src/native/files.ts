import { isNativeApp } from './platform';

export function safeFileName(name: string): string {
  const clean = name.normalize('NFC').replace(/[\\/\u0000-\u001f\u007f]/g, '_').replace(/^\.+/, '').trim();
  const extension = clean.match(/\.[A-Za-z0-9]{1,12}$/)?.[0] ?? '';
  const base = extension ? clean.slice(0,-extension.length) : clean;
  const encoder = new TextEncoder(), limit = 200 - encoder.encode(extension).length;
  let stem = '', length = 0;
  for (const character of base) { const size=encoder.encode(character).length; if(length+size>limit)break; stem+=character; length+=size; }
  return (stem.trim() || 'file') + extension;
}

/** On iOS, use the system sheet so files can be saved to Files or sent to another app. */
export async function saveFile(blob: Blob, name: string): Promise<void> {
  if (!isNativeApp) {
    const url = URL.createObjectURL(blob), link = document.createElement('a');
    link.href = url; link.download = name; document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    return;
  }
  const [{Filesystem, Directory}, {Share}] = await Promise.all([import('@capacitor/filesystem'), import('@capacitor/share')]);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 32768) binary += String.fromCharCode(...bytes.subarray(offset, offset + 32768));
  const path = `moim-share/${crypto.randomUUID()}/${safeFileName(name)}`;
  const file = await Filesystem.writeFile({path,directory:Directory.Cache,data:btoa(binary),recursive:true});
  try { await Share.share({title:name,files:[file.uri],dialogTitle:name}); }
  catch (error) {
    const code = error && typeof error === 'object' && 'code' in error ? error.code : '';
    if (code !== 'OS-PLUG-SHAR-0006' && !(error instanceof Error && /^(share cancel[le]*d|user cancel[le]*d|cancel[le]*d)$/i.test(error.message))) throw error;
  }
}

export async function clearExpiredSharedFiles(): Promise<void> {
  const {Filesystem, Directory} = await import('@capacitor/filesystem');
  try {
    const listing = await Filesystem.readdir({path:'moim-share',directory:Directory.Cache});
    for (const file of listing.files) if (file.mtime && file.mtime < Date.now() - 86400000 && /^[a-f0-9-]{36}$/.test(file.name)) {
      await Filesystem.rmdir({path:`moim-share/${file.name}`,directory:Directory.Cache,recursive:true});
    }
  } catch { /* There may not be a share cache on a fresh installation. */ }
}
