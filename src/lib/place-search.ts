import { getAuthAPIURL } from './social-auth';
import { getServiceConfig } from './service-config';
import { withAuthenticatedRequest } from './authenticated-request';

export interface PlaceSearchResult {
  id: string;
  name: string;
  address: string;
  roadAddress: string;
}
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown, max: number): value is string => typeof value === 'string' && value.length <= max && !/[\u0000-\u001f\u007f]/.test(value);

async function request(path: string, signal: AbortSignal, token: string): Promise<unknown> {
  const base = getAuthAPIURL();
  if (!base) throw new Error('지금은 네이버 장소 검색을 사용할 수 없어요.');
  const url = new URL(path, base);
  const options: RequestInit = { signal, credentials: 'omit', cache: 'no-store', headers: { Authorization: `Bearer ${token}` } };
  const retryable = [502, 503, 504];
  try {
    const initial = await fetch(url, options);
    signal.throwIfAborted();
    const response = retryable.includes(initial.status) ? await fetch(url, options) : initial;
    if (response.status === 401 || response.status === 403)
      throw Object.assign(new Error('로그인 계정을 다시 확인해 주세요.'), { code: response.status === 401 ? 'unauthenticated' : 'permission-denied' });
    if (!response.ok) throw Object.assign(new Error('장소를 검색하지 못했어요. 잠시 후 다시 시도해 주세요.'), {
      code: response.status === 429 ? 'resource-exhausted' : response.status >= 500 ? 'unavailable' : 'application-error',
    });
    return await response.json();
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof Error && error.name !== 'TypeError' && error.name !== 'SyntaxError') throw error;
    throw Object.assign(new Error('장소를 검색하지 못했어요. 잠시 후 다시 시도해 주세요.'), { code: 'network-error' });
  }
}

export async function isPlaceSearchReady(signal?: AbortSignal): Promise<boolean> {
  if (!getAuthAPIURL()) return false;
  const config = await getServiceConfig(signal);
  return config?.places.naver === true;
}

export function parsePlaces(value: unknown): PlaceSearchResult[] {
  if (!object(value) || !Array.isArray(value.places) || value.places.length > 5) throw new Error('검색 결과를 확인하지 못했어요. 다시 검색해 주세요.');
  const seen = new Set<string>();
  return value.places.map(place => {
    if (!object(place) || !text(place.id, 100) || !place.id || seen.has(place.id) || !text(place.name, 200) || !place.name.trim() || !text(place.address, 500) || !text(place.roadAddress, 500) || !(place.roadAddress || place.address).trim()) throw new Error('검색 결과를 확인하지 못했어요. 다시 검색해 주세요.');
    seen.add(place.id);
    return { id: place.id, name: place.name, address: place.address, roadAddress: place.roadAddress };
  });
}

export async function searchPlaces(query: string, signal?: AbortSignal): Promise<PlaceSearchResult[]> {
  const keyword = query.trim();
  if (!keyword || keyword.length > 120) throw new Error('장소 이름을 120자 이내로 입력해 주세요.');
  const result = await withAuthenticatedRequest((token,requestSignal)=>request(`places/search?q=${encodeURIComponent(keyword)}`,requestSignal,token),signal);
  return parsePlaces(result);
}
