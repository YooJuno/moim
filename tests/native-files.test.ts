import {beforeEach,describe,it,expect,vi} from 'vitest';
const mock=vi.hoisted(()=>({write:vi.fn(),share:vi.fn()}));
vi.mock('../src/native/platform',()=>({isNativeApp:true}));
vi.mock('@capacitor/filesystem',()=>({Directory:{Cache:'CACHE'},Filesystem:{writeFile:mock.write}}));
vi.mock('@capacitor/share',()=>({Share:{share:mock.share}}));
import {saveFile,safeFileName} from '../src/native/files';
beforeEach(()=>{vi.clearAllMocks();mock.write.mockResolvedValue({uri:'file:///private/cache/export.csv'});mock.share.mockResolvedValue({});});
describe('native file exports',()=>{
 it('preserves exact binary bytes, confines the path to cache and opens the native sheet',async()=>{
  const bytes=new Uint8Array([0,255,13,10,128]);await saveFile(new Blob([bytes]),'../사진\\원본.txt');const options=mock.write.mock.calls[0][0];expect(options.directory).toBe('CACHE');expect(options.path).toMatch(/^moim-share\/[a-f0-9-]{36}\/[^/]+$/);expect(options.path.split('/').at(-1)).toBe('_사진_원본.txt');expect(Buffer.from(options.data,'base64')).toEqual(Buffer.from(bytes));expect(mock.share).toHaveBeenCalledWith(expect.objectContaining({files:['file:///private/cache/export.csv']}));
 });
 it('allows share-sheet cancellation and returns a storage error without opening the sheet',async()=>{
  mock.share.mockRejectedValueOnce(new Error('Share canceled'));await expect(saveFile(new Blob(['text']),'test.txt')).resolves.toBeUndefined();mock.share.mockClear();mock.write.mockRejectedValueOnce(new Error('disk full'));await expect(saveFile(new Blob(['text']),'test.txt')).rejects.toThrow('disk full');expect(mock.share).not.toHaveBeenCalled();
 });
 it('normalizes unsafe names and bounds UTF-8 bytes while preserving the extension',()=>{expect(safeFileName('...')).toBe('file');expect(safeFileName('/name\u0000.txt')).toBe('_name_.txt');const korean=safeFileName('가'.repeat(250)+'.txt');expect(Buffer.byteLength(korean,'utf8')).toBeLessThanOrEqual(200);expect(korean.endsWith('.txt')).toBe(true);});
});
