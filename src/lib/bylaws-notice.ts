import type { Post } from './types';

export const BYLAWS_NOTICE_ID = 'group-bylaws';
export const BYLAWS_NOTICE_PATH = `/board?post=${BYLAWS_NOTICE_ID}`;
export const BYLAWS_NOTICE_BODY_LIMIT = 50_000;

export function createBylawsNotice(source: {content?: string; updatedAt?: string; editorId?: string}, fallbackAuthorId: string): Post | undefined {
  if (typeof source.content !== 'string' || !source.content.trim()) return;
  const date = source.updatedAt && Number.isFinite(Date.parse(source.updatedAt)) ? source.updatedAt : new Date().toISOString();
  return {
    id: BYLAWS_NOTICE_ID,
    title: '모임 회칙',
    category: 'notice',
    body: source.content,
    authorId: source.editorId || fallbackAuthorId,
    createdAt: date,
    updatedAt: date,
    images: [],
    pinned: true,
    likedBy: [],
  };
}
